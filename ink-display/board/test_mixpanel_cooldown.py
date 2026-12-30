"""Mixpanel quota and access errors back off all Mixpanel sections together (the fail-fast calls: test_mpapi.py).

On 2026-12-06 Mixpanel refused JQL for the board's credential (403), the store retried each of the four
Mixpanel sections every 60 s, the project's 60-queries-an-hour quota ran out (429), and mp_query's own
90-360 s retry sleeps held up the single refresh loop for every other section.
"""
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

import store as store_module
from store import Store

T0 = datetime(2026, 12, 6, 12, 0)
MIXPANEL_SOURCES = ("figmamcp", "diagramly", "mixpanel")


class MixpanelUnavailable(RuntimeError):
    """Stands in for sources.mpapi.MixpanelUnavailable: the store reads only cooldown_group."""
    cooldown_group = "mixpanel"


class SharedCooldownTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store = Store(Path(self.tmp.name) / "cache")
        self.calls: list[str] = []
        self.quota_down = True

    def fetcher(self, name):
        def fetch():
            self.calls.append(name)
            if self.quota_down and name in MIXPANEL_SOURCES:
                raise MixpanelUnavailable("Mixpanel JQL HTTP 429: query_api.request.resource_exhausted")
            return {"name": name, "at": len(self.calls)}
        return fetch

    def fetchers(self, names=MIXPANEL_SOURCES + ("aws", "tokens")):
        return {name: self.fetcher(name) for name in names}

    def mixpanel_calls(self):
        return [c for c in self.calls if c in MIXPANEL_SOURCES]

    def test_one_quota_error_stops_the_other_mixpanel_sources_in_the_same_pass(self):
        self.store.refresh_due(self.fetchers(), T0)
        self.assertEqual(len(self.mixpanel_calls()), 1)
        self.assertIn("aws", self.calls)
        self.assertIn("tokens", self.calls)

    def test_no_mixpanel_call_during_the_cooldown_while_other_sources_keep_running(self):
        self.store.refresh_due(self.fetchers(), T0)
        self.calls.clear()
        for minutes in (1, 5, 14):
            self.store.refresh_due(self.fetchers(), T0 + timedelta(minutes=minutes, seconds=1))
        self.assertEqual(self.mixpanel_calls(), [])
        self.assertIn("aws", self.calls)  # aws is due every 300 s and is not held up
        self.store.refresh_due(self.fetchers(), T0 + timedelta(minutes=15))
        self.assertEqual(len(self.mixpanel_calls()), 1)

    def test_backoff_doubles_to_an_hour_and_resets_after_a_success(self):
        now = T0
        waits = []
        for _ in range(5):
            self.store.refresh_due(self.fetchers(MIXPANEL_SOURCES), now)
            until = self.store.cooldown_until("mixpanel")
            waits.append((until - now).total_seconds() / 60)
            now = until
        self.assertEqual(waits, [15, 30, 60, 60, 60])
        self.quota_down = False
        self.store.refresh_due(self.fetchers(MIXPANEL_SOURCES), now)
        self.assertIsNone(self.store.cooldown_until("mixpanel"))
        self.quota_down = True
        later = now + timedelta(hours=2)
        self.store.refresh_due(self.fetchers(MIXPANEL_SOURCES), later)
        self.assertEqual((self.store.cooldown_until("mixpanel") - later).total_seconds(), 15 * 60)

    def test_the_last_good_data_stays_and_turns_stale(self):
        self.store.save("figmamcp", {"kept": True}, T0 - timedelta(hours=2))
        later = T0 + timedelta(hours=2)
        self.store.refresh_due(self.fetchers(MIXPANEL_SOURCES), later)
        self.assertEqual(self.store.load("figmamcp"), {"kept": True})
        self.assertTrue(self.store.stale("figmamcp", later))
        self.assertEqual(len(self.store.errors), 1)

    def test_sites_is_not_held_by_the_mixpanel_cooldown_and_does_not_clear_it(self):
        """sites uses Forge and Marketplace, so a Mixpanel cooldown neither skips it nor resets on its success."""
        def sites():
            self.calls.append("sites")
            return {"rows": []}
        self.store.refresh_due(self.fetchers(MIXPANEL_SOURCES), T0)
        until = self.store.cooldown_until("mixpanel")
        self.store.refresh_due({"sites": sites}, T0 + timedelta(minutes=1))
        self.assertEqual(self.calls[-1], "sites")
        self.assertEqual(self.store.cooldown_until("mixpanel"), until)

    def test_a_forge_failure_in_sites_keeps_the_normal_60_second_retry(self):
        def forge_failed():
            self.calls.append("sites")
            raise RuntimeError("every forge install list read failed")
        self.store.refresh_due({"sites": forge_failed}, T0)
        self.assertIsNone(self.store.cooldown_until("mixpanel"))
        self.store.refresh_due({"sites": forge_failed}, T0 + timedelta(seconds=60))
        self.assertEqual(self.calls, ["sites", "sites"])

    def run_a_day(self, failing):
        """One refresh a minute for 24 h; the sections in `failing` always answer 429."""
        attempts = []  # (minute, name)
        minute = 0

        def fetcher(name):
            def fetch():
                attempts.append((minute, name))
                if name in failing:
                    raise MixpanelUnavailable("Mixpanel JQL HTTP 429")
                return {"minute": minute}
            return fetch

        fetchers = {name: fetcher(name) for name in ("figmamcp", "diagramly", "mixpanel")}
        for minute in range(24 * 60):
            self.store.refresh_due(fetchers, T0 + timedelta(minutes=minute))
        return {name: [m for m, n in attempts if n == name] for name in fetchers}

    def test_one_section_that_always_hits_the_quota_does_not_starve_the_others(self):
        calls = self.run_a_day({"diagramly"})
        for name in ("figmamcp", "mixpanel"):
            gaps = [b - a for a, b in zip(calls[name], calls[name][1:] + [24 * 60])]
            self.assertTrue(gaps, f"{name} was never called")
            self.assertLessEqual(max(gaps), 3 * 60, f"{name} turns stale")
        # the others succeeding must not put the failing section back on the short backoff
        self.assertLessEqual(len(calls["diagramly"]), 26)

    def test_when_every_section_hits_the_quota_they_take_turns_at_the_same_request_rate(self):
        calls = self.run_a_day(set(MIXPANEL_SOURCES))
        counts = [len(calls[name]) for name in MIXPANEL_SOURCES]
        self.assertEqual(sum(counts), 26)  # one request per cooldown, as before
        self.assertGreaterEqual(min(counts), 8)

    def test_the_cooldown_group_comes_from_the_store(self):
        self.assertEqual({n for n, g in store_module.COOLDOWN_GROUPS.items() if g == "mixpanel"},
                         set(MIXPANEL_SOURCES))

if __name__ == "__main__":
    unittest.main()
