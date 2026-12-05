import datetime as dt
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from sampling_boundary import WEIGHT_JS, boundary_note, weight  # noqa: E402


class SamplingBoundaryTest(unittest.TestCase):
    def test_weight(self):
        self.assertEqual(weight({}), 1.0)
        self.assertEqual(weight({"sample_rate": 0.1}), 10.0)
        self.assertEqual(weight({"sample_rate": 0.01}), 100.0)
        self.assertEqual(weight({"sample_rate": "bad"}), 1.0)
        self.assertEqual(weight({"sample_rate": 0}), 1.0)
        self.assertIn("1/r", WEIGHT_JS)

    def test_note_only_when_window_and_event_overlap(self):
        self.assertIsNone(boundary_note(["macro_viewed"], "2026-11-01", "2026-11-30"))
        self.assertIsNone(boundary_note(["macro_viewed"], "2027-01-01", "2027-01-31"))
        self.assertIsNone(boundary_note(["macro_save_succeeded"], "2026-12-01", "2026-12-31"))
        note = boundary_note(["macro_viewed", "macro_save_succeeded"], dt.date(2026, 11, 20), "2026-12-05")
        self.assertIn("macro_viewed", note)
        self.assertIn("not comparable", note)
        note = boundary_note(["png_export_state_changed"], "2026-12-10", "2026-12-12")
        self.assertIn("sum(1/sample_rate)", note)
        self.assertNotIn("cohort", note)


if __name__ == "__main__":
    unittest.main()
