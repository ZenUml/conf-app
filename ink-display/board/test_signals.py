"""The SIGNALS row that replaced GCP: customers waiting (left), FigmaMCP and Diagramly (right, stacked)."""
import io
import unittest
from datetime import datetime
from unittest import mock

from PIL import Image

import layout

NOW = datetime(2026, 12, 4, 10, 0)
TOP, HEIGHT = 1066, 403

WAITING = {"count": 3, "oldest_days": 12, "scanned_at": "2026-12-04T09:00+11:00",
           "rows": [{"customer": "acme-widgets", "phrase": "approve a first note", "days": 12, "overdue": True},
                    {"customer": "globex", "phrase": "reply to the reseller", "days": 5, "overdue": True},
                    {"customer": "initech", "phrase": "file an issue", "days": 1, "overdue": False}]}
FIGMA = {"active_7d": 21, "goal": 30, "goal_date": "12-20", "checked_at": "2026-12-04T09:58+11:00",
         "daily": [{"day": f"11-{d:02d}", "active": d % 7 + 3} for d in range(21, 31)]
         + [{"day": f"12-{d:02d}", "active": d + 8} for d in range(1, 5)]}
DIAGRAMLY = {"failed_24h": 3, "finished_24h": 41, "window": "last 24 h", "checked_at": "2026-12-04T09:58+11:00",
             "daily": [{"day": f"11-{d:02d}", "failed": d % 4} for d in range(28, 31)]
             + [{"day": f"12-{d:02d}", "failed": d} for d in range(1, 5)]}
ALL = {"waiting": WAITING, "figmamcp": FIGMA, "diagramly": DIAGRAMLY}


def render(sections=ALL, stale=()):
    return Image.open(io.BytesIO(layout.render_page(sections, 80, NOW, set(stale))))


def texts(sections=ALL, stale=()):
    seen = []
    with mock.patch.object(layout.Canvas, "text", lambda s, x, y, v, *a, **k: seen.append((x, y, str(v)))):
        layout.render_page(sections, 80, NOW, set(stale))
    return seen


class GeometryTest(unittest.TestCase):
    def test_signals_row_takes_the_old_gcp_slot(self):
        self.assertEqual(list(layout.SECTIONS), ["tokens", "sites", "revenue", "signals", "aws"])
        self.assertNotIn("gcp", layout.SECTIONS)
        _, top, height = layout.SECTIONS["signals"]
        self.assertEqual((top, height), (TOP, HEIGHT))

    def test_cells_tile_the_row_without_overlap(self):
        cells = layout.SIGNAL_CELLS
        self.assertEqual(list(cells), ["waiting", "figmamcp", "diagramly"])
        left = cells["waiting"]
        self.assertEqual((left[0], left[1], left[0] + left[2], left[3]), (layout.L, TOP, layout.DIV, HEIGHT))
        fx, fy, fw, fh = cells["figmamcp"]
        dx, dy, dw, dh = cells["diagramly"]
        self.assertEqual((fx, fx + fw, dx, dx + dw), (layout.DIV, layout.R, layout.DIV, layout.R))
        self.assertEqual((fy, fy + fh, dy + dh), (TOP, dy, TOP + HEIGHT))
        self.assertTrue(195 <= fh <= 205)

    def test_dividers_and_row_rules(self):
        page = render()
        self.assertEqual(page.getpixel((layout.DIV, TOP + 200)), 0)  # vertical split
        _, dy, _, _ = layout.SIGNAL_CELLS["diagramly"]
        self.assertEqual(page.getpixel((layout.COL2 + 20, dy)), 0)  # rule between the two right cells
        self.assertEqual(page.getpixel((layout.L + 20, dy)), 255)  # ... only on the right half
        for y in (1064, 1467):
            self.assertEqual(page.getpixel((1400, y)), 0)

    def test_every_text_stays_inside_its_cell(self):
        for x, y, value in texts():
            if TOP < y < TOP + HEIGHT and x > 40:
                self.assertTrue(layout.L - 2 <= x <= layout.R, (x, y, value))

    def test_other_sections_are_unchanged_by_signals_data(self):
        empty, full = render({}), render()
        self.assertEqual(empty.crop((0, 0, 1404, TOP)).tobytes(), full.crop((0, 0, 1404, TOP)).tobytes())
        self.assertEqual(empty.crop((0, 1469, 1404, 1872)).tobytes(), full.crop((0, 1469, 1404, 1872)).tobytes())


