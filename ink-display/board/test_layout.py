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
        self.assertEqual(list(layout.SECTIONS), ["tokens", "sites", "revenue", "gcp", "aws"])
        for y in (208, 628, 1064, 1467, 1870):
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

    def test_seven_sites_and_ten_transactions_are_not_clipped(self):
        values = []
        with mock.patch.object(layout.Canvas, "text", lambda s, x, y, v, *a, **k: values.append((x, y, str(v)))):
            layout.render_page(SAMPLE, 80, NOW, set())
        text = [v for _, _, v in values]
        self.assertIn("60 DAYS / 7 LATEST SITES", text)
        self.assertEqual(sum(v == "$23.20" for v in text), 9)
        self.assertIn("-$5.00", text)
        self.assertIn("5 Commercial", text)
        self.assertNotIn("CUSTOMERS", text)
        self.assertEqual(len([y for x, y, v in values if x == 776 and 210 < y < 630 and v.endswith("seats")]), 7)
        self.assertTrue(all(630 < y < 1066 for x, y, v in values if v in ("$23.20", "-$5.00")))

    def test_previous_week_uses_gray_only_for_nonzero_steps(self):
        page = image({"sites": {"funnel": {"now": [2, 1, 1, 1, 0], "before": [3, 2, 2, 0, 0]}}})
        self.assertEqual([page.getpixel((235, 318 + i * 64)) for i in range(5)], [119, 119, 119, 255, 255])
        self.assertEqual(page.getpixel((235, 310 + 3 * 64)), 0)

    def test_step_squares_follow_individual_steps(self):
        data = json.loads(json.dumps(SAMPLE))
        data["sites"]["rows"][0]["steps"] = [True, False, False, True, False]
        page = image(data)
        self.assertEqual([page.getpixel((1196 + j * 32 + 12, 268)) < 128 for j in range(5)],
                         [True, False, False, True, False])

    def test_clouds_share_the_same_table_and_unknown_cost_has_no_fake_bars(self):
        cloud = {"servers": [{"name": "sample-vm", "machine": "test.large", "rate": "0.4321"}],
                 "credit": "$9,156", "credit_total": "$9.16K"}
        page = image({"gcp": cloud, "aws": cloud})
        self.assertEqual(page.crop((41, 1066, 1404, 1467)).tobytes(),
                         page.crop((41, 1469, 1404, 1870)).tobytes())
        # Missing daily data must not draw the chart baseline/axes.
        self.assertEqual(page.getpixel((910, 1469 + 93)), 255)
        missing = image({})
        zero = image({"aws": {"today": "$0.00"}})
        self.assertNotEqual(missing.crop((56, 1510, 240, 1570)).tobytes(),
                            zero.crop((56, 1510, 240, 1570)).tobytes())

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
            if y == 690:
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
        self.assertEqual(fresh.crop((0, 0, 1404, 1469)).tobytes(), stale.crop((0, 0, 1404, 1469)).tobytes())
        self.assertNotEqual(fresh.crop((0, 1469, 40, 1872)).tobytes(), stale.crop((0, 1469, 40, 1872)).tobytes())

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


if __name__ == "__main__":
    unittest.main()
