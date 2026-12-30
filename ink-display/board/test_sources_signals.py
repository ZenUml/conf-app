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
    out = {"customer": customer, "what": "The customer requested a response", "ask": ask,
           "kind": "reply", "waiting_since": since, "source": source}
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
        self.assertEqual(out["by_source"], {"jira": 1, "email": 1, "queue": 1})

    def test_source_counts_cover_every_item_not_only_shown_rows(self):
        items = [item(f"s{i}", "2026-12-01T10:00:00+11:00", source=src)
                 for i, src in enumerate(["jira", "jira", "email", "queue", "queue", "queue", "slack", ""])]
        self.assertEqual(waiting.build({"items": items}, NOW)["by_source"],
                         {"jira": 2, "email": 1, "queue": 3, "slack": 1, "unknown": 1})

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
            path.write_text(json.dumps(dict(self.DOC, schema_version=2)))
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

    def test_query_asks_the_export_for_the_product_and_window(self):
        spec = figmamcp.query(NOW)
        self.assertEqual((spec["from_date"], spec["to_date"]), ("2026-11-19", "2026-12-03"))  # UTC days; NOW is 3 Dec 23:00 UTC
        self.assertEqual(spec["events"], ["px_usage"])
        self.assertEqual(spec["where"], 'properties["product"]=="figmamcp"')

    def test_export_events_become_the_rows_the_old_jql_returned(self):
        def ev(ident, at, ok=0, err=0, internal=False, product="figmamcp"):
            return {"event": "px_usage", "properties": {"time": int(at.timestamp()), "distinct_id": ident,
                                                         "calls_ok": ok, "calls_err": err, "is_internal": internal,
                                                         "product": product}}
        at = dt.datetime(2026, 12, 4, 1, 10, tzinfo=MEL)
        events = [ev("i1", at, ok=2), ev("i1", at.replace(minute=50), err=1),  # same hour: summed
                  ev("i1", at + dt.timedelta(hours=1), ok=1),
                  ev("i2", at, internal=True),  # no calls: kept with value 0, as JQL did; build() drops it
                  ev("i3", at, ok=5, product="passetta")]  # other product: dropped
        rows = sorted(figmamcp.rows_from_events(events), key=lambda r: (r["key"][0], r["key"][1]))
        self.assertEqual(rows, [{"key": ["i1", hour(at), False], "value": 3},
                                {"key": ["i1", hour(at) + 1, False], "value": 1},
                                {"key": ["i2", hour(at), True], "value": 0}])

    def test_to_date_is_never_after_the_utc_date(self):
        early = dt.datetime(2026, 12, 7, 8, 0, tzinfo=MEL)  # still 6 Dec in UTC
        self.assertEqual(figmamcp.query(early)["to_date"], "2026-12-06")

    def test_fetch_runs_the_query_through_the_runner(self):
        specs = []
        out = figmamcp.fetch(runner=lambda spec: specs.append(spec) or [], now=NOW)
        self.assertEqual(specs, [figmamcp.query(NOW)])
        self.assertEqual(out["active_7d"], 0)


