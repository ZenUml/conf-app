"""Shared Raw Export reader. No network, no credentials.

    python3 -m unittest discover -s .claude/skills/mixpanel/scripts
"""
import datetime as dt
import json
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mp_export  # noqa: E402
from export_fake import FakeExport, ms, row  # noqa: E402

NOW = dt.datetime(2026, 12, 28, 1, 0, tzinfo=dt.timezone.utc)
D = dt.date.fromisoformat


def read(rows, first, last, **kwargs):
    fake = FakeExport(rows)
    with mock.patch.object(mp_export, "export_rows", fake):
        out = mp_export.fetch_days(D(first), D(last), list, now=NOW, **kwargs)
    return out, fake.calls


class ProjectDays(unittest.TestCase):
    def test_dates_are_project_calendar_days_not_utc_days(self):
        # Australia/Sydney is UTC+11 in December: 2026-12-10 runs 12-09 13:00Z to 12-10 13:00Z.
        rows = [row("e", "before", "2026-12-09 12:59"), row("e", "first", "2026-12-09 13:00"),
                row("e", "last", "2026-12-10 12:59"), row("e", "after", "2026-12-10 13:00")]
        out, calls = read(rows, "2026-12-10", "2026-12-10")
        self.assertEqual([r["properties"]["distinct_id"] for r in out], ["first", "last"])
        self.assertEqual((calls[0]["from_date"], calls[0]["to_date"]), ("2026-12-09", "2026-12-10"))

    def test_standard_time_boundary_is_ten_hours(self):
        rows = [row("e", "before", "2026-06-09 13:59"), row("e", "first", "2026-06-09 14:00")]
        out, _ = read(rows, "2026-06-10", "2026-06-10")
        self.assertEqual([r["properties"]["distinct_id"] for r in out], ["first"])

    def test_export_to_date_never_passes_utc_today(self):
        _, calls = read([], "2026-12-28", "2026-12-29")
        self.assertEqual(calls[0]["to_date"], "2026-12-28")

    def test_events_and_where_are_sent(self):
        _, calls = read([], "2026-12-10", "2026-12-10", events=["a", "b"], where='properties["x"] == "y"')
        self.assertEqual(json.loads(calls[0]["event"]), ["a", "b"])
        self.assertEqual(calls[0]["where"], 'properties["x"] == "y"')

    def test_range_is_split_inclusively(self):
        chunks = mp_export.split_days(D("2026-11-01"), D("2026-11-30"))
        self.assertEqual([(a.day, b.day) for a, b in chunks], [(1, 14), (15, 28), (29, 30)])


class Dedupe(unittest.TestCase):
    def test_a_repeated_insert_id_counts_once(self):
        a = row("e", "u1", "2026-12-10 01:00", "id-1")
        rows = [a, dict(a), row("e", "u1", "2026-12-10 02:00", "id-1"), row("f", "u1", "2026-12-10 01:00", "id-1"),
                row("e", "u2", "2026-12-10 01:00", "id-1"), row("e", "u3", "2026-12-10 03:00"),
                row("e", "u3", "2026-12-10 03:00")]
        out, _ = read(rows, "2026-12-10", "2026-12-10")
        # Mixpanel's key is event, distinct_id, time and $insert_id; rows without one are all kept.
        self.assertEqual(len(out), 6)


class Failures(unittest.TestCase):
    PARAMS = {"from_date": "2026-12-01", "to_date": "2026-12-02"}

    def test_waits_out_the_hourly_limit(self):
        # Raw Export allows 60 requests an hour; a first run met it (429) and
        # the limit stayed for longer than a few minutes.
        slept = []

        def export(params):
            if sum(slept) < 45 * 60:
                raise mp_export.urllib.error.HTTPError("u", 429, "Too Many Requests", {}, None)
            yield row("e", "u", "2026-12-01")

        with mock.patch.object(mp_export, "export_rows", export), \
                mock.patch.object(mp_export.time, "sleep", slept.append):
            self.assertEqual(len(mp_export.fetch(self.PARAMS, list)), 1)

    def test_a_broken_stream_restarts_without_counting_rows_twice_or_dropping_them(self):
        calls = []

        def export(params):
            calls.append(1)
            yield row("e", "u", "2026-12-01", "id-1")
            if len(calls) == 1:
                raise EOFError

        with mock.patch.object(mp_export, "export_rows", export), mock.patch.object(mp_export.time, "sleep"):
            self.assertEqual(len(mp_export.fetch(self.PARAMS, list)), 1)

    def test_refused_credential_is_not_retried(self):
        def export(params):
            raise mp_export.urllib.error.HTTPError("u", 401, "Unauthorized", {}, None)
            yield

        with mock.patch.object(mp_export, "export_rows", export), \
                mock.patch.object(mp_export.time, "sleep") as sleep, self.assertRaises(mp_export.ToolError):
            mp_export.fetch(self.PARAMS, list)
        sleep.assert_not_called()


if __name__ == "__main__":
    unittest.main()
