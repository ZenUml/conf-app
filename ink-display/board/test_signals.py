"""The SIGNALS row: customers waiting (left), FigmaMCP and Diagramly daily charts (right, stacked)."""
import io
import unittest
from datetime import datetime
from unittest import mock
from pathlib import Path

from PIL import Image

import layout

NOW = datetime(2026, 12, 4, 10, 0)
TOP, HEIGHT = 210, 353

WAITING = {"count": 3, "oldest_days": 12, "generated_at": "2026-12-04T09:00:00+11:00", "errors": 0,
           "by_source": {"jira": 1, "email": 1, "queue": 1},
           "rows": [{"customer": "acme-widgets", "ask": "approve a first note", "days": 12, "marked": True},
                    {"customer": "globex", "ask": "reply to the reseller", "days": 5, "marked": True},
                    {"customer": "initech", "ask": "file an issue", "days": 1, "marked": False}]}
FIGMA = {"active_7d": 21, "goal": 30, "goal_date": "12-20", "checked_at": "2026-12-04T09:58+11:00",
         "daily": [{"day": f"11-{d:02d}", "active": d % 7 + 3} for d in range(21, 31)]
         + [{"day": f"12-{d:02d}", "active": d + 8} for d in range(1, 5)]}
DIAGRAMLY = {"checked_at": "2026-12-04T09:58+11:00", "includes_internal": True,
             "daily": [{"day": f"11-{d:02d}", "users": d % 5 + 2} for d in range(20, 31)]
             + [{"day": f"12-{d:02d}", "users": d + 3} for d in range(1, 4)]
             + [{"day": "12-04", "users": 2, "partial": True}]}
ALL = {"waiting": WAITING, "figmamcp": FIGMA, "diagramly": DIAGRAMLY}


def render(sections=ALL, stale=()):
    return Image.open(io.BytesIO(layout.render_page(sections, 80, NOW, set(stale))))


def texts(sections=ALL, stale=()):
    seen = []
    with mock.patch.object(layout.Canvas, "text", lambda s, x, y, v, *a, **k: seen.append((x, y, str(v)))):
        layout.render_page(sections, 80, NOW, set(stale))
    return seen


class GeometryTest(unittest.TestCase):
    def test_signals_row_takes_the_space_freed_by_gcp_and_new_customers(self):
        self.assertEqual(list(layout.SECTIONS), ["tokens", "signals", "sites", "revenue", "aws", "gcp"])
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
        self.assertTrue(170 <= fh <= 180)

    def test_dividers_and_row_rules(self):
        page = render()
        self.assertEqual(page.getpixel((layout.DIV, TOP + 176)), 0)  # vertical split
        _, dy, _, _ = layout.SIGNAL_CELLS["diagramly"]
        self.assertEqual(page.getpixel((layout.COL2 + 20, dy)), 0)  # rule between the two right cells
        self.assertEqual(page.getpixel((layout.L + 20, dy)), 255)  # ... only on the right half
        for y in (208, 561):
            self.assertEqual(page.getpixel((1400, y)), 0)

    def test_every_text_stays_inside_its_cell(self):
        for x, y, value in texts():
            if TOP < y < TOP + HEIGHT and x > 40:
                self.assertTrue(layout.L - 2 <= x <= layout.R, (x, y, value))

    def test_other_sections_are_unchanged_by_signals_data(self):
        empty, full = render({}), render()
        self.assertEqual(empty.crop((0, 0, 1404, TOP)).tobytes(), full.crop((0, 0, 1404, TOP)).tobytes())
        self.assertEqual(empty.crop((0, TOP + HEIGHT, 1404, 1872)).tobytes(),
                         full.crop((0, TOP + HEIGHT, 1404, 1872)).tobytes())


