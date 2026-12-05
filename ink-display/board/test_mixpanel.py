"""Mixpanel monthly event burn-down: the source (sources/mixpanel.py) and its bottom-row cell (layout.draw_mixpanel)."""
import io
import json
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from PIL import Image, ImageChops

import layout
from sources import mixpanel

UTC = timezone.utc
# Project 3373228, events without $mp_session_record, UTC days (measured 2026-12-04).
REAL = {date(2026, 11, 27): 35165, date(2026, 11, 28): 8960, date(2026, 11, 29): 27191, date(2026, 11, 30): 45367,
        date(2026, 12, 1): 54187, date(2026, 12, 2): 49335, date(2026, 12, 3): 191954, date(2026, 12, 4): 26821}
NOW = datetime(2026, 12, 4, 7, 0, tzinfo=UTC)  # 18:00 in Melbourne


def hourly(daily):
    """Daily counts as hourly buckets: each day's events in its 00:00 UTC hour."""
    return {datetime(d.year, d.month, d.day, tzinfo=UTC): n for d, n in daily.items()}


CUT = datetime(2026, 12, 4, 3, 30, tzinfo=UTC)


def flat(n=40000, days=range(1, 25), partial=20000):
    daily = {date(2026, 11, d): n for d in days}
    daily[date(2026, 11, days[-1] + 1)] = partial
    return daily


