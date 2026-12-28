"""Run directly: python3 .claude/skills/paywall/scripts/test_paywall_queries.py
(`python3 -m unittest <path>` fails under .claude/ with "Empty module name".)"""
import datetime as dt, json, os, sys, unittest
from unittest import mock
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import paywall_queries as pq
import mp_export
from export_fake import FakeExport, row

RANGE = ("2026-12-20", "2026-12-21")


def ev(event, user, domain="example-one", space="ENG", stamp="2026-12-20 01:00", insert_id=None, **props):
    return row(event, user, stamp, insert_id, client_domain=domain, confluence_space=space, **props)


class RawExportQueries(unittest.TestCase):
    def run_with(self, rows, fn, *args):
        self.export = FakeExport(rows)
        with mock.patch.object(mp_export, "export_rows", self.export), \
                mock.patch.object(pq, "date_range", lambda days: RANGE):
            return fn(*args)

    def test_daily_returns_totals_and_period_unique_users_from_one_export(self):
        repeat = ev("paywall_triggered", "u1", insert_id="a")
        out = self.run_with([repeat, repeat, ev("paywall_triggered", "u1", stamp="2026-12-21 01:00"),
                             ev("paywall_triggered", "u2", sample_rate=0.1),
                             ev("paywall_triggered", "u1", domain="example-two"),
                             ev("macro_create_succeeded", "u1")], pq.run_daily, 1)
        # Totals are event rows (never weighted); uniques count a user once across days.
        self.assertEqual(out["paywall_triggered"], {"example-one": 3, "example-two": 1})
        self.assertEqual(out["paywall_triggered__unique"], {"example-one": 2, "example-two": 1})
        self.assertEqual(out["macro_create_succeeded"], {"example-one": 1})
        self.assertNotIn("macro_create_succeeded__unique", out)
        self.assertEqual(out["macro_save_failed"], {})
        self.assertEqual(set(out), set(pq.DAILY_EVENTS) | {e + "__unique" for e in pq.DAILY_EVENTS_UNIQUE})
        self.assertEqual(len(self.export.calls), 1)
        self.assertEqual(json.loads(self.export.calls[0]["event"]), pq.DAILY_EVENTS)

    def test_no_bucket_is_truncated(self):
        out = self.run_with([ev("macro_save_succeeded", "u", domain=f"t{i}") for i in range(75)], pq.run_daily, 1)
        self.assertEqual(len(out["macro_save_succeeded"]), 75)

    def test_a_missing_property_keeps_the_old_bucket_names(self):
        # Segmentation named it "undefined", the JQL unique query "<null>".
        out = self.run_with([row("paywall_triggered", "u", "2026-12-20 01:00")], pq.run_daily, 1)
        self.assertEqual(out["paywall_triggered"], {"undefined": 1})
        self.assertEqual(out["paywall_triggered__unique"], {"<null>": 1})

    def test_per_space_filters_one_domain(self):
        rows = [ev("paywall_triggered", "u1"), ev("paywall_triggered", "u1"),
                ev("paywall_triggered", "u2", space="OPS"), ev("paywall_triggered", "u3", domain="example-two")]
        total = self.run_with(rows, pq.run_per_space, "example-one", 1, "total")
        self.assertEqual(total["paywall_triggered"], {"ENG": 2, "OPS": 1})
        self.assertEqual(set(total), set(pq.PER_SPACE_EVENTS))
        self.assertEqual(self.export.calls[0]["where"], 'properties["client_domain"] == "example-one"')
        unique = self.run_with(rows, pq.run_per_space, "example-one", 1, "unique")
        self.assertEqual(unique["paywall_triggered"], {"ENG": 1, "OPS": 1})

    def test_per_space_all_is_one_export(self):
        out = self.run_with([ev("paywall_triggered", "u1"), ev("paywall_triggered", "u2", domain="example-two"),
                             ev("paywall_triggered", "u3", domain="example-three")],
                            pq.run_per_space_all, ["example-one", "example-two", "example-none"], 1)
        self.assertEqual(out["paywall_triggered"],
                         {"example-one": {"ENG": 1}, "example-two": {"ENG": 1}, "example-none": {}})
        self.assertEqual(len(self.export.calls), 1)

    def test_ab_metrics_keys(self):
        out = self.run_with([ev("macro_viewed", "u1", sample_rate=0.1), ev("macro_viewed", "u1")],
                            pq.run_ab_metrics, 7)
        self.assertEqual(out["macro_viewed"], {"example-one": 2})
        self.assertEqual(out["macro_viewed__unique"], {"example-one": 1})
        self.assertEqual(set(out), {"macro_save_succeeded", "paywall_triggered", "macro_viewed",
                                    "macro_save_succeeded__unique", "macro_viewed__unique"})


class MissingCredentialTest(unittest.TestCase):
    def test_no_credential_exits_with_one_error_line_and_sends_nothing(self):
        def refuse():
            raise RuntimeError("DATA_MISSING [credentials] none configured")
        for argv in (["daily"], ["per-space", "example-tenant", "--measurement", "unique"]):
            with mock.patch.object(mp_export.mp_events, "auth_header", refuse), \
                    mock.patch.object(mp_export.urllib.request, "build_opener") as opener, \
                    self.assertRaises(SystemExit) as ctx:
                pq.main(argv)
            message = str(ctx.exception)
            self.assertTrue(message.startswith("error: DATA_MISSING"), message)
            self.assertNotIn("\n", message)
            opener.assert_not_called()


if __name__ == "__main__":
    unittest.main(verbosity=2)
