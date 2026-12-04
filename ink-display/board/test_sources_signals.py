"""Read-only sources of the SIGNALS row. Customer names here are invented."""
import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path
from zoneinfo import ZoneInfo

from sources import diagramly, figmamcp, waiting

MEL = ZoneInfo("Australia/Melbourne")
NOW = dt.datetime(2026, 12, 4, 10, 0, tzinfo=MEL)


def item(customer, first, status="pending_user", needs="owner answer: approve a note", last="2026-12-04T09:00+11:00"):
    return {"id": customer, "customer": customer, "status": status, "needs": needs,
            "first_seen_tick": first, "last_checked_tick": last}


class WaitingTest(unittest.TestCase):
    QUEUE = {"items": [
        item("globex", "2026-11-29T10:00+11:00", needs="owner action: finish verification"),
        item("acme-widgets", "2026-11-22T08:00+11:00", last="2026-12-03T09:00+11:00"),
        item("initech", "2026-12-03T12:00+11:00"),
        item("umbrella", "2026-11-01T10:00+11:00", needs="none"),
        item("hooli", "2026-11-01T10:00+11:00", status="resolved"),
    ]}

    def test_only_pending_items_that_need_the_owner_longest_wait_first(self):
        out = waiting.build(self.QUEUE, NOW)
        self.assertEqual(out["count"], 3)
        self.assertEqual([r["customer"] for r in out["rows"]], ["acme-widgets", "globex", "initech"])
        self.assertEqual([r["days"] for r in out["rows"]], [12, 5, 0])
        self.assertEqual(out["oldest_days"], 12)
        self.assertEqual(out["rows"][1]["phrase"], "owner action: finish verification")
        self.assertEqual(out["scanned_at"], "2026-12-04T09:00+11:00")

    def test_overdue_means_more_than_48_hours(self):
        queue = {"items": [item("a", "2026-12-02T09:59+11:00"), item("b", "2026-12-02T10:00+11:00")]}
        rows = {r["customer"]: r["overdue"] for r in waiting.build(queue, NOW)["rows"]}
        self.assertEqual(rows, {"a": True, "b": False})

    def test_empty_queue(self):
        self.assertEqual(waiting.build({"items": []}, NOW)["count"], 0)
        self.assertIsNone(waiting.build({"items": []}, NOW)["oldest_days"])

    def test_fetch_reads_the_file_without_writing(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "queue.json"
            path.write_text(json.dumps(self.QUEUE))
            before = path.stat().st_mtime_ns
            self.assertEqual(waiting.fetch(path, NOW)["count"], 3)
            self.assertEqual(path.stat().st_mtime_ns, before)
            self.assertEqual(sorted(p.name for p in Path(d).iterdir()), ["queue.json"])


def hour(local: dt.datetime) -> int:
    return int(local.timestamp() // 3600)


class FigmaMcpTest(unittest.TestCase):
    def test_seven_day_union_of_installs_with_calls_and_fourteen_daily_points(self):
        rows = [
            {"key": ["i1", hour(dt.datetime(2026, 12, 4, 1, 0, tzinfo=MEL)), False], "value": 3},
            {"key": ["i1", hour(dt.datetime(2026, 12, 3, 23, 0, tzinfo=MEL)), False], "value": 1},
            {"key": ["i2", hour(dt.datetime(2026, 11, 28, 0, 30, tzinfo=MEL)), True], "value": 2},  # day 7 of 7
            {"key": ["i3", hour(dt.datetime(2026, 11, 27, 23, 0, tzinfo=MEL)), False], "value": 5},  # day 8: out
            {"key": ["i4", hour(dt.datetime(2026, 12, 4, 2, 0, tzinfo=MEL)), False], "value": 0},  # no calls
        ]
        out = figmamcp.build(rows, NOW)
        self.assertEqual(out["active_7d"], 2)
        self.assertEqual(out["internal_7d"], 1)
        self.assertEqual((out["goal"], out["goal_date"]), (30, "12-20"))
        self.assertEqual(len(out["daily"]), 14)
        self.assertEqual(out["daily"][-1], {"day": "12-04", "active": 1})
        self.assertEqual(out["daily"][-2], {"day": "12-03", "active": 1})
        self.assertEqual(out["daily"][0]["day"], "11-21")

    def test_jql_filters_the_product_and_window(self):
        script = figmamcp.jql(NOW)
        self.assertIn("px_usage", script)
        self.assertIn("figmamcp", script)
        self.assertIn("2026-11-19", script)  # 14 local days plus one day of UTC slack


class DiagramlyTest(unittest.TestCase):
    def rows(self):
        utc = dt.timezone.utc
        return [
            ("FAILED", dt.datetime(2026, 12, 3, 22, 0, tzinfo=utc)),
            ("COMPLETED", dt.datetime(2026, 12, 3, 12, 0, tzinfo=utc)),
            ("COMPLETED", dt.datetime(2026, 12, 3, 0, 0, tzinfo=utc)),
            ("RUNNING", dt.datetime(2026, 12, 3, 22, 30, tzinfo=utc)),
            ("FAILED", dt.datetime(2026, 12, 2, 22, 0, tzinfo=utc)),  # 25 h ago: chart only
            ("FAILED", dt.datetime(2026, 11, 20, 0, 0, tzinfo=utc)),  # outside both
        ]

    def test_last_24h_ratio_and_seven_day_failed_bars(self):
        out = diagramly.build(self.rows(), NOW)
        self.assertEqual((out["failed_24h"], out["finished_24h"]), (1, 3))
        self.assertEqual(len(out["daily"]), 7)
        self.assertEqual(out["daily"][-1], {"day": "12-04", "failed": 1})
        self.assertEqual(out["daily"][-2], {"day": "12-03", "failed": 1})
        self.assertNotIn("sample", out)

    def test_query_keeps_only_the_first_request_of_each_session_and_is_read_only(self):
        self.assertIn('DISTINCT ON ("sessionHash")', diagramly.SQL)
        self.assertIn('ORDER BY "sessionHash", "createdAt"', diagramly.SQL)
        self.assertTrue(diagramly.SQL.lstrip().startswith("SELECT"))
        self.assertEqual(diagramly.READ_ONLY_ARGS, ["-c", "BEGIN READ ONLY", "-c", diagramly.SQL, "-c", "COMMIT"])

    def test_fetch_refuses_without_a_read_only_url_and_refuses_owner_roles(self):
        with self.assertRaisesRegex(RuntimeError, "read-only"):
            diagramly.fetch(url="")
        with self.assertRaisesRegex(RuntimeError, "owner"):
            diagramly.fetch(url="postgresql://neondb_owner:x@host/db")

    def test_sample_is_marked(self):
        self.assertTrue(diagramly.sample(NOW)["sample"])
        self.assertEqual(len(diagramly.sample(NOW)["daily"]), 7)


if __name__ == "__main__":
    unittest.main()