class DiagramlyTest(unittest.TestCase):
    """Signed-in users who generated a diagram per Melbourne day: 14 full days plus today (partial)."""
    def test_build_gives_fourteen_full_days_plus_today_marked_partial(self):
        counts = {dt.date(2026, 12, 4): 3, dt.date(2026, 12, 3): 6, dt.date(2026, 11, 20): 7, dt.date(2026, 11, 19): 99}
        out = diagramly.build(counts, NOW)
        self.assertEqual(len(out["daily"]), 15)
        self.assertEqual(out["daily"][0], {"day": "11-20", "users": 7})
        self.assertEqual(out["daily"][-2], {"day": "12-03", "users": 6})
        self.assertEqual(out["daily"][-1], {"day": "12-04", "users": 3, "partial": True})
        self.assertTrue(out["includes_internal"])
        self.assertNotIn("sample", out)

    def test_fetch_calls_the_plugged_query_with_the_window(self):
        calls = []
        def query(first, last, internal):
            calls.append((first, last))
            return {last: 5}
        out = diagramly.fetch(query=query, now=NOW, internal=None)
        self.assertEqual(calls, [(dt.date(2026, 11, 20), dt.date(2026, 12, 4))])
        self.assertEqual(out["daily"][-1]["users"], 5)

    def test_query_asks_the_export_for_the_confirmed_definition(self):
        spec = diagramly.query(dt.date(2026, 11, 20), dt.date(2026, 12, 4), NOW)
        self.assertEqual((spec["from_date"], spec["to_date"]), ("2026-11-19", "2026-12-03"))  # NOW is 3 Dec in UTC
        self.assertEqual(spec["events"], ["diagram_generated"])
        self.assertIn('properties["product_type"]=="diagramly-web"', spec["where"])
        self.assertIn('properties["environment"]=="production"', spec["where"])

    def test_to_date_is_never_after_the_utc_date(self):
        early = dt.datetime(2026, 12, 7, 8, 0, tzinfo=MEL)
        spec = diagramly.query(dt.date(2026, 11, 23), dt.date(2026, 12, 7), early)
        self.assertEqual((spec["from_date"], spec["to_date"]), ("2026-11-22", "2026-12-06"))

    def test_export_events_are_filtered_like_the_old_jql(self):
        def ev(user, at, diagram="d1", product_type="diagramly-web", environment="production"):
            return {"event": "diagram_generated", "properties": {
                "time": int(at.timestamp()), "user_id": user, "diagram_id": diagram,
                "product_type": product_type, "environment": environment}}
        at = dt.datetime(2026, 12, 4, 9, 0, tzinfo=MEL)
        events = [ev("u1", at), ev("u1", at), ev("u2", at), ev("", at), ev("u3", at, diagram=None),
                  ev("u4", at, product_type="lite"), ev("u5", at, environment="staging")]
        self.assertEqual(diagramly.rows_from_events(events),
                         [{"key": [hour(at), "u1"], "value": 2}, {"key": [hour(at), "u2"], "value": 1}])

    def test_internal_user_ids_are_excluded(self):
        at = dt.datetime(2026, 12, 8, 9, 0, tzinfo=MEL)
        events = [{"event": "diagram_generated", "properties": {
            "time": int(at.timestamp()), "user_id": user, "diagram_id": "d1",
            "product_type": "diagramly-web", "environment": "production"}} for user in ("test-account", "real-user")]
        rows = diagramly.rows_from_events(events, internal={"test-account"})
        self.assertEqual(diagramly.distinct_per_day(rows), {dt.date(2026, 12, 8): 1})

    def test_internal_ids_come_from_the_local_list_and_the_signup_check_log(self):
        with tempfile.TemporaryDirectory() as tmp:
            config, log = Path(tmp, "diagramly-internal.json"), Path(tmp, "signup-e2e.log")
            config.write_text(json.dumps({"user_ids": ["cfixtureowner00000000000a"]}))
            log.write_text("2026-12-01T00:00:00Z PASS user cfixturee2e0000000000000b created, job COMPLETED\n"
                           "2026-12-01T08:00:00Z FAIL step 2, no user\n")
            self.assertEqual(diagramly.internal_ids(config, log),
                             {"cfixtureowner00000000000a", "cfixturee2e0000000000000b"})
            self.assertEqual(diagramly.internal_ids(config, Path(tmp, "missing.log")), {"cfixtureowner00000000000a"})
            self.assertIsNone(diagramly.internal_ids(Path(tmp, "missing.json"), Path(tmp, "missing.log")))

    def test_fetch_excludes_internal_and_says_so_only_when_a_list_loaded(self):
        seen = []
        def query(first, last, internal):
            seen.append(internal)
            return {last: 1}
        out = diagramly.fetch(query=query, now=NOW, internal={"cfixtureowner00000000000a"})
        self.assertEqual(seen, [{"cfixtureowner00000000000a"}])
        self.assertFalse(out["includes_internal"])
        out = diagramly.fetch(query=query, now=NOW, internal=None)
        self.assertEqual(seen[-1], set())
        self.assertTrue(out["includes_internal"])

    def test_mixpanel_rows_become_distinct_users_per_melbourne_day(self):
        def hour(*args):
            return int(dt.datetime(*args, tzinfo=MEL).timestamp() // 3600)
        rows = [{"key": [hour(2026, 12, 4, 0, 30), "u1"], "value": 2},
                {"key": [hour(2026, 12, 4, 9, 0), "u1"], "value": 1},
                {"key": [hour(2026, 12, 4, 9, 0), "u2"], "value": 1},
                {"key": [hour(2026, 12, 3, 23, 0), "u3"], "value": 1}]
        self.assertEqual(diagramly.distinct_per_day(rows), {dt.date(2026, 12, 4): 2, dt.date(2026, 12, 3): 1})


if __name__ == "__main__":
    unittest.main()
