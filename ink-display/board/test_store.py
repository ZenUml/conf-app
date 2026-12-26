import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

from store import INTERVALS, Store

T0 = datetime(2026, 11, 6, 12, 0)


class StoreTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store = Store(Path(self.tmp.name) / "cache")

    def test_mixpanel_is_hourly_and_the_retired_billing_snapshot_no_longer_forces_a_refresh(self):
        import os
        self.store.save("mixpanel", {}, T0)
        source = self.store.dir.parent / "mixpanel-usage.json"
        source.write_text("{}")
        cache_time = self.store._path("mixpanel").stat().st_mtime_ns
        os.utime(source, ns=(cache_time + 1000000, cache_time + 1000000))
        self.assertFalse(self.store.due("mixpanel", T0))
        self.assertFalse(self.store.due("mixpanel", T0 + timedelta(seconds=3599)))
        self.assertTrue(self.store.due("mixpanel", T0 + timedelta(seconds=3600)))
        calls = []
        def fail():
            calls.append(1)
            raise ValueError("invalid")
        later = T0 + timedelta(hours=1)
        self.store.refresh_due({"mixpanel": fail}, later)
        self.store.refresh_due({"mixpanel": fail}, later + timedelta(seconds=30))
        self.assertEqual(len(calls), 1)
        self.store.refresh_due({"mixpanel": fail}, later + timedelta(seconds=60))
        self.assertEqual(len(calls), 2)

    def test_partial_data_is_fetched_again_after_an_hour(self):
        from store import PARTIAL_RETRY_SECONDS
        self.assertEqual(PARTIAL_RETRY_SECONDS, 3600)
        self.store.save("customers", {"rows": [], "partial": True}, T0)
        self.assertFalse(self.store.due("customers", T0 + timedelta(seconds=3599)))
        self.assertTrue(self.store.due("customers", T0 + timedelta(seconds=3600)))
        self.store.save("customers", {"rows": []}, T0)
        self.assertFalse(self.store.due("customers", T0 + timedelta(seconds=3600)))

    def test_sites_is_read_every_hour_and_a_partial_read_is_not_slower(self):
        self.assertEqual(INTERVALS["sites"], 3600)
        for partial in (True, False):
            self.store.save("sites", {"rows": [], "partial": partial}, T0)
            self.assertFalse(self.store.due("sites", T0 + timedelta(seconds=3599)))
            self.assertTrue(self.store.due("sites", T0 + timedelta(seconds=3600)))

    def test_legacy_sites_cache_refreshes_before_its_hourly_deadline(self):
        self.store.save("sites", {"funnel": {"now": [4, None, None, None, 0]}, "rows": []}, T0)
        self.assertTrue(self.store.due("sites", T0 + timedelta(seconds=1)))

    def test_loading_a_legacy_sites_cache_clears_unverified_activity(self):
        data = {"funnel": {"now": [4, 2, 1, 1, 0], "before": [2, None, None, None, 0]},
                "rows": [{"name": "example-site", "steps": [True, True, True, True, False]}]}
        self.store.save("sites", data, T0)
        loaded = self.store.load("sites")
        self.assertEqual(loaded["funnel"]["now"], [4, None, None, None, None])
        self.assertEqual(loaded["funnel"]["before"], [2, None, None, None, None])
        self.assertEqual(loaded["rows"][0]["steps"], [True, None, None, None, None])

    def test_design_table_states_the_sites_interval(self):
        design = (Path(__file__).parent / "DESIGN.md").read_text()
        row = next(line for line in design.splitlines() if line.startswith("| sites |"))
        self.assertEqual(row.split("|")[2].strip(), "1 h")

    def test_intervals(self):
        self.assertEqual(INTERVALS, {"tokens": 300, "revenue": 3600, "gcp": 300, "aws": 300, "waiting": 300, "figmamcp": 3600, "diagramly": 900, "customers": 43200, "sites": 3600, "credits": 300, "fullscreen": 300, "mixpanel": 3600})

    def test_save_and_load_round_trip(self):
        self.assertIsNone(self.store.load("revenue"))
        self.store.save("revenue", {"rows": []}, T0)
        self.assertEqual(self.store.load("revenue"), {"rows": []})

    def test_timezone_aware_timestamp_is_read_as_local_time(self):
        aware = (T0 - timedelta(seconds=60)).astimezone()
        self.store.save("revenue", {"rows": []}, aware)
        self.assertFalse(self.store.due("revenue", T0))
        self.assertFalse(self.store.stale("revenue", T0))

    def test_due_and_stale_boundaries(self):
        self.assertTrue(self.store.due("tokens", T0))
        self.store.save("tokens", {}, T0)
        self.assertFalse(self.store.due("tokens", T0 + timedelta(seconds=299)))
        self.assertTrue(self.store.due("tokens", T0 + timedelta(seconds=300)))
        self.assertFalse(self.store.stale("tokens", T0 + timedelta(seconds=900)))
        self.assertTrue(self.store.stale("tokens", T0 + timedelta(seconds=901)))

    def test_refresh_calls_only_due_fetchers_and_reports_changes(self):
        calls = []
        self.store.save("revenue", {"v": 1}, T0)
        fetchers = {"revenue": lambda: calls.append("revenue") or {"v": 1},
                    "aws": lambda: calls.append("aws") or {"v": 2}}
        changed = self.store.refresh_due(fetchers, T0 + timedelta(seconds=10))
        self.assertEqual(calls, ["aws"])
        self.assertEqual(changed, {"aws"})
        self.assertEqual(self.store.load("aws"), {"v": 2})

    def test_failed_fetch_keeps_old_file_and_records_error(self):
        self.store.save("aws", {"v": 1}, T0)

        def boom():
            raise RuntimeError("no network")
        changed = self.store.refresh_due({"aws": boom}, T0 + timedelta(seconds=400))
        self.assertEqual(changed, set())
        self.assertEqual(self.store.load("aws"), {"v": 1})
        self.assertIn("no network", self.store.errors["aws"])

    def test_failed_fetch_is_not_retried_every_loop(self):
        calls = []

        def boom():
            calls.append(1)
            raise RuntimeError("x")
        self.store.refresh_due({"aws": boom}, T0)
        self.store.refresh_due({"aws": boom}, T0 + timedelta(seconds=30))
        self.assertEqual(len(calls), 1)
        self.store.refresh_due({"aws": boom}, T0 + timedelta(seconds=61))
        self.assertEqual(len(calls), 2)

    def test_success_clears_the_error(self):
        self.store.errors["aws"] = "old"
        self.store.refresh_due({"aws": lambda: {}}, T0)
        self.assertNotIn("aws", self.store.errors)

    def test_corrupt_file_counts_as_missing(self):
        self.store.save("revenue", {}, T0)
        (self.store.dir / "revenue.json").write_text("{nope")
        self.assertIsNone(self.store.load("revenue"))
        self.assertTrue(self.store.due("revenue", T0))


if __name__ == "__main__":
    unittest.main()
