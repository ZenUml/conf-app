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

import argparse
import json
import tempfile

import graph_compressed_swr_cases as graph  # noqa: E402
import mp_export  # noqa: E402
from export_fake import FakeExport, ms, row  # noqa: E402


def crash(n, content, stamp="2026-11-02 01:00", version="v1", **props):
    base = dict(client_domain="acme", custom_content_id=content, macro_uuid=f"m{content}", macro_type="graph",
                failure_reason=graph.REASON, app_version=version, analytics_init_ms=5, page_id="9")
    return row("viewer_load_failed", "u", stamp, f"f{n}", **{**base, **props})


def view(n, content, version="v1", source="fetch", stamp="2026-11-02 01:01"):
    return row("macro_viewed", "u", stamp, f"v{n}", client_domain="acme", custom_content_id=content,
               macro_uuid=f"m{content}", macro_type="graph", app_version=version, content_source=source,
               analytics_init_ms=5)


def load(n, uuid, label="compressed_field_viewer"):
    return row("load", "u", "2026-11-02 01:00", f"l{n}", client_domain="acme", macro_uuid=uuid, event_label=label)


class Cases(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = os.path.join(folder.name, "cases.json")

    def run_script(self, fn, rows, **args):
        out = StringIO()
        with patch.object(mp_export, "export_rows", FakeExport(rows)), redirect_stdout(out):
            fn(argparse.Namespace(**args))
        return out.getvalue()

    def test_find_then_check(self):
        first = crash(1, "100")
        rows = [first, first, view(1, "100"), load(1, "m100"), load(1, "m100"), load(2, "lonely"),
                load(3, "plain", label="something_else"), crash(2, "200"), view(2, "200", source="swr_cache"),
                crash(3, "300", failure_reason="other"), crash(4, "400", macro_type="sequence")]
        self.run_script(graph.find, rows, frm="2026-11-01", to="2026-11-05", compressed_from="2026-11-01",
                        out=self.path)
        with open(self.path) as f:
            cases = {(c["verdict"], c["custom_content_id"]): c for c in json.load(f)["cases"]}
        self.assertEqual(set(cases), {("confirmed", "100"), ("likely", "200"), ("at_risk", None)})
        hit = cases[("confirmed", "100")]
        self.assertEqual((hit["crashes"], hit["fetch_ok_views"], hit["in_load_recoveries"], hit["first_crash"]),
                         (1, 1, 1, "2026-11-02T01:00:00+00:00"))
        self.assertEqual(cases[("at_risk", None)]["compressed_events"], 1)

        later = [crash(5, "100", stamp="2026-11-10 01:00", version="v2"),
                 view(3, "200", version="v2", stamp="2026-11-10 01:00")]
        report = self.run_script(graph.check, later, cases=self.path, frm="2026-11-09", to="2026-11-11",
                                 fixed_version="v2", verdicts="confirmed,likely,at_risk")
        self.assertIn("'STILL_FAILING': 1", report)
        self.assertIn("'fixed_seen': 1", report)
        self.assertIn("'not_viewed_since_fix': 1", report)


if __name__ == "__main__":
    unittest.main()
