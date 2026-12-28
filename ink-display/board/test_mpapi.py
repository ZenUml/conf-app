"""sources/mpapi.py: the board's one door to Mixpanel's Query API and raw Export API (JQL is switched off).

Every call fails fast, a 403 or 429 puts all Mixpanel sections on the store's shared cooldown, and a per-process
budget caps the queries the board can spend in any hour. All responses here are fixtures.
"""
import datetime as dt
import io
import json
import os
import socket
import time
import unittest
import urllib.error
import urllib.parse
from pathlib import Path
from unittest import mock

from sources import mpapi

UTC = dt.timezone.utc
WORKTREE_MP_QUERY = str(Path(__file__).resolve().parents[2] / ".claude/skills/mixpanel/scripts/mp_query.py")


def http_error(code: int, body: str) -> urllib.error.HTTPError:
    return urllib.error.HTTPError("https://mixpanel.com/api/query/x", code, "fixture", {}, io.BytesIO(body.encode()))


def api_error(code: int, error_code: str) -> urllib.error.HTTPError:
    return http_error(code, json.dumps({"status": "error", "error": "fixture", "error_code": error_code}))


class Response(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class Base(unittest.TestCase):
    def setUp(self):
        patches = [mock.patch.object(mpapi, "MP_QUERY", WORKTREE_MP_QUERY),
                   mock.patch.dict(os.environ, {"MIXPANEL_SA_USER": "fixture-user", "MIXPANEL_SA_SECRET": "fixture"}),
                   mock.patch("time.sleep"),
                   mock.patch.object(mpapi, "_calls", [])]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        mpapi._names_cache.clear()
        self.addCleanup(mpapi._names_cache.clear)
        self.sleep = time.sleep  # the mock

    def answer(self, *bodies):
        """urlopen that returns each body (bytes, str or an exception) in turn; records the requests."""
        self.requests = []
        queue = list(bodies)

        def urlopen(request, timeout=None):
            self.requests.append(request)
            self.assertIsNotNone(timeout)
            body = queue.pop(0)
            if isinstance(body, BaseException):
                raise body
            return Response(body if isinstance(body, bytes) else body.encode())
        patch = mock.patch("urllib.request.urlopen", side_effect=urlopen)
        patch.start()
        self.addCleanup(patch.stop)


class RequestTest(Base):
    def test_a_rate_limit_fails_at_once_without_sleeping(self):
        self.answer(api_error(429, "query_api.request.resource_exhausted"))
        with self.assertRaises(mpapi.MixpanelUnavailable) as caught:
            mpapi.request(mpapi.QUERY_URL + "/events/names", {"type": "general"})
        self.assertEqual(len(self.requests), 1)
        self.sleep.assert_not_called()
        self.assertEqual(caught.exception.cooldown_group, "mixpanel")
        self.assertIn("429", str(caught.exception))
        self.assertIn("query_api.request.resource_exhausted", str(caught.exception))

    def test_an_access_refusal_on_the_export_host_is_mixpanel_unavailable_too(self):
        self.answer(http_error(403, "<html>Forbidden</html>"))
        with self.assertRaises(mpapi.MixpanelUnavailable) as caught:
            mpapi.export("2026-12-01", "2026-12-01", ["px_usage"])
        self.assertIn("403", str(caught.exception))
        self.assertEqual(caught.exception.status, 403)

    def test_a_refusal_keeps_retry_after_and_the_named_limit_but_no_response_text(self):
        headers = {"Retry-After": "42", "X-RateLimit-Remaining": "0", "Set-Cookie": "cookie-value"}
        body = io.BytesIO(b'{"error": "Query rate limit: 60 queries per hour. private-text"}')
        self.answer(urllib.error.HTTPError(mpapi.EXPORT_URL, 429, "fixture", headers, body))
        with self.assertRaises(mpapi.MixpanelUnavailable) as caught:
            mpapi.export("2026-12-01", "2026-12-01", ["px_usage"])
        self.assertEqual(caught.exception.detail, {
            "status": 429, "api": "export", "retry_after": 42, "limit": "hour",
            "rate_headers": {"x-ratelimit-remaining": 0},
            "header_names": ["retry-after", "set-cookie", "x-ratelimit-remaining"]})
        for secret in ("cookie-value", "private-text"):
            self.assertNotIn(secret, json.dumps(caught.exception.detail))

    def test_a_refusal_that_says_nothing_records_unknowns(self):
        self.answer(http_error(429, "<html>slow down</html>"))
        with self.assertRaises(mpapi.MixpanelUnavailable) as caught:
            mpapi.request(mpapi.QUERY_URL + "/events/names", {})
        self.assertEqual(caught.exception.detail, {"status": 429, "api": "query", "retry_after": None, "limit": None,
                                                   "rate_headers": {}, "header_names": []})

    def test_other_http_errors_keep_their_type(self):
        self.answer(api_error(500, "fixture"))
        with self.assertRaises(urllib.error.HTTPError) as caught:
            mpapi.request(mpapi.QUERY_URL + "/events/names", {})
        self.assertNotIsInstance(caught.exception, mpapi.MixpanelUnavailable)

    def test_requests_carry_the_service_account_and_project(self):
        self.answer("[]")
        mpapi.request(mpapi.QUERY_URL + "/events/names", {"type": "general"})
        request = self.requests[0]
        self.assertTrue(request.get_header("Authorization").startswith("Basic "))
        self.assertIn("project_id=3373228", request.full_url)

    def test_dns_failures_leave_budget_for_the_first_request_after_recovery(self):
        dns = urllib.error.URLError(socket.gaierror(8, "nodename nor servname provided, or not known"))
        self.answer(*[dns] * mpapi.BUDGET_PER_HOUR, "[]")
        for _ in range(mpapi.BUDGET_PER_HOUR):
            with self.assertRaises(urllib.error.URLError):
                mpapi.event_names()
        self.assertEqual(mpapi.event_names(), [])

    def test_read_timeouts_still_spend_budget(self):
        self.answer(urllib.error.URLError(TimeoutError("read timed out")))
        with mock.patch.object(mpapi, "BUDGET_PER_HOUR", 1):
            with self.assertRaises(urllib.error.URLError):
                mpapi.event_names()
            with self.assertRaises(mpapi.MixpanelUnavailable):
                mpapi.event_names()

    def test_the_hourly_budget_stops_calls_before_they_reach_mixpanel(self):
        now = [1_000_000.0]
        self.answer(*["[]"] * mpapi.BUDGET_PER_HOUR)
        with mock.patch.object(mpapi, "_now", lambda: now[0]):
            for _ in range(mpapi.BUDGET_PER_HOUR):
                mpapi.request(mpapi.QUERY_URL + "/events/names", {})
            with self.assertRaises(mpapi.MixpanelUnavailable) as caught:
                mpapi.request(mpapi.QUERY_URL + "/events/names", {})
            self.assertIn("budget", str(caught.exception))
            self.assertEqual(caught.exception.status, "budget")
            self.assertEqual(len(self.requests), mpapi.BUDGET_PER_HOUR)
            now[0] += 3601  # the oldest calls leave the window
            self.answer("[]")
            mpapi.request(mpapi.QUERY_URL + "/events/names", {})
        self.assertLessEqual(mpapi.BUDGET_PER_HOUR, 30)


class ExportTest(Base):
    def test_export_reads_one_event_per_line_and_sends_the_filter(self):
        lines = [{"event": "px_usage", "properties": {"time": 1796456933, "distinct_id": "a"}},
                 {"event": "px_usage", "properties": {"time": 1796456999, "distinct_id": "b"}}]
        self.answer("\n".join(json.dumps(x) for x in lines) + "\n")
        out = mpapi.export("2026-12-04", "2026-12-05", ["px_usage"], 'properties["product"]=="figmamcp"')
        self.assertEqual(out, lines)
        url = self.requests[0].full_url
        self.assertTrue(url.startswith(mpapi.EXPORT_URL))
        self.assertIn("from_date=2026-12-04", url)
        self.assertIn("to_date=2026-12-05", url)
        self.assertIn("where=", url)

    def test_an_empty_export_is_no_events(self):
        self.answer("")
        self.assertEqual(mpapi.export("2026-12-04", "2026-12-04", ["px_usage"]), [])


class ExportDatesTest(unittest.TestCase):
    """Export from_date/to_date are UTC days, and to_date may not pass Mixpanel's today (the UTC date):
    `400 to_date cannot be later than today` (seen 2026-12-06 with a +1 day pad)."""
    SYDNEY = mpapi.ZoneInfo("Australia/Sydney")

    def test_cases(self):
        cases = [
            # local window, now (Sydney), expected (from_date, to_date)
            ((dt.date(2026, 11, 23), dt.date(2026, 12, 7)), dt.datetime(2026, 12, 7, 8, 0), ("2026-11-22", "2026-12-06")),
            ((dt.date(2026, 11, 22), dt.date(2026, 12, 6)), dt.datetime(2026, 12, 6, 20, 0), ("2026-11-21", "2026-12-06")),
            ((dt.date(2026, 6, 17), dt.date(2026, 7, 1)), dt.datetime(2026, 7, 1, 9, 30), ("2026-06-16", "2026-06-30")),
            ((dt.date(2026, 12, 7), dt.date(2026, 12, 7)), dt.datetime(2026, 12, 7, 0, 5), ("2026-12-06", "2026-12-06")),
        ]
        for (first, last), now, expected in cases:
            with self.subTest(now=now):
                self.assertEqual(mpapi.export_dates(first, last, now.replace(tzinfo=self.SYDNEY)), expected)

    def test_the_last_local_hours_stay_inside_the_utc_range(self):
        for now in (dt.datetime(2026, 12, 7, 8, 0), dt.datetime(2026, 12, 7, 23, 59), dt.datetime(2026, 7, 1, 9, 30)):
            now = now.replace(tzinfo=self.SYDNEY)
            first = now.date() - dt.timedelta(days=6)
            start = dt.datetime.combine(first, dt.time(), self.SYDNEY)
            from_date, to_date = mpapi.export_dates(first, now.date(), now)
            for moment in (start, now):
                with self.subTest(now=now, moment=moment):
                    day = moment.astimezone(UTC).date().isoformat()
                    self.assertTrue(from_date <= day <= to_date, (from_date, day, to_date))


class HourlyTotalsTest(Base):
    def test_names_are_fetched_once_a_day_and_a_full_page_is_refused(self):
        self.answer(json.dumps(["a", "b"]))
        self.assertEqual(mpapi.event_names(), ["a", "b"])
        self.assertEqual(mpapi.event_names(), ["a", "b"])
        self.assertEqual(len(self.requests), 1)
        mpapi._names_cache.clear()
        self.answer(json.dumps([f"e{i}" for i in range(mpapi.NAMES_LIMIT)]))
        with self.assertRaises(RuntimeError):
            mpapi.event_names()

    def test_local_hour_keys_become_utc_hour_rows_summed_over_events_and_chunks(self):
        # Project-timezone keys (AEDT, UTC+11): 2026-12-04 11:00 local is 00:00 UTC.
        def chunk(values):
            return json.dumps({"data": {"series": [], "values": values}})
        self.answer(json.dumps(["a", "b", "$mp_session_record", "c"]),
                    chunk({"a": {"2026-12-04 11:00:00": 5, "2026-12-04 12:00:00": 1},
                           "b": {"2026-12-04 11:00:00": 2, "2026-11-23 10:00:00": 99}}),
                    chunk({"c": {"2026-12-04 11:00:00": 3}}))
        now = dt.datetime(2026, 12, 4, 2, 30, tzinfo=UTC)
        with mock.patch.object(mpapi, "CHUNK", 2):
            rows = mpapi.hourly_rows(dt.date(2026, 11, 24), now, exclude=("$mp_session_record",))
        index = int(dt.datetime(2026, 12, 4, 0, tzinfo=UTC).timestamp() // 3600)
        self.assertEqual(sorted((r["key"][0], r["value"]) for r in rows), [(index, 10), (index + 1, 1)])
        sent = [json.loads(urllib.parse.parse_qs(r.data.decode())["event"][0]) for r in self.requests[1:]]
        self.assertEqual(sent, [["a", "b"], ["c"]])  # session replay never asked for
        self.assertTrue(all(r.get_method() == "POST" for r in self.requests[1:]))

    def test_a_failed_chunk_fails_the_whole_fetch(self):
        self.answer(json.dumps(["a", "b", "c"]), json.dumps({"data": {"values": {"a": {}, "b": {}}}}),
                    api_error(500, "fixture"))
        with mock.patch.object(mpapi, "CHUNK", 2), self.assertRaises(urllib.error.HTTPError):
            mpapi.hourly_rows(dt.date(2026, 11, 24), dt.datetime(2026, 12, 4, 2, tzinfo=UTC))


if __name__ == "__main__":
    unittest.main()