class FormattingTest(unittest.TestCase):
    def test_numbers(self):
        self.assertFalse(hasattr(layout, "goal_text"))
        self.assertEqual(layout.oldest_text(42), "oldest 42d")
        self.assertEqual(layout.oldest_text(None), "nothing waiting")

    def test_source_summary_names_tickets_email_and_decisions(self):
        self.assertEqual(layout.source_summary({"jira": 2, "email": 1, "queue": 1}), "tickets 2 · email 1 · decisions 1")
        self.assertEqual(layout.source_summary({"queue": 3, "jira": 0}), "decisions 3")
        self.assertEqual(layout.source_summary({"email": 1, "slack": 2}), "email 1 · other 2")
        self.assertEqual(layout.source_summary({}), "")


class FontFallbackTest(unittest.TestCase):
    def test_latin_uses_inter(self):
        self.assertEqual(layout.font_for("acme", 24, True), layout.font(24, True))

    @unittest.skipUnless(layout.CJK_FONT.exists(), "no system CJK font")
    def test_chinese_text_uses_the_cjk_font_for_drawing_and_measuring(self):
        face = layout.font_for("审批回复", 20, False)
        self.assertEqual(Path(face.path), layout.CJK_FONT)
        self.assertEqual(layout.tlen("审批回复", 20), face.getlength("审批回复"))
        # Inter would draw four identical .notdef boxes; the CJK font draws four different glyphs.
        glyphs = [face.getmask(ch).getbbox() for ch in "审批回复"]
        self.assertGreater(len(set(glyphs)), 1)


