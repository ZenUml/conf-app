from contextlib import redirect_stdout
import datetime as dt
from io import BytesIO, StringIO
import json
import os
import sys
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import mp_export  # noqa: E402
import mp_quota  # noqa: E402
from export_fake import FakeExport, row  # noqa: E402
from mp_quota import project  # noqa: E402


def d(day):
    return dt.date(2026, 11, day)


class ProjectTest(unittest.TestCase):
    def test_splits_weekday_and_weekend_rates(self):
        # 2026-11-02 is a Monday. Days 2-6 weekdays at 100, 7-8 weekend at 10,
        # 9 (Monday) partial at 3.
        daily = {d(n): 100 for n in range(2, 7)}
        daily.update({d(7): 10, d(8): 10, d(9): 3})
        est = project(daily, d(30))
        self.assertEqual(est["used_complete_days"], 520)
        self.assertEqual((est["weekday_mean"], est["weekend_mean"]), (100, 10))
        # 9..30 holds 16 weekdays and 6 weekend days; the partial day counts in full.
        self.assertEqual((est["remaining_weekdays"], est["remaining_weekend_days"]), (16, 6))
        self.assertEqual(est["projected_total"], 520 + 16 * 100 + 6 * 10)

    def test_run_rate_uses_only_the_recent_window(self):
        # A step change: old weekdays at 100, the last two at 200.
        daily = {d(2): 100, d(3): 100, d(4): 100, d(5): 200, d(6): 200, d(7): 10, d(8): 10, d(9): 0}
        est = project(daily, d(30), window=4)  # complete days 5, 6, 7, 8
        self.assertEqual(est["weekday_mean"], 200)

    def test_borrows_the_other_rate_when_no_weekend_seen(self):
        daily = {d(2): 100, d(3): 100, d(4): 5}
        est = project(daily, d(8))  # remaining 4..8: 3 weekdays, 2 weekend days
        self.assertEqual(est["weekend_mean"], 100)
        self.assertEqual(est["projected_total"], 200 + 5 * 100)

    def test_needs_a_complete_day(self):
        with self.assertRaises(ValueError):
            project({d(1): 5}, d(30))


class FinishedMonth(unittest.TestCase):
    DAILY = {d(n): 10 for n in range(1, 30)} | {d(30): 1000}

    def test_the_last_day_of_a_past_month_is_complete(self):
        est = project(self.DAILY, d(30), today=dt.date(2026, 12, 1))
        self.assertEqual((est["used_complete_days"], est["projected_total"], est["last_complete_day"]),
                         (1290, 1290, "2026-11-30"))
        self.assertEqual((est["remaining_weekdays"], est["remaining_weekend_days"]), (0, 0))

    def test_today_is_still_partial(self):
        est = project(self.DAILY, d(30), today=d(30))
        self.assertEqual((est["used_complete_days"], est["last_complete_day"]), (290, "2026-11-29"))


class FakeQueryApi:
    """events/names and events with synthetic counts: {name: {day: count}}."""

    def __init__(self, counts, names=None, drop=(), fail_batch=None):
        self.counts, self.drop, self.fail_batch = counts, set(drop), fail_batch
        self.names = list(counts) if names is None else names
        self.calls = []

    def open(self, req, timeout=None):
        url = urlsplit(req.full_url)
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        self.calls.append((req.get_method(), url.path, query))
        if url.path == "/api/query/events/names":
            return BytesIO(json.dumps(self.names).encode())
        assert url.path == "/api/query/events", url.path
        if self.fail_batch == sum(path == url.path for _, path, _ in self.calls):
            raise HTTPError(req.full_url, 429, "Too Many Requests", {}, None)
        first, last = dt.date.fromisoformat(query["from_date"]), dt.date.fromisoformat(query["to_date"])
        days = [(first + dt.timedelta(n)).isoformat() for n in range((last - first).days + 1)]
        values = {name: {day: self.counts.get(name, {}).get(day, 0) for day in days}
                  for name in json.loads(query["event"]) if name not in self.drop}
        return BytesIO(json.dumps({"data": {"series": days, "values": values}}).encode())


