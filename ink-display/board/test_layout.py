import io
import json
import unittest
from unittest import mock
from datetime import datetime
from pathlib import Path

from PIL import Image
import layout
from sources import aws

SAMPLE = json.loads((Path(__file__).parent / "fixtures/sample.json").read_text())
NOW = datetime(2026, 11, 6, 17, 30)


def image(data=SAMPLE, battery=80, stale=()):
    return Image.open(io.BytesIO(layout.render_page(data, battery, NOW, set(stale))))


class LayoutTest(unittest.TestCase):
    def test_full_fixture_is_8_bit_grayscale_page(self):
        page = image()
        self.assertEqual((page.mode, page.size), ("L", (1404, 1872)))
        self.assertEqual(list(layout.SECTIONS), ["tokens", "signals", "sites", "revenue", "aws", "gcp"])
        self.assertEqual([(t, h) for _, t, h in layout.SECTIONS.values()],
                         [(0, 210), (210, 353), (563, 330), (893, 436), (1329, 403), (1732, 140)])
        tops = [t for _, t, _ in layout.SECTIONS.values()]
        ends = [t + h for _, t, h in layout.SECTIONS.values()]
        self.assertEqual(tops[1:], ends[:-1])  # sections are contiguous
        self.assertEqual(ends[-1], 1872)  # GCP ends at the bottom of the page
        for y in (208, 561, 891, 1327, 1730, 1870):
            self.assertEqual(page.getpixel((1400, y)), 0)

    def test_tokens_keep_all_three_diagonals_and_real_history(self):
        page = image({"tokens": {"cells": [{}, {}, {}]}})
        for x in (226, 676, 1126):
            column = [page.getpixel((x + 3, y)) for y in range(36, 153)]
            self.assertGreaterEqual(column.count(0), 2)
        empty = image({"tokens": {"cells": [{}]}})
        observed = image({"tokens": {"cells": [{"chart": [50, 40, None], "max": 50}]}})
        self.assertNotEqual(empty.crop((226, 36, 456, 156)).tobytes(),
                            observed.crop((226, 36, 456, 156)).tobytes())

    def test_five_sites_and_ten_transactions_are_not_clipped(self):
        values = []
        with mock.patch.object(layout.Canvas, "text", lambda s, x, y, v, *a, **k: values.append((x, y, str(v)))):
            layout.render_page(SAMPLE, 80, NOW, set())
        text = [v for _, _, v in values]
        self.assertIn("60 DAYS / 5 LATEST SITES", text)
        self.assertEqual(sum(v == "$23.20" for v in text), 9)
        self.assertIn("-$5.00", text)
        self.assertIn("Active commercial", text)
        self.assertNotIn("CUSTOMERS", text)
        self.assertEqual(len([y for x, y, v in values if x == 776 and 563 < y < 893 and v.endswith("seats")]), 5)
        self.assertTrue(all(893 < y < 1329 for x, y, v in values if v in ("$23.20", "-$5.00")))
        sites = [y for x, y, v in values if 563 < y < 893]
        self.assertLess(max(sites), 893 - 8)  # funnel and site rows stay inside the shorter section

    def test_both_windows_show_values_for_each_verified_metric(self):
        data = {"sites": {"cohorts": {"now": {"installed": 6, "commercial": 2},
                                      "before": {"installed": 7, "commercial": 3}}}}
        values = []
        with mock.patch.object(layout.Canvas, "text", lambda s, x, y, v, *a, **k: values.append((x, y, str(v)))):
            layout.render_page(data, 80, NOW, set())
        self.assertIn((392, 670, "6"), values)
        self.assertIn((layout.DIV - 24, 670, "7"), values)
        self.assertIn((392, 733, "2"), values)
        self.assertIn((layout.DIV - 24, 733, "3"), values)

    def test_install_baseline_gap_is_labelled_not_drawn_as_zero(self):
        values = []
        data = json.loads(json.dumps(SAMPLE))
        data["sites"]["cohorts"] = {name: {"installed": None, "commercial": None} for name in ("now", "before")}
        data["sites"]["rows"] = data["sites"]["rows"][:1]
        data["sites"]["tracked_since"] = "06 DEC"
        with mock.patch.object(layout.Canvas, "text", lambda s, x, y, v, *a, **k: values.append((x, y, str(v)))):
            layout.render_page(data, 80, NOW, set())
        self.assertEqual({v for x, y, v in values if x == 392 and 630 < y < 790}, {"—"})
        self.assertIn("Install history does not cover both periods", {v for _, _, v in values})
        self.assertIn("SINCE 06 DEC / 1 LATEST SITES", {v for _, _, v in values})
        self.assertNotIn("60 DAYS / 1 LATEST SITES", {v for _, _, v in values})

    def test_gcp_keeps_a_compact_cost_summary_without_the_server_table(self):
        cloud = {"servers": [{"name": "sample-vm", "machine": "test.large", "rate": "0.4321"}],
                 "credit": "$9,156", "credit_total": "$9.16K", "today": "$1.00",
                 "daily": [{"day": str(d), "cost": d} for d in range(1, 15)]}
        page = image({"gcp": cloud, "aws": cloud})
        # left half only; the right half is the Mixpanel burn-down
        self.assertEqual(page.crop((layout.DIV + 2, 1732, 1404, 1870)).tobytes(),
                         image({"aws": cloud}).crop((layout.DIV + 2, 1732, 1404, 1870)).tobytes())
        self.assertNotEqual(page.crop((41, 1732, layout.DIV - 2, 1870)).tobytes(),
                            image({"aws": cloud}).crop((41, 1732, layout.DIV - 2, 1870)).tobytes())
        values = []
        with mock.patch.object(layout.Canvas, "text", lambda s, x, y, v, *a, **k: values.append((y, str(v)))):
            layout.render_page({"gcp": cloud, "aws": cloud}, 80, NOW, set())
        self.assertEqual([y for y, v in values if v == "SERVER"], [1329 + 164])
        self.assertEqual([y for y, v in values if v == "sample-vm"], [1329 + 210])
        self.assertTrue(all(not 1732 < y < 1872 for y, v in values if v in ("sample-vm", "SERVER", "USD/H")))
        # Missing daily data must not draw the chart baseline/axes.
        self.assertEqual(image({"gcp": {"credit": "$1"}}).getpixel((500, 1732 + 101)), 255)
        self.assertEqual(image({"gcp": cloud}).getpixel((500, 1732 + 101)), 0)
        missing = image({})
        zero = image({"aws": {"today": "$0.00"}})
        self.assertNotEqual(missing.crop((56, 1370, 240, 1430)).tobytes(),
                            zero.crop((56, 1370, 240, 1430)).tobytes())

    def test_aws_shows_every_runner_beyond_five_in_two_columns(self):
        def cloud(n, up=()):
            return {"servers": [{"name": f"runner-{i}", "machine": "m6i.8xlarge", "disk": "200 GB",
                                 "status": "running 3h" if i in up else "stopped", "up": i in up, "rate": "—"}
                                for i in range(n)]}
        top, height = layout.SECTIONS["aws"][1:]
        band = (41, top + 130, 1404, top + 362)
        six, seven = image({"aws": cloud(6)}), image({"aws": cloud(7)})
        self.assertNotEqual(six.crop(band).tobytes(), seven.crop(band).tobytes())  # the 7th row is drawn
        self.assertEqual(layout.MAX_SERVER_ROWS, 10)
        self.assertEqual(layout.MAX_SERVER_ROWS, aws.MAX_SERVERS)  # the footer count matches what is drawn
        nine, ten = image({"aws": cloud(9)}), image({"aws": cloud(10)})
        self.assertNotEqual(nine.crop(band).tobytes(), ten.crop(band).tobytes())  # so is the 10th
        # Running rows come first and keep a black bar; stopped rows stay white.
        page = image({"aws": cloud(7, up={0, 1})}).convert("L")
        rows = [y for y in range(top + 170, top + 362) if page.getpixel((60, y)) < 128]
        self.assertTrue(rows)
        self.assertEqual(page.getpixel((60, rows[-1] + 40)), 255)
        # Footer and bottom border stay clear.
        footer = (56, top + 362, 1404, top + height - 2)
        self.assertEqual(image({"aws": cloud(10, up=set(range(10)))}).crop(footer).tobytes(),
                         image({"aws": cloud(0)}).crop(footer).tobytes())

    def test_five_runners_keep_the_single_table(self):
        servers = [{"name": f"runner-{i}", "machine": "m6i.8xlarge", "disk": "200 GB", "status": "stopped",
                    "rate": "—"} for i in range(5)]
        page = image({"aws": {"servers": servers}}).convert("L")
        top = layout.SECTIONS["aws"][1]
        self.assertLess(min(page.getpixel((x, top + 164 - 8)) for x in range(520, 640)), 128)  # MACHINE header

    def test_revenue_summary_fits_large_values(self):
        spans = []
        original = layout.Canvas.text
        def spy(c, x, y, value, size=24, bold=False, *a, **k):
            if y == 953:
                spans.append((x, x + layout.tlen(str(value), size, bold)))
            return original(c, x, y, value, size, bold, *a, **k)
        with mock.patch.object(layout.Canvas, "text", spy):
            image({"revenue": {"d30": "-$12,345", "d90": "$123,456", "ytd": "$1,234,567"}})
        spans.sort()
        self.assertEqual(len(spans), 6)
        self.assertLessEqual(spans[-1][1], layout.R)
        self.assertTrue(all(a[1] < b[0] for a, b in zip(spans, spans[1:])))

    def test_stale_aws_does_not_change_other_sections(self):
        fresh, stale = image(), image(stale={"aws"})
        self.assertEqual(fresh.crop((0, 0, 1404, 1329)).tobytes(), stale.crop((0, 0, 1404, 1329)).tobytes())
        self.assertEqual(fresh.crop((0, 1732, 1404, 1872)).tobytes(), stale.crop((0, 1732, 1404, 1872)).tobytes())
        self.assertNotEqual(fresh.crop((0, 1329, 40, 1732)).tobytes(), stale.crop((0, 1329, 40, 1732)).tobytes())

    def test_missing_sections_and_no_battery_render(self):
        self.assertEqual(image({}, None).size, (1404, 1872))

    def test_sample_time_and_battery_still_update(self):
        ts = NOW.timestamp()
        self.assertEqual(layout.updated_label(ts - 60, NOW), ("17:29", False))
        self.assertEqual(layout.updated_label(ts - 31 * 60, NOW), ("STALE 16:59", True))
        self.assertEqual(layout.updated_label(None, NOW), ("", False))
        self.assertNotEqual(image(battery=10).crop((1290, 30, 1360, 60)).tobytes(),
                            image(battery=100).crop((1290, 30, 1360, 60)).tobytes())

    def test_battery_fill_spans_the_whole_inside_of_the_outline(self):
        # Outline: x 1293..1348, 3 px wide, so the inside is x 1296..1345. The fill keeps a 2 px gap on both sides.
        def fill_columns(level):
            img = image(battery=level).convert("L")
            return [x for x in range(1296, 1346) if img.getpixel((x, 45)) < 128]

        self.assertEqual(fill_columns(0), [])
        full = fill_columns(100)
        self.assertEqual((full[0], full[-1]), (1298, 1343))
        self.assertEqual(len(fill_columns(50)), 23)
        widths = [len(fill_columns(level)) for level in range(0, 101, 5)]
        self.assertEqual(widths, sorted(widths))
        # Charging from 90% to 100% must be visible: at least four columns more.
        self.assertGreaterEqual(len(fill_columns(100)) - len(fill_columns(90)), 4)