class CellContentTest(unittest.TestCase):
    def test_waiting_cell_shows_count_oldest_and_two_line_rows_oldest_first(self):
        seen = texts()
        values = [v for _, _, v in seen]
        self.assertIn("CUSTOMERS WAITING", values)
        self.assertIn("3", values)
        self.assertIn("oldest 12d", values)
        names = sorted((y, v) for x, y, v in seen if v in ("acme-widgets", "globex", "initech"))
        self.assertEqual([v for _, v in names], ["acme-widgets", "globex", "initech"])
        asks = {v: y for x, y, v in seen if v in ("approve a first note", "reply to the reseller", "file an issue")}
        self.assertEqual(len(asks), 3)
        name_y = dict((v, y) for y, v in names)
        self.assertGreater(asks["approve a first note"], name_y["acme-widgets"])  # ask is on the second line
        self.assertLess(asks["approve a first note"], name_y["globex"])
        days = [(y, v) for x, y, v in seen if x == layout.DIV - 24 and v.endswith("d") and TOP < y < TOP + HEIGHT]
        self.assertEqual([v for _, v in sorted(days)], ["12d", "5d", "1d"])
        self.assertEqual([y for y, _ in sorted(days)], [y for y, _ in names])  # days on the name line

    def test_long_asks_are_cut_to_the_cell_not_to_a_shared_line(self):
        long = dict(WAITING, rows=[dict(WAITING["rows"][0], ask="approve " + "a very long ask " * 10)])
        asks = [(x, v) for x, y, v in texts({"waiting": long}) if v.startswith("approve")]
        self.assertEqual(len(asks), 1)
        x, v = asks[0]
        self.assertTrue(v.endswith("…"))
        self.assertGreater(layout.tlen(v, layout.ASK_SIZE), 500)

    def test_rows_that_fit_then_more(self):
        many = dict(WAITING, count=8, rows=[dict(WAITING["rows"][0], customer=f"site-{i}") for i in range(8)])
        values = [v for _, _, v in texts({"waiting": many})]
        self.assertEqual(sum(v.startswith("site-") for v in values), layout.WAIT_ROWS)
        self.assertEqual(layout.WAIT_ROWS, 3)
        more = [(x, y) for x, y, v in texts({"waiting": many}) if v == "+5 more"]
        self.assertEqual(more, [(layout.DIV - 24, TOP + layout.WAIT_COUNT_Y)])  # on the count line, clear of the rows
        for x, y, v in texts({"waiting": many}):
            if x < layout.DIV and TOP < y < TOP + HEIGHT + 20:
                self.assertLess(y, TOP + HEIGHT - 4, v)

    def test_waiting_rows_have_room(self):
        many = dict(WAITING, count=8, rows=[dict(WAITING["rows"][0], customer=f"site-{i}", ask=f"ask-{i}")
                                            for i in range(8)])
        seen = texts({"waiting": many})
        names = sorted(y for x, y, v in seen if v.startswith("site-"))
        asks = sorted(y for x, y, v in seen if v.startswith("ask-"))
        self.assertGreaterEqual(min(b - a for a, b in zip(names, names[1:])), 60)
        self.assertGreaterEqual(min(n - a for a, n in zip(asks, names[1:])), 34)  # gap from an ask to the next name
        self.assertLessEqual(asks[-1], TOP + HEIGHT - 28)  # clear of the section rule

    def test_marked_rows_get_a_solid_triangle(self):
        page = render()
        x, y = layout.waiting_marker_at(0)
        self.assertEqual(page.getpixel((x, y)), 0)
        x, y = layout.waiting_marker_at(2)
        self.assertEqual(page.getpixel((x, y)), 255)

    def test_inbox_stale_and_errors_in_the_header(self):
        old = dict(WAITING, generated_at="2026-12-02T09:00:00+11:00")  # NOW is Fri 4 Dec 10:00
        values = [v for _, _, v in texts({"waiting": old})]
        self.assertIn("CUSTOMERS WAITING STALE", values)
        fresh = [v for _, _, v in texts()]
        self.assertNotIn("!", fresh)
        errs = [v for _, _, v in texts({"waiting": dict(WAITING, errors=2)})]
        self.assertIn("!", errs)

    def test_waiting_source_line_sits_under_the_big_number(self):
        seen = texts()
        line = [(x, y) for x, y, v in seen if v == "tickets 1 · email 1 · decisions 1"]
        count = [y for x, y, v in seen if v == "3" and x < layout.DIV]
        self.assertEqual(len(line), 1)
        self.assertEqual(line[0][0], layout.L)
        self.assertGreater(line[0][1], count[0])
        first_row = min(y for x, y, v in seen if v in ("acme-widgets", "globex", "initech"))
        self.assertLess(line[0][1], first_row - 24)

    def test_figmamcp_is_a_daily_line_with_the_latest_value_only(self):
        seen = texts()
        values = [v for _, _, v in seen]
        self.assertIn("FIGMAMCP", values)
        self.assertNotIn("21 / 30", values)
        self.assertFalse(any(v.startswith("goal") for v in values))
        latest = [(x, y) for x, y, v in seen if v == "12" and x > layout.R - 70 and y < TOP + 176]
        self.assertEqual(len(latest), 1)  # 12-04 value labelled at the end of the line
        self.assertGreater(latest[0][0], layout.R - 70)
        plain = render({"figmamcp": dict(FIGMA, daily=[])})
        self.assertNotEqual(plain.crop((layout.COL2, TOP + 40, 1348, TOP + 150)).tobytes(),
                            render().crop((layout.COL2, TOP + 40, 1348, TOP + 150)).tobytes())

    def test_diagramly_is_daily_bars_with_today_hollow_and_labelled(self):
        page = render()
        seen = texts()
        values = [v for _, _, v in seen]
        self.assertIn("DIAGRAMLY", values)
        self.assertIn("signed-in users who generated a diagram / day", values)
        self.assertIn("incl. internal", values)
        self.assertIn("today", values)
        _, dy, _, dh = layout.SIGNAL_CELLS["diagramly"]
        latest = [(x, y) for x, y, v in seen if v == "2" and x > layout.R - 70 and dy < y < dy + dh]
        self.assertEqual(len(latest), 1)
        x0, x1, yt, yb = layout.signal_chart_box(dy)
        width = (x1 - x0) / 15
        centres = [round(x0 + (i + 0.5) * width) for i in range(15)]
        self.assertEqual([page.getpixel((x, yb - 2)) for x in centres[:14]], [0] * 14)
        self.assertEqual(page.getpixel((centres[14], yb - 6)), 255)  # partial day: outline only
        self.assertIn("no data yet", [v for _, _, v in texts({"diagramly": dict(DIAGRAMLY, daily=[])})])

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
