"""A failed, duplicated or incomplete Forge read never erases a confirmed dual install (badge B); a complete read
that no longer lists one product does. End to end: fake CLI output, the ledger, the sites section, the drawn row.
"""
import datetime as dt
import http.client
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import test_forge_installs
from layout import SECTIONS, Canvas, draw_sites
from sources import forge_installs as fi
from sources import sites
from test_forge_installs import row

setUpModule, tearDownModule = test_forge_installs.setUpModule, test_forge_installs.tearDownModule
T0 = dt.datetime(2026, 12, 1, 1, 0, tzinfo=dt.timezone.utc)  # 12:00 Sydney
HOUR = dt.timedelta(hours=1)
DUAL, OTHER, LATE = "example-dual.atlassian.net", "example-a.atlassian.net", "example-b.atlassian.net"


class Forge:
    """Fake Forge: per app, the outcome of each attempt (the last repeats) and the total the API reports."""

    def __init__(self, totals=None, **attempts):
        self.attempts, self.totals, self.reads = attempts, totals or {}, []

    def run(self, product):
        key = product["key"]
        outcomes = self.attempts.get(key, [[]])
        out = outcomes[min(self.reads.count(key), len(outcomes) - 1)]
        self.reads.append(key)
        if isinstance(out, BaseException):
            raise out
        return json.dumps(out)

    def total(self, product):
        key = product["key"]
        if key in self.totals:
            if isinstance(self.totals[key], BaseException):
                raise self.totals[key]
            return self.totals[key]
        last = self.attempts.get(key, [[]])[-1]
        return 0 if isinstance(last, BaseException) else len({r["id"] for r in last})