class CachedNewCustomersRegression(unittest.TestCase):
    def test_legacy_timeout_cache_keeps_install_counts_and_removes_activity_claims(self):
        # Shape and counts from the timed-out production cache, with a fictional site.
        data = {"sites": {
            "funnel": {"now": [4, None, None, None, 0], "before": [2, None, None, None, 0]},
            "window_labels": ["15 DEC–21 DEC", "08 DEC–14 DEC"],
            "partial": True, "mixpanel_error": "TimeoutError: The read operation timed out",
            "rows": [{"name": "sample-site", "product": "LITE", "steps": [True, True, True, False, False]}],
        }}
        values = []
        with mock.patch.object(layout.Canvas, "text", lambda s, x, y, v, *a, **k: values.append((x, y, str(v)))):
            layout.render_page(data, 80, NOW, set())
        left = [v for x, y, v in values if x < layout.DIV and 563 < y < 893]
        self.assertIn("Macro activity not tracked here", left)
        self.assertIn("4", left)
        self.assertIn("2", left)
        self.assertNotIn("0", left)
        self.assertFalse(any(v in ("2 Opened", "3 Created", "4 Active 3d+") for v in left))
        self.assertEqual(image(data).getpixel((1240, 621)), 255)


if __name__ == "__main__":
    unittest.main()
