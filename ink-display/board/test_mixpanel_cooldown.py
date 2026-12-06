"""Mixpanel quota and access errors: fail fast, then back off all Mixpanel sections together.

On 2026-12-06 Mixpanel refused JQL for the board's credential (403), the store retried each of the four
Mixpanel sections every 60 s, the project's 60-queries-an-hour quota ran out (429), and mp_query's own
90-360 s retry sleeps held up the single refresh loop for every other section.
"""
import io
import json
import os
import tempfile
import unittest
import urllib.error
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

import store as store_module
from sources import figmamcp, mixpanel, sites
from store import Store

T0 = datetime(2026, 12, 6, 12, 0)
WORKTREE_MP_QUERY = str(Path(__file__).resolve().parents[2] / ".claude/skills/mixpanel/scripts/mp_query.py")
MIXPANEL_SOURCES = ("figmamcp", "diagramly", "mixpanel", "sites")


def http_error(code: int, error_code: str) -> urllib.error.HTTPError:
    body = json.dumps({"request": "/api/2.0/jql", "status": "error", "error": "fixture", "error_code": error_code})
    return urllib.error.HTTPError("https://mixpanel.com/api/2.0/jql", code, "fixture", {}, io.BytesIO(body.encode()))


class RunMixpanelTest(unittest.TestCase):
    """The one board helper that runs JQL through the mixpanel skill's mp_query.py."""

    def setUp(self):
        patches = [mock.patch.object(sites, "MP_QUERY", WORKTREE_MP_QUERY),
                   mock.patch.dict(os.environ, {"MIXPANEL_SA_USER": "fixture-user", "MIXPANEL_SA_SECRET": "fixture"}),
                   mock.patch("time.sleep")]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        import time
        self.sleep = time.sleep  # the mock

    def run_with(self, error):
        with mock.patch("urllib.request.urlopen", side_effect=error) as urlopen:
            with self.assertRaises(Exception) as caught:
                sites.run_mixpanel("function main() { return []; }")
        return caught.exception, urlopen

    def test_a_rate_limit_fails_at_once_without_sleeping(self):
        error, urlopen = self.run_with(http_error(429, "query_api.request.resource_exhausted"))
        self.assertEqual(urlopen.call_count, 1)
        self.sleep.assert_not_called()
        self.assertIsInstance(error, sites.MixpanelUnavailable)
        self.assertEqual(error.cooldown_group, "mixpanel")
        self.assertIn("429", str(error))
        self.assertIn("query_api.request.resource_exhausted", str(error))

    def test_a_jql_access_refusal_is_also_mixpanel_unavailable_and_names_its_error_code(self):
        error, urlopen = self.run_with(http_error(403, "query_api.request.jql_identity_not_allowed"))
        self.assertEqual(urlopen.call_count, 1)
        self.assertIsInstance(error, sites.MixpanelUnavailable)
        self.assertIn("403", str(error))
        self.assertIn("query_api.request.jql_identity_not_allowed", str(error))

    def test_other_http_errors_keep_their_type(self):
        error, _ = self.run_with(http_error(500, "fixture"))
        self.assertNotIsInstance(error, sites.MixpanelUnavailable)
        self.assertIsInstance(error, urllib.error.HTTPError)

    def test_every_board_mixpanel_caller_uses_the_helper(self):
        self.assertIs(figmamcp.run_jql, sites.run_mixpanel)
        self.assertIs(mixpanel.run_jql, sites.run_mixpanel)


class MixpanelUnavailable(RuntimeError):
    """Stands in for sources.sites.MixpanelUnavailable: the store reads only cooldown_group."""
    cooldown_group = "mixpanel"


class SharedCooldownTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store = Store(Path(self.tmp.name) / "cache")
        self.calls: list[str] = []
        self.fail = True

    def fetcher(self, name):
        def fetch():
            self.calls.append(name)
            if self.fail and name in MIXPANEL_SOURCES:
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
        self.fail = False
        self.store.refresh_due(self.fetchers(MIXPANEL_SOURCES), now)
        self.assertIsNone(self.store.cooldown_until("mixpanel"))
        self.fail = True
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

    def test_a_d1_rate_limit_in_sites_keeps_the_normal_60_second_retry(self):
        def d1_limited():
            self.calls.append("sites")
            raise RuntimeError("D1 query failed: d1_query: D1 API returned HTTP 429")
        self.store.refresh_due({"sites": d1_limited}, T0)
        self.assertIsNone(self.store.cooldown_until("mixpanel"))
        self.store.refresh_due({"sites": d1_limited}, T0 + timedelta(seconds=60))
        self.assertEqual(self.calls, ["sites", "sites"])

    def test_the_cooldown_group_comes_from_the_store(self):
        self.assertEqual({n for n, g in store_module.COOLDOWN_GROUPS.items() if g == "mixpanel"},
                         set(MIXPANEL_SOURCES))

if __name__ == "__main__":
    unittest.main()