class BuildTest(unittest.TestCase):
    def test_real_december_rate_projection_and_crossings(self):
        data = mixpanel.build(hourly(REAL), NOW)
        self.assertEqual(data["month"], "2026-12")
        self.assertEqual(data["days_in_month"], 31)
        self.assertEqual(data["quota"], 1_000_000)
        self.assertEqual(data["used"], 322297)
        self.assertEqual([d["date"] for d in data["daily"]], ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"])
        self.assertTrue(data["daily"][-1]["partial"])
        self.assertFalse(data["daily"][0]["partial"])
        self.assertEqual([d["events"] for d in data["cumulative"]], [54187, 103522, 295476, 322297])
        # Rate: the last 7 complete UTC days (27 Nov .. 3 Dec), today's partial day excluded.
        self.assertEqual(data["rate"]["window"], ["2026-11-27", "2026-12-03"])
        self.assertAlmostEqual(data["rate"]["per_day"], 412159 / 7)
        expected_end = 322297 + 412159 / 7 * (27 + 17 / 24)
        self.assertEqual(data["projected_month_end"], round(expected_end))
        self.assertEqual(data["headroom"], 1_000_000 - round(expected_end))
        self.assertEqual(data["projection"][0], {"date": "2026-12-04", "events": 322297, "at": NOW.isoformat()})
        self.assertEqual(data["projection"][-1]["date"], "2026-12-31")
        self.assertEqual(data["projection"][-1]["events"], round(expected_end))
        self.assertEqual(data["crossings"], {
            "800000": {"date": "2026-12-12", "kind": "projected"},
            "900000": {"date": "2026-12-14", "kind": "projected"},
            "1000000": {"date": "2026-12-15", "kind": "projected"}})
        self.assertEqual(data["excluded_events"], ["$mp_session_record"])
        self.assertEqual(data["project_id"], 3373228)

    def test_passed_thresholds_keep_their_actual_date(self):
        data = mixpanel.build(hourly(flat()), datetime(2026, 11, 25, 12, tzinfo=UTC))
        self.assertEqual(data["used"], 980000)
        self.assertEqual(data["crossings"]["800000"], {"date": "2026-11-20", "kind": "actual"})
        self.assertEqual(data["crossings"]["900000"], {"date": "2026-11-23", "kind": "actual"})
        self.assertEqual(data["crossings"]["1000000"], {"date": "2026-11-26", "kind": "projected"})
        self.assertEqual(data["projected_month_end"], 1_200_000)
        self.assertEqual(data["headroom"], -200_000)

    def test_crossing_inside_the_partial_day_is_actual_today(self):
        data = mixpanel.build(hourly(flat(partial=60000)), datetime(2026, 11, 25, 12, tzinfo=UTC))
        self.assertEqual(data["crossings"]["1000000"], {"date": "2026-11-25", "kind": "actual"})

    def test_no_crossing_inside_the_month_is_none(self):
        data = mixpanel.build(hourly(flat(n=10000, partial=0)), datetime(2026, 11, 25, 0, tzinfo=UTC))
        self.assertEqual(data["projected_month_end"], 240000 + 10000 * 6)
        self.assertEqual(set(data["crossings"].values()), {None})

    def test_month_is_utc_so_melbourne_first_of_month_is_still_last_month(self):
        now = datetime.fromisoformat("2026-12-01T08:00:00+11:00")  # 30 Nov 21:00 UTC
        data = mixpanel.build(hourly(flat()), now)
        self.assertEqual(data["month"], "2026-11")
        self.assertEqual(data["days_in_month"], 30)
        self.assertEqual(data["projection"][-1]["date"], "2026-11-30")

    def test_day_one_rate_comes_from_the_previous_month(self):
        daily = {date(2026, 11, d): 40000 for d in range(24, 31)}
        daily[date(2026, 12, 1)] = 5000
        data = mixpanel.build(hourly(daily), datetime(2026, 12, 1, 6, tzinfo=UTC))
        self.assertEqual(data["used"], 5000)
        self.assertEqual(data["rate"]["per_day"], 40000)
        self.assertEqual(data["rate"]["window"], ["2026-11-24", "2026-11-30"])
        self.assertEqual(data["projected_month_end"], round(5000 + 40000 * (30 + 18 / 24)))

    def test_missing_days_count_as_zero_and_no_data_is_flat(self):
        data = mixpanel.build(hourly({}), NOW)
        self.assertEqual(data["used"], 0)
        self.assertEqual(data["rate"]["per_day"], 0)
        self.assertEqual(data["projected_month_end"], 0)
        self.assertEqual(data["headroom"], 1_000_000)
        self.assertEqual([d["events"] for d in data["daily"]], [0, 0, 0, 0])


class ChangePointTest(unittest.TestCase):
    """2026-12-04 03:30 UTC: FigmaMCP tool_called stopped and conf-app sampling rolled out; the old rate is history."""

    def cut_hours(self, now, per_hour=790, before=40000):
        counts = hourly({date(2026, 12, d): before for d in (1, 2, 3)})
        h = datetime(2026, 12, 4, tzinfo=UTC)
        while h < now:
            counts[h] = per_hour if h >= datetime(2026, 12, 4, 4, tzinfo=UTC) else 3000
            h += timedelta(hours=1)
        return counts

    def test_rate_is_events_since_the_change_point_over_complete_hours(self):
        now = datetime(2026, 12, 4, 9, 20, tzinfo=UTC)
        data = mixpanel.build(self.cut_hours(now), now, CUT)
        self.assertEqual(data["change_point"], "2026-12-04T03:30:00+00:00")
        self.assertEqual(data["rate_basis"], {"kind": "since_change_point", "from": "2026-12-04T04:00:00+00:00",
                                              "to": "2026-12-04T09:00:00+00:00", "hours": 5, "events": 3950})
        self.assertAlmostEqual(data["rate"]["per_day"], 790 * 24)
        used = 3 * 40000 + 4 * 3000 + 6 * 790
        self.assertEqual(data["used"], used)
        remaining = (datetime(2027, 1, 1, tzinfo=UTC) - now).total_seconds() / 86400
        self.assertEqual(data["projected_month_end"], round(used + 790 * 24 * remaining))

    def test_after_24_hours_the_rate_is_the_last_24_complete_hours(self):
        now = datetime(2026, 12, 6, 10, 15, tzinfo=UTC)
        counts = self.cut_hours(now)
        counts[datetime(2026, 12, 6, 9, tzinfo=UTC)] = 790 + 2400  # inside the window
        counts[datetime(2026, 12, 5, 9, tzinfo=UTC)] = 99999  # just before it
        data = mixpanel.build(counts, now, CUT)
        self.assertEqual(data["rate_basis"], {"kind": "last_24h", "from": "2026-12-05T10:00:00+00:00",
                                              "to": "2026-12-06T10:00:00+00:00", "hours": 24,
                                              "events": 24 * 790 + 2400})
        self.assertAlmostEqual(data["rate"]["per_day"], 24 * 790 + 2400)

    def test_no_change_point_or_none_complete_yet_falls_back_to_seven_days(self):
        for cut, now in ((None, NOW), (CUT, datetime(2026, 12, 4, 3, 50, tzinfo=UTC)),
                         (datetime(2026, 12, 9, tzinfo=UTC), NOW)):
            data = mixpanel.build(hourly(REAL), now, cut)
            self.assertEqual(data["rate_basis"]["kind"], "last_7_days")
            self.assertEqual(data["rate"]["window"], ["2026-11-27", "2026-12-03"])

    def test_fetch_reads_the_change_point_from_config(self):
        with tempfile.TemporaryDirectory() as tmp:
            config = Path(tmp) / "config.json"
            config.write_text(json.dumps({"token": "x", "mixpanel_change_point": "2026-12-04T05:00:00Z"}))
            now = datetime(2026, 12, 4, 9, 20, tzinfo=UTC)
            rows = [{"key": [int(h.timestamp() // 3600)], "value": v}
                    for h, v in self.cut_hours(now).items()]
            data = mixpanel.fetch(runner=lambda s: rows, now=now, out_path=Path(tmp) / "b.json", config_path=config)
            self.assertEqual(data["change_point"], "2026-12-04T05:00:00+00:00")
            self.assertEqual(data["rate_basis"]["from"], "2026-12-04T05:00:00+00:00")
            data = mixpanel.fetch(runner=lambda s: rows, now=now, out_path=Path(tmp) / "b.json",
                                  config_path=Path(tmp) / "absent.json")
            self.assertEqual(data["change_point"], mixpanel.CHANGE_POINT.isoformat())
            self.assertEqual(mixpanel.CHANGE_POINT, CUT)


class FetchTest(unittest.TestCase):
    def test_jql_starts_seven_days_before_the_month_and_drops_session_replay(self):
        script = mixpanel.jql(NOW)
        self.assertIn("from_date:'2026-11-24'", script)
        self.assertIn("to_date:'2026-12-04'", script)
        self.assertIn("$mp_session_record", script)
        self.assertIn("3600000", script)  # hourly buckets, for the rate since the change point

    def test_rows_are_utc_hour_indexes(self):
        index = int(datetime(2026, 12, 3, 5, tzinfo=UTC).timestamp() // 3600)
        self.assertEqual(mixpanel.parse(rows=[{"key": [index], "value": 790}]),
                         {datetime(2026, 12, 3, 5, tzinfo=UTC): 790})

    def test_fetch_writes_the_flat_file_for_the_finance_bot(self):
        rows = [{"key": [int(h.timestamp() // 3600)], "value": v} for h, v in hourly(REAL).items()]
        scripts = []
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "cache" / "mixpanel-burn.json"
            data = mixpanel.fetch(runner=lambda s: scripts.append(s) or rows, now=NOW, out_path=out,
                                  config_path=Path(tmp) / "absent.json")
            saved = json.loads(out.read_text())
            self.assertEqual(saved, data)
            self.assertEqual(sorted(p.name for p in out.parent.iterdir()), ["mixpanel-burn.json"])
        self.assertEqual(len(scripts), 1)
        for key in ("quota", "daily", "cumulative", "projection", "crossings", "updated_at", "projected_month_end",
                    "headroom", "used", "rate", "change_point", "rate_basis"):
            self.assertIn(key, data)
        self.assertEqual(data["updated_at"], NOW.isoformat())

    def test_failed_query_leaves_the_flat_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "mixpanel-burn.json"
            out.write_text('{"keep": 1}')

            def boom(_):
                raise RuntimeError("down")
            with self.assertRaises(RuntimeError):
                mixpanel.fetch(runner=boom, now=NOW, out_path=out, config_path=out.parent / "absent.json")
            self.assertEqual(out.read_text(), '{"keep": 1}')

    def test_registered_hourly(self):
        from sources import FETCHERS
        from store import INTERVALS
        self.assertIs(FETCHERS["mixpanel"].__module__, mixpanel.fetch.__module__)
        self.assertEqual(INTERVALS["mixpanel"], 3600)


def page(sections=None, stale=frozenset(), now=NOW):
    return Image.open(io.BytesIO(layout.render_page(sections or {}, 80, now.replace(tzinfo=None), set(stale))))


def texts(sections, stale=frozenset()):
    values = []
    with mock.patch.object(layout.Canvas, "text", lambda s, x, y, v, *a, **k: values.append((x, y, str(v)))):
        layout.render_page(sections, 80, NOW.replace(tzinfo=None), set(stale))
    return values


GCP = {"today": "$0.96", "yesterday": "$11", "month_label": "DEC", "month": "$26", "credit": "$1,535",
       "credit_total": "$2K", "credit_label": "CREDIT STALE",
       "daily": [{"day": str(d), "cost": d} for d in range(21, 35)]}


class LayoutTest(unittest.TestCase):
    def setUp(self):
        self.data = mixpanel.build(hourly(REAL), NOW)

    def test_bottom_row_split_gcp_left_mixpanel_right(self):
        empty = page()
        top = layout.SECTIONS["gcp"][1]
        only_mp = ImageChops.difference(empty, page({"mixpanel": self.data})).getbbox()
        self.assertGreaterEqual(only_mp[0], layout.DIV + 8)
        self.assertGreaterEqual(only_mp[1], top)
        self.assertLessEqual(only_mp[2], layout.WIDTH)
        self.assertLessEqual(only_mp[3], top + 138)
        only_gcp = ImageChops.difference(empty, page({"gcp": GCP})).getbbox()
        self.assertGreaterEqual(only_gcp[0], 41)
        self.assertGreaterEqual(only_gcp[1], top)
        self.assertLessEqual(only_gcp[2], layout.DIV - 8)
        self.assertLessEqual(only_gcp[3], top + 138)
        # the divider between the halves
        self.assertEqual(empty.getpixel((layout.DIV, top + 70)), 0)

    def test_sections_above_the_bottom_row_do_not_change(self):
        top = layout.SECTIONS["gcp"][1]
        a = page({"aws": GCP})
        b = page({"aws": GCP, "gcp": GCP, "mixpanel": self.data}, stale={"mixpanel"})
        self.assertEqual(a.crop((0, 0, 1404, top)).tobytes(), b.crop((0, 0, 1404, top)).tobytes())

    def test_numbers_beside_the_chart(self):
        values = [v for _, _, v in texts({"mixpanel": self.data})]
        self.assertIn("MIXPANEL EVENTS", values)
        self.assertIn("322K", values)
        self.assertIn("1.95M", values)
        self.assertTrue(any("over by 954K" in v for v in values), values)
        self.assertTrue(any("12 Dec" in v for v in values), values)
        self.assertTrue(any("14 Dec" in v for v in values), values)
        self.assertTrue(any("15 Dec" in v for v in values), values)

    def test_headroom_wording_under_quota(self):
        data = mixpanel.build(hourly(flat(n=10000, partial=0)), datetime(2026, 11, 25, tzinfo=UTC))
        top = layout.SECTIONS["gcp"][1]
        values = [v for x, y, v in texts({"mixpanel": data}) if x > layout.DIV and y > top]
        self.assertTrue(any(v.startswith("700K headroom") for v in values), values)
        self.assertIn("used of 1M", values)
        self.assertEqual(values.count("—"), 3, values)  # no crossing inside the month

    def test_scale_fits_the_projection_with_headroom(self):
        top = layout.SECTIONS["gcp"][1]
        img = page({"mixpanel": self.data})
        x0, x1, yt, yb = layout.mixpanel_chart_box(top)
        peak = layout.mixpanel_peak(self.data)
        self.assertAlmostEqual(peak, self.data["projected_month_end"] * 1.08)
        self.assertGreater(layout.mixpanel_y(self.data["projected_month_end"], peak, yt, yb), yt + 4)
        for level in (800_000, 900_000, 1_000_000):
            y = layout.mixpanel_y(level, peak, yt, yb)
            dark = [img.getpixel((x, y)) < 200 for x in range(x0, x1)]
            self.assertGreater(sum(dark), (x1 - x0) // 4, level)
        # nothing drawn above the chart top in the chart columns
        self.assertEqual(img.crop((x0 + 2, top + 2, x1, yt - 6)).getextrema(), (255, 255))
        under = mixpanel.build(hourly(flat(n=10000, partial=0)), datetime(2026, 11, 25, tzinfo=UTC))
        self.assertAlmostEqual(layout.mixpanel_peak(under), 1_000_000 * 1.08)

    def test_change_point_is_marked_with_a_tick_and_label(self):
        now = datetime(2026, 12, 4, 9, 20, tzinfo=UTC)
        data = mixpanel.build(ChangePointTest().cut_hours(now), now, CUT)
        top = layout.SECTIONS["gcp"][1]
        x0, x1, yt, yb = layout.mixpanel_chart_box(top)
        values = [(x, y, v) for x, y, v in texts({"mixpanel": data})]
        self.assertTrue(any(v == "cut 4 Dec" for _, _, v in values), values)
        img = page({"mixpanel": data})
        xc = round(x0 + (3 + 3.5 / 24) * (x1 - x0) / 31)
        self.assertTrue(any(img.getpixel((xc, y)) < 200 for y in range(yb + 3, yb + 10)))
        no_cut = mixpanel.build(hourly(REAL), NOW)
        self.assertFalse(any(v.startswith("cut ") for _, _, v in texts({"mixpanel": no_cut})))

    def test_number_area_says_it_is_an_estimate(self):
        values = [v for _, _, v in texts({"mixpanel": self.data})]
        self.assertIn("estimate (JQL, calibrated to billing)", values)

    def test_actual_line_is_solid_up_to_now(self):
        top = layout.SECTIONS["gcp"][1]
        img = page({"mixpanel": self.data})
        x0, x1, yt, yb = layout.mixpanel_chart_box(top)
        peak = layout.mixpanel_peak(self.data)
        # end of 3 Dec: day 3 of 31
        x = round(x0 + 3 * (x1 - x0) / 31)
        y = layout.mixpanel_y(295476, peak, yt, yb)
        self.assertTrue(any(img.getpixel((x, yy)) == 0 for yy in range(y - 2, y + 3)))

    def test_stale_marks_the_cell_heading(self):
        values = [v for _, _, v in texts({"mixpanel": self.data}, stale={"mixpanel"})]
        self.assertIn("MIXPANEL EVENTS STALE", values)

    def test_missing_or_retired_billing_cache_draws_no_data(self):
        old = {"checked_at": "2026-11-30T23:15:44+11:00", "events": {"used": 972856, "limit": 1000000}}
        for data in (None, old):
            values = [v for _, _, v in texts({"mixpanel": data} if data else {})]
            self.assertIn("no data yet", values)


if __name__ == "__main__":
    unittest.main()
