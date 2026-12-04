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


def item(customer, since, ask="approve a reply draft", source="email", ref=None):
    out = {"customer": customer, "ask": ask, "waiting_since": since, "source": source}
    if ref:
        out["ref"] = ref
    return out


class WaitingTest(unittest.TestCase):
    """Inbox file written by the Conf App bot: generated_at, items[], optional errors[]."""
    DOC = {"generated_at": "2026-12-03T23:00:00Z", "items": [
        item("acme-widgets", "2026-11-22T08:00:00+11:00", source="jira", ref="ZEN-1"),
        item("globex", "2026-11-29T10:00:00+11:00", ask="confirm a refund", source="queue"),
        item("initech", "2026-12-03T12:00:00+11:00", ask="pick a discount"),
    ]}

    def test_rows_oldest_first_with_whole_days(self):
        doc = dict(self.DOC, items=list(reversed(self.DOC["items"])))
        out = waiting.build(doc, NOW)
        self.assertEqual(out["count"], 3)
        self.assertEqual([r["customer"] for r in out["rows"]], ["acme-widgets", "globex", "initech"])
        self.assertEqual([r["days"] for r in out["rows"]], [12, 5, 0])
        self.assertEqual(out["oldest_days"], 12)
        self.assertEqual(out["rows"][1]["ask"], "confirm a refund")
        self.assertEqual(out["generated_at"], "2026-12-03T23:00:00Z")
        self.assertEqual(out["errors"], 0)

    def test_utc_and_offset_timestamps_give_the_same_days(self):
        a = waiting.build({"items": [item("a", "2026-11-30T23:00:00Z")]}, NOW)["rows"][0]["days"]
        b = waiting.build({"items": [item("a", "2026-12-01T10:00:00+11:00")]}, NOW)["rows"][0]["days"]
        self.assertEqual((a, b), (3, 3))

    def test_marker_is_over_48_hours(self):
        doc = {"items": [item("a", "2026-12-02T09:59:00+11:00"), item("b", "2026-12-02T10:00:00+11:00")]}
        rows = {r["customer"]: r["marked"] for r in waiting.build(doc, NOW)["rows"]}
        self.assertEqual(rows, {"a": True, "b": False})

    def test_when_every_row_is_over_48_hours_only_rows_over_7_days_are_marked(self):
        doc = {"items": [item("old", "2026-11-27T09:59:00+11:00"), item("edge", "2026-11-27T10:00:00+11:00"),
                         item("mid", "2026-11-30T10:00:00+11:00")]}
        rows = {r["customer"]: r["marked"] for r in waiting.build(doc, NOW)["rows"]}
        self.assertEqual(rows, {"old": True, "edge": False, "mid": False})

    def test_errors_and_empty(self):
        out = waiting.build({"generated_at": "2026-12-04T09:00:00+11:00", "items": [], "errors": ["jira: 401"]}, NOW)
        self.assertEqual((out["count"], out["oldest_days"], out["errors"]), (0, None, 1))

    def test_fetch_reads_the_inbox_without_writing(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "customers-waiting.json"
            path.write_text(json.dumps(self.DOC))
            before = path.stat().st_mtime_ns
            self.assertEqual(waiting.fetch(path, NOW)["count"], 3)
            self.assertEqual(path.stat().st_mtime_ns, before)
            self.assertEqual(sorted(p.name for p in Path(d).iterdir()), ["customers-waiting.json"])

    def test_default_path_is_the_board_inbox_not_the_queue(self):
        self.assertEqual(waiting.INBOX, Path.home() / ".local/share/remarkable-board/inbox/customers-waiting.json")
        self.assertFalse(hasattr(waiting, "QUEUE"))


class WeekdayStaleTest(unittest.TestCase):
    """Stale = more than 26 weekday hours (Mon-Fri, Melbourne) since generated_at."""
    def at(self, *args):
        return dt.datetime(*args, tzinfo=MEL)

    def test_weekday_hours_skip_the_weekend(self):
        self.assertEqual(waiting.weekday_hours(self.at(2026, 12, 4, 17), self.at(2026, 12, 7, 10)), 17)  # Fri->Mon
        self.assertEqual(waiting.weekday_hours(self.at(2026, 12, 5, 9), self.at(2026, 12, 6, 20)), 0)  # Sat->Sun
        self.assertEqual(waiting.weekday_hours(self.at(2026, 12, 2, 10), self.at(2026, 12, 3, 13)), 27)

    def test_stale_threshold_is_26_weekday_hours(self):
        self.assertFalse(waiting.inbox_stale("2026-12-02T11:00:00+11:00", self.at(2026, 12, 3, 13)))  # 26 h
        self.assertTrue(waiting.inbox_stale("2026-12-02T10:59:00+11:00", self.at(2026, 12, 3, 13)))
        self.assertFalse(waiting.inbox_stale("2026-12-04T09:00:00+11:00", self.at(2026, 12, 7, 9)))  # weekend
        self.assertTrue(waiting.inbox_stale("2026-12-04T09:00:00+11:00", self.at(2026, 12, 8, 9)))  # 15+24 h
        self.assertTrue(waiting.inbox_stale(None, self.at(2026, 12, 3, 13)))
        self.assertTrue(waiting.inbox_stale("not a time", self.at(2026, 12, 3, 13)))

    def test_naive_now_is_local_time(self):
        self.assertTrue(waiting.inbox_stale("2026-12-02T10:59:00+11:00", dt.datetime(2026, 12, 3, 13)))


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