class Fetch(unittest.TestCase):
    TODAY = dt.date(2026, 11, 3)

    def setUp(self):
        self.sleeps = []
        for patcher in (patch.object(mp_quota.time, "sleep", self.sleeps.append),
                        patch.object(mp_quota.mp_events, "auth_header", lambda: "Basic fake")):
            patcher.start()
            self.addCleanup(patcher.stop)

    def fetch(self, api, month=d(1), today=None):
        with patch.object(mp_quota, "build_opener", lambda *handlers: api):
            return mp_quota.fetch(month, today or self.TODAY)

    def test_names_then_daily_totals_in_batches_of_100_without_dollar_events(self):
        counts = {f"event_{i}": {"2026-11-02": i} for i in range(1, 151)}
        api = FakeQueryApi(counts, names=["$session_start", *counts])
        rows = self.fetch(api)
        (method, path, names), *batches = api.calls
        self.assertEqual((method, path), ("GET", "/api/query/events/names"))
        self.assertEqual((names["type"], names["limit"], names["project_id"]), ("general", "10000", "3373228"))
        self.assertEqual([len(json.loads(q["event"])) for _, _, q in batches], [100, 50])
        for method, _, q in batches:
            self.assertEqual((method, q["type"], q["unit"], q["from_date"], q["to_date"]),
                             ("GET", "general", "day", "2026-11-01", "2026-11-03"))
        self.assertNotIn("$session_start", {name for _, name, _ in rows})
        self.assertEqual(sum(n for _, _, n in rows), sum(range(1, 151)))
        self.assertEqual({day for day, _, _ in rows}, {d(1), d(2), d(3)})
        self.assertEqual(self.sleeps, [1.0, 1.0])  # at most 60 requests a minute

    def test_a_names_list_that_reaches_the_limit_is_an_error(self):
        api = FakeQueryApi({}, names=[f"e{i}" for i in range(10000)])
        with self.assertRaisesRegex(RuntimeError, "10000"):
            self.fetch(api)
        self.assertEqual(len(api.calls), 1)

    def test_one_failed_batch_fails_the_whole_run(self):
        counts = {f"event_{i}": {"2026-11-02": 1} for i in range(150)}
        with self.assertRaisesRegex(RuntimeError, "HTTP 429"):
            self.fetch(FakeQueryApi(counts, fail_batch=2))

    def test_a_missing_event_in_the_response_is_not_filled_with_zero(self):
        with self.assertRaisesRegex(RuntimeError, "did not return"):
            self.fetch(FakeQueryApi({"a": {}, "b": {}}, drop=["b"]))

    def test_a_month_older_than_the_names_window_is_refused_without_requests(self):
        api = FakeQueryApi({"a": {}})
        for today, month in ((dt.date(2026, 12, 28), d(1)), (dt.date(2026, 12, 2), d(1)),
                             (dt.date(2026, 10, 31), d(1))):
            with self.assertRaisesRegex(RuntimeError, "31 days|not started"):
                self.fetch(api, month=month, today=today)
        self.assertEqual(api.calls, [])
        self.fetch(api, today=dt.date(2026, 12, 1))  # 30 days back still works

    def test_today_is_the_project_date(self):
        now = dt.datetime(2026, 11, 30, 14, 0, tzinfo=dt.timezone.utc)  # already December in Sydney
        self.assertEqual(mp_quota.project_today(now), dt.date(2026, 12, 1))

    def test_focus_event_counts_deduplicated_raw_rows_per_project_day(self):
        sampled = row("draft", "u1", "2026-11-01 13:00", "a", sample_rate=0.1)  # 11-02 in Sydney
        export = FakeExport([sampled, sampled, row("draft", "u2", "2026-11-01 01:00", "b"),
                             row("other", "u2", "2026-11-01 01:00", "c")])
        with patch.object(mp_export, "export_rows", export):
            self.assertEqual(mp_quota.focus_counts("draft", d(1), d(3)), {d(1): (1, 1), d(2): (1, 10)})

    def test_output_states_the_day_boundary(self):
        api = FakeQueryApi({"a": {"2026-11-01": 5, "2026-11-02": 5}})
        out = StringIO()
        with patch.object(mp_quota, "build_opener", lambda *h: api), redirect_stdout(out), \
                patch.object(mp_quota, "project_today", lambda: self.TODAY), \
                patch.object(sys, "argv", ["mp_quota.py"]):
            mp_quota.main()
        self.assertIn("Australia/Sydney", out.getvalue())
        self.assertIn("estimate", out.getvalue())
        self.assertIn("Data Usage", out.getvalue())

    def test_a_past_month_report_has_no_partial_day(self):
        api = FakeQueryApi({"a": {f"2026-11-{n:02}": 10 for n in range(1, 30)} | {"2026-11-30": 1000}})
        out = StringIO()
        with patch.object(mp_quota, "build_opener", lambda *h: api), redirect_stdout(out), \
                patch.object(mp_quota, "project_today", lambda: dt.date(2026, 12, 1)), \
                patch.object(sys, "argv", ["mp_quota.py", "--month", "2026-11", "--json"]):
            mp_quota.main()
        report = json.loads(out.getvalue())
        self.assertEqual(report["estimate"]["projected_total"], 1290)
        self.assertIn("Data Usage", report["note"])


if __name__ == "__main__":
    unittest.main()
