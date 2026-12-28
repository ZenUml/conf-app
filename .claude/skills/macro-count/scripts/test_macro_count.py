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

import macro_count  # noqa: E402
import mp_export  # noqa: E402
from export_fake import FakeExport, row  # noqa: E402

TODAY = dt.date(2026, 11, 20)


def view(uuid, space="ENG", domain="acme", event="macro_viewed", stamp="2026-11-02 01:00", n="1"):
    return row(event, "u", stamp, f"{uuid}-{space}-{domain}-{event}-{n}", client_domain=domain,
               confluence_space=space, macro_uuid=uuid)


class Mixpanel(unittest.TestCase):
    def fetch(self, rows, days=30):
        self.export = FakeExport(rows)
        with patch.object(mp_export, "export_rows", self.export):
            return macro_count.fetch_mixpanel("acme", days, today=TODAY)

    def test_distinct_macros_per_space_across_both_event_names_and_chunks(self):
        rows = [view("a"), view("a"), view("a", n="2"), view("a", event="view_macro"),
                view("a", stamp="2026-10-25 01:00"), view("b"), view("a", space="OPS"),
                view("c", domain="other"), view("unknown_macro_uuid"), view(""),
                view("d", space="unknown_space"), view("e", space="no_space_context"), view("f", space="")]
        result = self.fetch(rows)
        self.assertEqual(result, {"spaces": {"ENG": 2, "OPS": 1}, "error": None,
                                  "window": "2026-10-21..2026-11-20"})
        self.assertEqual(len(self.export.calls), 3)
        self.assertEqual(self.export.calls[0]["where"], 'properties["client_domain"] == "acme"')

    def test_the_window_starts_no_earlier_than_tracking(self):
        self.assertEqual(self.fetch([], days=999)["window"], "2026-04-18..2026-11-20")

    def test_a_failed_read_is_an_error_not_an_empty_count(self):
        with patch.object(mp_export, "export_rows", side_effect=RuntimeError("DATA_MISSING [credentials] x")):
            result = macro_count.fetch_mixpanel("acme", 30, today=TODAY)
        self.assertIn("DATA_MISSING", result["error"])
        self.assertEqual(result["spaces"], {})


if __name__ == "__main__":
    unittest.main()
