import unittest
from unittest import mock

import layout


class LowerBoundLayoutTest(unittest.TestCase):
    def test_observed_values_and_previous_bounds_keep_original_number_slots(self):
        now = [4, 3, None, None, 0]
        before = [2, 1, None, None, 0]
        statuses = {"now": [None, "lower_bound", "unknown", "not_observed", None],
                    "before": [None, "lower_bound", "not_observed", "unknown", None]}
        canvas = mock.Mock(wraps=layout.Canvas())
        layout.draw_sites(canvas, {"funnel": {"now": now, "before": before}, "funnel_status": statuses}, 0)
        labels = [call.args[:3] for call in canvas.text.call_args_list]
        first = layout.FUNNEL_FIRST + layout.FUNNEL_PITCH
        self.assertIn((550, first, "≥3 (≥75%)"), labels)
        self.assertIn((550, first + layout.FUNNEL_PITCH, "—"), labels)
        self.assertIn((550, first + 2 * layout.FUNNEL_PITCH, "Not seen"), labels)
        self.assertTrue(any(x < 550 and label == "≥1" for x, _, label in labels))
        self.assertTrue(any(x < 550 and label == "Not seen" for x, _, label in labels))
        self.assertTrue(any(x < 550 and label == "—" for x, _, label in labels))

    def test_max_width_bars_and_large_numbers_do_not_cross_the_divider(self):
        count = 1_000_000_000
        statuses = {"now": [None, "lower_bound", "lower_bound", "lower_bound", None],
                    "before": [None, "lower_bound", "lower_bound", "lower_bound", None]}
        canvas = mock.Mock(wraps=layout.Canvas())
        layout.draw_sites(canvas, {"funnel": {"now": [count, count, 1, count - 1, 0],
                                             "before": [count, count, count, 1, 0]},
                                  "funnel_status": statuses}, 0)
        values = [call.args for call in canvas.text.call_args_list if str(call.args[2]).startswith("≥")]
        self.assertEqual(len(values), 6)
        for x, _, label, size, bold in values:
            self.assertLessEqual(x + layout.tlen(label, size, bold), layout.DIV - 10 if x == 550 else 544)
        current = [value for value in values if value[0] == 550]
        self.assertEqual({value[2] for value in current}, {"≥1B (≥100%)", "≥1 (≥0%)", "≥999M (≥99%)"})
        self.assertTrue(all(value[3] >= 18 for value in current))
        self.assertIn("≥1B", {value[2] for value in values if value[0] != 550})
        self.assertTrue(all("%" not in value[2] for value in values if value[0] != 550))

    def test_percentage_is_floored_and_an_unverified_denominator_uses_the_dash(self):
        for installed, observed, expected in (
            (3, 2, "≥2 (≥66%)"), (None, 2, "≥2 (—)"), (0, 2, "≥2 (—)"),
            (1, 2, "≥2 (—)"),
        ):
            with self.subTest(installed=installed):
                canvas = mock.Mock(wraps=layout.Canvas())
                layout.draw_sites(canvas, {"funnel": {"now": [installed, observed]},
                                           "funnel_status": {"now": [None, "lower_bound"]}}, 0)
                self.assertIn((550, layout.FUNNEL_FIRST + layout.FUNNEL_PITCH, expected),
                              [call.args[:3] for call in canvas.text.call_args_list])


if __name__ == "__main__":
    unittest.main()