class KeptBadge(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "forge-installs.json"
        self.fetch(Forge(lite=[[row(DUAL), row(OTHER)]], full=[[]]), T0 - HOUR)
        first = self.fetch(Forge(lite=[[row(DUAL), row(OTHER)]], full=[[row(DUAL)]]), T0)
        self.assertEqual(self.badge(first), "BOTH")

    def fetch(self, forge, now):
        with mock.patch.object(fi, "run_forge", forge.run), \
                mock.patch.object(fi, "total_installs", forge.total, create=True):
            return sites.fetch(forge=lambda: fi.observe(now=now, path=self.path), licenses=lambda: [], now=now,
                               activity_loader=lambda: None)

    def badge(self, out):
        return next(r for r in out["rows"] if r["name"] == "example-dual")["product"]

    def texts(self, out, now):
        c, seen = Canvas(), []
        real = c.text
        c.text = lambda x, y, value, *a, **k: (seen.append(str(value)), real(x, y, value, *a, **k))[1]
        draw_sites(c, out, SECTIONS["sites"][1], now)
        return seen

    # Page-boundary duplicates
    def test_a_duplicate_that_hides_another_row_keeps_b(self):
        forge = Forge(lite=[[row(OTHER), row(OTHER)]], full=[[row(DUAL)]], totals={"lite": 2})
        out = self.fetch(forge, T0 + HOUR)
        self.assertEqual(self.badge(out), "BOTH")
        self.assertIn("lite", out["install_error"])

    def test_an_identical_duplicate_with_nothing_missing_is_a_complete_read(self):
        forge = Forge(lite=[[row(DUAL), row(DUAL), row(OTHER)]], full=[[row(DUAL)]])
        out = self.fetch(forge, T0 + HOUR)
        self.assertEqual(self.badge(out), "BOTH")
        self.assertNotIn("install_error", out)
        self.assertEqual(forge.reads.count("lite"), 1)

    def test_a_missing_row_without_a_duplicate_is_not_a_removal(self):
        out = self.fetch(Forge(lite=[[row(OTHER)]], full=[[row(DUAL)]], totals={"lite": 2}), T0 + HOUR)
        self.assertEqual(self.badge(out), "BOTH")

    # Failed reads
    def test_a_failed_read_of_either_app_keeps_b(self):
        for key in ("lite", "full"):
            with self.subTest(key):
                good = {"lite": [[row(DUAL), row(OTHER)]], "full": [[row(DUAL)]]}
                out = self.fetch(Forge(**{**good, key: [RuntimeError("forge exited 1")]}), T0 + HOUR)
                self.assertEqual(self.badge(out), "BOTH")
                self.assertIn(key, out["install_error"])

    def test_an_unknown_total_is_not_a_complete_read(self):
        out = self.fetch(Forge(lite=[[row(OTHER)]], full=[[row(DUAL)]], totals={"lite": OSError("down")}), T0 + HOUR)
        self.assertEqual(self.badge(out), "BOTH")

    def test_a_cut_off_count_answer_is_an_incomplete_read(self):
        # http.client errors are not OSError
        forge = Forge(lite=[[row(OTHER)]], full=[[row(DUAL)]], totals={"lite": http.client.IncompleteRead(b"")})
        out = self.fetch(forge, T0 + HOUR)
        self.assertEqual(self.badge(out), "BOTH")
        self.assertIn("lite", out["install_error"])

    # Complete reads decide
    def test_a_complete_read_without_the_site_clears_b(self):
        for lite, full in (([[row(OTHER)]], [[row(DUAL)]]), ([[row(DUAL), row(OTHER)]], [[]])):
            with self.subTest(lite=len(lite[0])):
                out = self.fetch(Forge(lite=lite, full=full), T0 + HOUR)
                self.assertEqual(self.badge(out), "FULL")
                self.assertNotIn("install_error", out)
                self.fetch(Forge(lite=[[row(DUAL), row(OTHER)]], full=[[row(DUAL)]]), T0 + HOUR)

    def test_a_removal_stays_removed_when_the_next_read_fails(self):
        self.fetch(Forge(lite=[[row(OTHER)]], full=[[row(DUAL)]]), T0 + HOUR)
        out = self.fetch(Forge(lite=[RuntimeError("down")], full=[[row(DUAL)]]), T0 + 2 * HOUR)
        self.assertEqual(self.badge(out), "FULL")

    # Bounded retry
    def test_an_incomplete_read_is_retried_and_a_complete_one_is_used(self):
        forge = Forge(lite=[[row(OTHER), row(OTHER)], [row(DUAL), row(OTHER)]], full=[[row(DUAL)]])
        out = self.fetch(forge, T0 + HOUR)
        self.assertEqual((self.badge(out), forge.reads.count("lite"), forge.reads.count("full")), ("BOTH", 2, 1))
        self.assertNotIn("install_error", out)

    def test_retries_are_bounded(self):
        forge = Forge(lite=[[row(OTHER)]], full=[[row(DUAL)]], totals={"lite": 2})
        self.fetch(forge, T0 + HOUR)
        self.assertEqual(forge.reads.count("lite"), fi.READ_ATTEMPTS)

    def test_no_new_attempt_starts_after_the_retry_window(self):
        clock = iter([0, fi.RETRY_WINDOW + 1])
        forge = Forge(lite=[[row(OTHER)]], totals={"lite": 2})
        with self.assertRaises(RuntimeError):
            fi.complete_read({"key": "lite"}, forge.run, forge.total, clock=lambda: next(clock))
        self.assertEqual(forge.reads, ["lite"])

    def test_a_total_that_changes_during_the_read_is_not_complete(self):
        # an uninstall mid-read can shift one row off a page: the unique count then equals only the later total
        totals = iter([3, 2])
        with self.assertRaises(RuntimeError):
            fi._attempt({"key": "lite"}, lambda _: json.dumps([row(DUAL), row(OTHER)]), lambda _: next(totals))

    # Age
    def test_a_kept_b_shows_when_it_was_confirmed_and_a_fresh_one_does_not(self):
        fresh = self.fetch(Forge(lite=[[row(DUAL), row(OTHER)]], full=[[row(DUAL)]]), T0 + HOUR)
        self.assertFalse([t for t in self.texts(fresh, T0 + HOUR) if "B as of" in t])
        down = Forge(lite=[RuntimeError("down")], full=[[row(DUAL)]])
        kept = self.fetch(down, T0 + 2 * HOUR)
        self.assertTrue([t for t in self.texts(kept, T0 + 2 * HOUR) if t.endswith("B as of 13:00")])
        kept = self.fetch(down, T0 + 24 * HOUR)  # the older side's time, still the last complete Lite read
        self.assertTrue([t for t in self.texts(kept, T0 + 24 * HOUR) if t.endswith("B as of 1 Dec")])

    def test_a_cached_b_shows_its_age_when_every_read_fails(self):
        # every read failing raises, so the store keeps the last section, whose B was fresh when it was saved
        out = self.fetch(Forge(lite=[[row(DUAL), row(OTHER)]], full=[[row(DUAL)]]), T0 + HOUR)
        dead = [RuntimeError("down")]
        with self.assertRaises(RuntimeError):
            self.fetch(Forge(lite=dead, full=dead, diagramly=dead, asyncapi=dead), T0 + 2 * HOUR)
        self.assertTrue([t for t in self.texts(out, T0 + 2.2 * HOUR) if t.endswith("B as of 13:00")])

    def test_the_age_is_never_cut_by_a_long_place(self):
        out = self.fetch(Forge(lite=[RuntimeError("down")], full=[[row(DUAL)]]), T0 + HOUR)
        out["rows"][0]["place"] = "A very long region name / and an equally long country"
        self.assertTrue([t for t in self.texts(out, T0 + HOUR) if t.endswith("B as of 12:00")])


if __name__ == "__main__":
    unittest.main()
