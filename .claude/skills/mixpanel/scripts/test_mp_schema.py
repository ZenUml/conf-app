import datetime as dt
import os
import sys
import unittest
from contextlib import redirect_stdout
from io import StringIO
from unittest.mock import patch

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "..", "mixpanel", "scripts"))

import mp_export  # noqa: E402
import mp_schema  # noqa: E402
from export_fake import FakeExport, row  # noqa: E402

TODAY = dt.date(2026, 11, 20)


def event(n, stamp="2026-11-02 01:00", **props):
    return row("e", "u", stamp, str(n), **props)


class Verify(unittest.TestCase):
    def verify(self, rows, days=30):
        self.export = FakeExport(rows)
        with patch.object(mp_export, "export_rows", self.export):
            return mp_schema.verify_live("e", "p", days, today=TODAY)

    def test_split_and_distinct_values(self):
        rows = [event(1, p="b"), event(1, p="b"), event(2, p="b", stamp="2026-10-22 01:00"), event(3, p="a"),
                event(4, p=True), event(5, p=2.0), event(6), event(7, p=None),
                row("other", "u", "2026-11-02 01:00", "8", p="z")]
        self.assertEqual(self.verify(rows), ("2026-10-21", "2026-11-20", {
            "defined_events": 5, "undefined_events": 2, "distinct_defined": 4,
            "samples": [["2", 1], ["a", 1], ["b", 2], ["true", 1]]}))
        self.assertEqual({call["event"] for call in self.export.calls}, {'["e"]'})

    def test_only_eight_samples(self):
        row_ = self.verify([event(n, p=f"v{n:02}") for n in range(12)])[2]
        self.assertEqual((row_["distinct_defined"], len(row_["samples"])), (12, 8))

    def test_the_command_reports_a_never_populated_property(self):
        out = StringIO()
        with patch.object(mp_export, "export_rows", FakeExport([event(1)])), \
                patch.object(mp_export, "project_today", lambda now=None: TODAY), redirect_stdout(out), \
                patch.object(sys, "argv", ["mp_schema.py", "verify", "e", "p"]), self.assertRaises(SystemExit) as done:
            mp_schema.main()
        self.assertEqual(done.exception.code, 1)
        self.assertIn("UNUSABLE", out.getvalue())


if __name__ == "__main__":
    unittest.main()
