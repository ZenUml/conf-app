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

import detect_bypassers as detect  # noqa: E402
import mp_export  # noqa: E402
from export_fake import FakeExport, row  # noqa: E402

TODAY = dt.date(2026, 11, 20)
BLIND = dict(gate_fired=False, css_enabled="true", space_paid=False, macro_count_source="undefined")


def gate(user, stamp, domain="acme", space="ENG", uuid="m1", **props):
    return row("paywall_gate_evaluated", user, stamp, f"g-{user}-{stamp}", client_domain=domain,
               confluence_space=space, macro_uuid=uuid, **{**BLIND, **props})


def save(user, stamp, domain="acme", space="ENG", uuid="m1", event="macro_save_succeeded"):
    return row(event, user, stamp, f"s-{user}-{stamp}", client_domain=domain, confluence_space=space,
               macro_uuid=uuid, macro_type="graph")


def views(count, domain="acme", space="ENG"):
    return [row("macro_viewed", "v", "2026-11-02 01:00", f"{domain}-{space}-{n}", client_domain=domain,
                space_key=space, content_id=str(n)) for n in range(count)]


class Detect(unittest.TestCase):
    def run_detect(self, rows, days=30, domain=None):
        self.export = FakeExport(rows)
        with patch.object(mp_export, "export_rows", self.export):
            return detect.detect(days, domain, today=TODAY)

    def test_a_save_behind_a_blind_gate_on_an_over_limit_space(self):
        g, s = gate("u1", "2026-11-03 01:00"), save("u1", "2026-11-03 01:05")
        result = self.run_detect([g, g, s, s, *views(100), *views(100)])
        self.assertEqual(result["window"], ["2026-10-21", "2026-11-20"])
        (bypass,) = result["bypasses"]
        self.assertEqual((bypass["u"], bypass["dom"], bypass["space"], bypass["true_macros"], bypass["confirmed"],
                          bypass["save_mtype"]), ("u1", "acme", "ENG", 100, True, "graph"))

    def test_exclusions(self):
        rows = [
            gate("fired", "2026-11-03 01:00", gate_fired=True), save("fired", "2026-11-03 01:01"),
            gate("read_ok", "2026-11-03 01:00", macro_count_source="kv"), save("read_ok", "2026-11-03 01:01"),
            gate("paid", "2026-11-03 01:00", space_paid="true"), save("paid", "2026-11-03 01:01"),
            gate("internal", "2026-11-03 01:00", domain="x-whimet-y"), save("internal", "2026-11-03 01:01", domain="x-whimet-y"),
            gate("late", "2026-11-03 01:00"), save("late", "2026-11-03 01:11"),
            gate("grace", "2026-11-03 01:00"), save("grace", "2026-11-03 01:05"),
            row("paywall_continued_editing", "grace", "2026-11-03 01:02", "c1", client_domain="acme",
                confluence_space="ENG"),
            gate("other", "2026-11-03 01:00", domain="beta"), save("other", "2026-11-03 01:01", domain="beta"),
        ]
        self.assertEqual([b["u"] for b in self.run_detect(rows)["bypasses"]], ["other"])
        self.assertEqual(self.run_detect(rows, domain="acme")["bypasses"], [])

    def test_an_under_limit_space_stays_unconfirmed(self):
        rows = [gate("u1", "2026-11-03 01:00"), save("u1", "2026-11-03 01:05", event="macro_create_succeeded"),
                *views(99)]
        self.assertEqual([(b["true_macros"], b["confirmed"]) for b in self.run_detect(rows)["bypasses"]],
                         [(99, False)])

    def test_window_is_read_in_14_day_chunks_of_project_days_from_launch(self):
        # 2026-07-07 14:30 UTC is 2026-07-08 (launch day) in Australia/Sydney.
        result = self.run_detect([gate("u1", "2026-07-07 14:30"), save("u1", "2026-07-07 14:31")], days=None)
        self.assertEqual(result["window"][0], "2026-07-08")
        self.assertEqual(len(result["bypasses"]), 1)
        self.assertGreater(len(self.export.calls), 9)

    def test_no_candidates_reads_no_saves(self):
        self.run_detect([], days=10)
        self.assertEqual(len(self.export.calls), 1)


if __name__ == "__main__":
    unittest.main()
