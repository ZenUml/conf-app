"""The owner-action panel at the real board renderer entry point."""
import unittest

from test_signals import ALL, NOW, TOP, texts


class CustomerInterventionTest(unittest.TestCase):
    def test_action_shows_company_fact_and_owner_next_step(self):
        waiting = dict(ALL["waiting"], count=1, rows=[{
            "customer": "Example Co",
            "what": "The customer confirmed a purchase",
            "ask": "Choose the commercial term",
            "kind": "decision",
            "days": 0,
        }])
        result = [v for _, _, v in texts({**ALL, "waiting": waiting})]
        self.assertIn("需要你介入的客户", result)
        self.assertIn("Example Co", result)
        self.assertIn("The customer confirmed a purchase", result)
        self.assertIn("今天  Choose the commercial term", result)
        self.assertNotIn("0d", result)

    def test_verified_empty_gives_diagramly_the_left_cell(self):
        waiting = {"schema_version": 2, "count": 0, "generated_at": NOW.isoformat(), "errors": 0}
        result = texts({**ALL, "waiting": waiting})
        self.assertNotIn("需要你介入的客户", [v for _, _, v in result])
        x, y, _ = next(label for label in result if label[-1] == "DIAGRAMLY")
        self.assertLess(x, 704)
        self.assertLess(y, TOP + 100)

    def test_incomplete_and_stale_are_distinct(self):
        empty = {"schema_version": 2, "count": 0, "generated_at": NOW.isoformat(), "errors": 0}
        unavailable = [v for _, _, v in texts({**ALL, "waiting": dict(empty, unavailable=True)})]
        stale = [v for _, _, v in texts({**ALL, "waiting": dict(empty, generated_at="2026-12-02T12:00:00+11:00")})]
        partial = [v for _, _, v in texts({**ALL, "waiting": dict(empty, errors=2)})]
        self.assertIn("读取失败", unavailable)
        self.assertIn("资料已过期", stale)
        self.assertIn("部分资料未核实", partial)