class FormattingTest(unittest.TestCase):
    def test_numbers(self):
        self.assertEqual(layout.goal_text(21, 30), "21 / 30")
        self.assertEqual(layout.ratio_text(3, 41), "3 / 41")
        self.assertIsNone(layout.ratio_text(0, 0))
        self.assertEqual(layout.waiting_summary(6, 42), "6 items · oldest 42d")
        self.assertEqual(layout.waiting_summary(1, 3), "1 item · oldest 3d")
        self.assertEqual(layout.waiting_summary(0, None), "nothing waiting")

    def test_need_phrase_drops_the_owner_prefix(self):
        self.assertEqual(layout.need_phrase("owner answer: approve a first note"), "approve a first note")
        self.assertEqual(layout.need_phrase("owner action: finish verification"), "finish verification")
        self.assertEqual(layout.need_phrase("reply"), "reply")


class CellContentTest(unittest.TestCase):
    def test_waiting_cell_shows_count_summary_and_rows_longest_first(self):
        values = [v for _, _, v in texts()]
        self.assertIn("CUSTOMERS WAITING", values)
        self.assertIn("3", values)
        self.assertIn("3 items · oldest 12d", values)
        rows = [(y, v) for x, y, v in texts() if v.startswith(("acme", "globex", "initech"))]
        self.assertEqual([v.split(" ")[0] for _, v in sorted(rows)], ["acme-widgets", "globex", "initech"])
        self.assertIn("12d", values)

    def test_at_most_five_rows(self):
        many = dict(WAITING, count=8, rows=[dict(WAITING["rows"][0], customer=f"site-{i}") for i in range(8)])
        values = [v for _, _, v in texts({"waiting": many})]
        self.assertEqual(sum(v.startswith("site-") for v in values), 5)
        self.assertIn("+3 more", values)

    def test_overdue_rows_get_a_solid_triangle(self):
        page = render()
        x, y = layout.waiting_marker_at(0)
        self.assertEqual(page.getpixel((x, y)), 0)
        x, y = layout.waiting_marker_at(2)
        self.assertEqual(page.getpixel((x, y)), 255)

    def test_figmamcp_goal_number_and_line(self):
        values = [v for _, _, v in texts()]
        self.assertIn("FIGMAMCP", values)
        self.assertIn("21 / 30", values)
        self.assertIn("goal by 12-20", values)
        plain = render({"figmamcp": dict(FIGMA, daily=[])})
        self.assertNotEqual(plain.crop((1000, TOP, 1348, TOP + 200)).tobytes(),
                            render().crop((1000, TOP, 1348, TOP + 200)).tobytes())

    def test_diagramly_ratio_and_empty_state(self):
        values = [v for _, _, v in texts()]
        self.assertIn("DIAGRAMLY", values)
        self.assertIn("3 / 41", values)
        none = [v for _, _, v in texts({"diagramly": dict(DIAGRAMLY, failed_24h=0, finished_24h=0)})]
        self.assertIn("no finished requests", none)

    def test_sample_marker_only_on_sample_cells(self):
        values = [v for _, _, v in texts({**ALL, "diagramly": dict(DIAGRAMLY, sample=True)})]
        self.assertEqual(values.count("SAMPLE"), 1)
        self.assertNotIn("SAMPLE", [v for _, _, v in texts()])

    def test_missing_cell_says_unavailable_and_stale_is_per_cell(self):
        values = [v for _, _, v in texts({"waiting": WAITING})]
        self.assertIn("FIGMAMCP UNAVAILABLE", values)
        stale = [v for _, _, v in texts(stale={"figmamcp"})]
        self.assertIn("FIGMAMCP STALE", stale)
        self.assertIn("DIAGRAMLY", stale)


if __name__ == "__main__":
    unittest.main()
