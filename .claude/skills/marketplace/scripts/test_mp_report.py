#!/usr/bin/env python3
"""Unit checks for mp_report.py's --app resolution. No network, no credentials.

Run from the repo root:
    python3 .claude/skills/marketplace/scripts/test_mp_report.py
or:
    python3 -m unittest discover -s .claude/skills/marketplace/scripts
(`python3 -m unittest <path>` fails with "Empty module name" on a path under `.claude/`.)

Regression (2026-09-02): `--app gptdock-confluence` and `--app my-api` (the Diagramly and
AsyncAPI addon keys, which do not start with `com.`) fell through addon_filter/keep_addon to
the ALL-apps result while the header still printed app=<value> — `revenue --app
gptdock-confluence` reported the vendor-wide total as Diagramly's.
"""
import argparse, contextlib, io, os, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mp_report  # noqa: E402

FULL, LITE = "com.zenuml.confluence-addon", "com.zenuml.confluence-addon-lite"
DIA, ASYNC = "gptdock-confluence", "my-api"


def rec(key):
    return {"addonKey": key}


class AppAliases(unittest.TestCase):
    def test_diagramly_alias_maps_to_its_addon_key(self):
        self.assertEqual(mp_report.addon_filter("diagramly"), DIA)
        self.assertTrue(mp_report.keep_addon(rec(DIA), "diagramly"))
        self.assertFalse(mp_report.keep_addon(rec(FULL), "diagramly"))

    def test_asyncapi_alias_maps_to_its_addon_key(self):
        self.assertEqual(mp_report.addon_filter("asyncapi"), ASYNC)
        self.assertTrue(mp_report.keep_addon(rec(ASYNC), "asyncapi"))
        self.assertFalse(mp_report.keep_addon(rec(FULL), "asyncapi"))

    def test_full_and_lite_aliases_unchanged(self):
        self.assertEqual(mp_report.addon_filter("full"), FULL)
        self.assertEqual(mp_report.addon_filter("lite"), LITE)
        self.assertTrue(mp_report.keep_addon(rec(LITE), "lite"))
        self.assertFalse(mp_report.keep_addon(rec(FULL), "lite"))

    def test_sync_covers_every_alias_target(self):
        self.assertEqual(set(mp_report.APP_KEYS_ALL), set(mp_report.APPS.values()))


class ExplicitAddonKeys(unittest.TestCase):
    """The regression: a non-`com.` addon key must scope to that key, never to ALL apps."""

    def test_diagramly_key_filters_server_side(self):
        self.assertEqual(mp_report.addon_filter(DIA), DIA)

    def test_diagramly_key_filters_client_side(self):
        self.assertTrue(mp_report.keep_addon(rec(DIA), DIA))
        self.assertFalse(mp_report.keep_addon(rec(FULL), DIA))

    def test_asyncapi_key_filters_both_ways(self):
        self.assertEqual(mp_report.addon_filter(ASYNC), ASYNC)
        self.assertTrue(mp_report.keep_addon(rec(ASYNC), ASYNC))
        self.assertFalse(mp_report.keep_addon(rec(LITE), ASYNC))

    def test_com_key_still_passes_through(self):
        self.assertEqual(mp_report.addon_filter(FULL), FULL)
        self.assertTrue(mp_report.keep_addon(rec(FULL), FULL))
        self.assertFalse(mp_report.keep_addon(rec(LITE), FULL))


class VendorWideModes(unittest.TestCase):
    def test_both_is_full_plus_lite_only(self):
        self.assertIsNone(mp_report.addon_filter("both"))
        self.assertTrue(mp_report.keep_addon(rec(FULL), "both"))
        self.assertTrue(mp_report.keep_addon(rec(LITE), "both"))
        self.assertFalse(mp_report.keep_addon(rec(DIA), "both"))
        self.assertFalse(mp_report.keep_addon(rec(ASYNC), "both"))

    def test_all_keeps_everything(self):
        self.assertIsNone(mp_report.addon_filter("all"))
        for k in (FULL, LITE, DIA, ASYNC, "com.other.vendor-app"):
            self.assertTrue(mp_report.keep_addon(rec(k), "all"))


class UnknownApp(unittest.TestCase):
    def setUp(self):
        # An unknown --app must die in argparse. If it ever falls through again, fail here
        # instead of loading credentials and hitting the live Marketplace API.
        self._creds, self._export = mp_report.load_creds, mp_report.export
        mp_report.load_creds = lambda *_: self.fail("unknown --app reached load_creds")
        mp_report.export = lambda *_, **__: self.fail("unknown --app reached export")

    def tearDown(self):
        mp_report.load_creds, mp_report.export = self._creds, self._export

    def test_addon_filter_rejects_unknown(self):
        with self.assertRaises(ValueError) as cm:
            mp_report.addon_filter("gptdock")
        self.assertIn("gptdock", str(cm.exception))
        self.assertIn("diagramly", str(cm.exception))   # message lists the accepted values

    def test_keep_addon_rejects_unknown(self):
        with self.assertRaises(ValueError):
            mp_report.keep_addon(rec(FULL), "asyncapi-for-confluence")

    def test_cli_rejects_unknown_before_any_fetch(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit) as cm:
            sys.argv = ["mp_report.py", "--app", "nope", "revenue"]
            mp_report.main()
        self.assertEqual(cm.exception.code, 2)          # argparse usage error, not a traceback
        self.assertIn("nope", err.getvalue())
        self.assertIn("asyncapi", err.getvalue())

    def test_cli_rejects_unknown_after_subcommand_too(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit) as cm:
            sys.argv = ["mp_report.py", "revenue", "--app", "nope"]
            mp_report.main()
        self.assertEqual(cm.exception.code, 2)
        self.assertIn("nope", err.getvalue())


class RadarGracePeriod(unittest.TestCase):
    """Regression (2026-10-17): an annual Diagramly renewal whose paid coverage ended 10-15
    showed in MISSED as "2 days late, $911 at risk", but its license was active, inGracePeriod=Yes,
    maintenanceEndDate 11-14. A license in grace has not missed anything yet; it belongs in its
    own IN GRACE section with the grace deadline, kept out of the MISSED total."""
    ASOF = "2026-10-17"

    def lic(self, cid, grace, mend, status="active"):
        return {"cloudId": cid, "addonKey": DIA, "cloudSiteHostname": f"{cid}.atlassian.net",
                "inGracePeriod": grace, "maintenanceEndDate": mend, "status": status,
                "tier": "300 Users", "appEntitlementNumber": f"E-{cid}"}

    def tx(self, cid, mend, amt):
        return {"cloudId": cid, "addonKey": DIA, "customerDetails": {"company": cid},
                "purchaseDetails": {"vendorAmount": amt, "saleDate": "2025-10-31",
                                    "billingPeriod": "Annual", "maintenanceEndDate": mend,
                                    "tier": "300 Users"}}

    def run_radar(self, lics, txs):
        data = {"licenses": lics, "sales/transactions": txs}
        orig = mp_report.export
        mp_report.export = lambda kind, *_, **__: data[kind]
        try:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                mp_report.cmd_radar(argparse.Namespace(asof=self.ASOF, days=7, json=True), None)
        finally:
            mp_report.export = orig
        import json
        return json.loads(out.getvalue())

    def test_grace_license_goes_to_in_grace_not_missed(self):
        r = self.run_radar([self.lic("gracey", "Yes", "2026-11-14")],
                           [self.tx("gracey", "2026-10-15", 911.33)])
        self.assertEqual(r["missed"]["count"], 0)
        self.assertEqual(r["missed"]["total"], 0)
        self.assertEqual(r["in_grace"]["count"], 1)
        self.assertEqual(r["in_grace"]["total"], 911.33)
        row = r["in_grace"]["rows"][0]
        self.assertEqual(row["paid_thru"], "2026-10-15")
        self.assertEqual(row["grace_until"], "2026-11-14")
        self.assertEqual(row["days_left"], 28)

    def test_grace_older_than_window_still_listed(self):
        # paid coverage ended 20 days ago, grace still open: the renewal is still pending
        r = self.run_radar([self.lic("old", "Yes", "2026-10-27")],
                           [self.tx("old", "2026-09-27", 100.0)])
        self.assertEqual(r["in_grace"]["count"], 1)
        self.assertEqual(r["missed"]["count"], 0)

    def test_lapsed_without_grace_stays_missed(self):
        r = self.run_radar([self.lic("gone", "No", "2026-10-15")],
                           [self.tx("gone", "2026-10-15", 43.5)])
        self.assertEqual(r["missed"]["count"], 1)
        self.assertEqual(r["in_grace"]["count"], 0)


class KvAuth(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.orig = mp_report.subprocess.run

    def tearDown(self):
        mp_report.subprocess.run = self.orig

    def script(self, results):
        pending = list(results)

        def run(cmd, **kwargs):
            self.calls.append(cmd)
            return pending.pop(0)

        mp_report.subprocess.run = run

    def test_401_then_success_retries_once(self):
        self.script([
            subprocess_result(1, "", "Authentication error [code: 10000]"),
            subprocess_result(0, "[]\n", ""),
        ])
        self.assertEqual(mp_report._kv_run("key", "list", "--prefix", "license:x:"), "[]\n")
        self.assertEqual(len(self.calls), 2)

    def test_second_401_raises_the_login_fix(self):
        self.script([
            subprocess_result(1, "", "✘ [ERROR] Authentication error [code: 10000]"),
            subprocess_result(1, "", "Unauthorized 401"),
        ])
        with self.assertRaises(mp_report.KvAuthError) as caught:
            mp_report._kv_run("key", "list", "--prefix", "license:x:")
        self.assertEqual(str(caught.exception), "npx wrangler login")
        self.assertEqual(len(self.calls), 2)

    def test_non_auth_failure_does_not_retry(self):
        self.script([subprocess_result(1, "", "network down")])
        with self.assertRaises(RuntimeError) as caught:
            mp_report._kv_run("key", "list")
        self.assertNotIsInstance(caught.exception, mp_report.KvAuthError)
        self.assertEqual(len(self.calls), 1)


class WhoisByEntitlement(unittest.TestCase):
    """`whois E-…` resolves an entitlement number to its site before building the card.

    The Marketplace licence page links by the HOST entitlement number (the Confluence site's),
    which is neither the hostname nor the app's own entitlement number. Before 2026-11-28 `whois`
    printed "(no Marketplace license found)" for it, and the site had to be dug out of the
    snapshot by hand."""

    HOST_ENT, APP_ENT, CLOUD = "E-111-AAA-222-BBB", "E-333-CCC-444-DDD", "cloud-0001"

    def setUp(self):
        self.license = {
            "addonKey": DIA, "cloudId": self.CLOUD, "cloudSiteHostname": "example-tenant.atlassian.net",
            "appEntitlementNumber": self.APP_ENT, "hostEntitlementNumber": self.HOST_ENT,
            "licenseType": "COMMERCIAL", "status": "active", "tier": "58 Users",
            "maintenanceEndDate": "2099-12-19",
        }
        self.tx = {
            "addonKey": DIA, "cloudId": self.CLOUD, "transactionId": "IN-000-000-001",
            "appEntitlementNumber": self.APP_ENT, "hostEntitlementNumber": self.HOST_ENT,
            "purchaseDetails": {"vendorAmount": 25.79, "billingPeriod": "Monthly", "saleType": "New",
                                "saleDate": "2099-11-27", "maintenanceStartDate": "2099-11-26",
                                "maintenanceEndDate": "2099-12-19"},
        }
        self.licenses, self.transactions = [self.license], [self.tx]
        self._export, self._edge = mp_report.export, mp_report._tenant_info_cloudid
        mp_report._tenant_info_cloudid = lambda *_: None      # never reach the network
        mp_report.export = self.fake_export

    def tearDown(self):
        mp_report.export, mp_report._tenant_info_cloudid = self._export, self._edge

    def fake_export(self, kind, auth, **filters):
        """Same broad substring match the real `text=` filter and `--local` snapshot apply."""
        import json as _json
        rows = self.transactions if kind.startswith("sales") else self.licenses
        text = str(filters.get("text") or "").lower()
        return [r for r in rows if text in _json.dumps(r).lower()]

    def whois(self, query):
        args = argparse.Namespace(domain=query, json=True, no_kv=True, app="all")
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            mp_report.cmd_whois(args, auth=None)
        import json as _json
        return _json.loads(buf.getvalue())

    def test_host_entitlement_number_resolves_to_the_site(self):
        out = self.whois(self.HOST_ENT)
        self.assertEqual(out["domain"], "example-tenant.atlassian.net")
        self.assertEqual(out["cloudIds"], [self.CLOUD])
        self.assertEqual(out["entitlement"], {"number": self.HOST_ENT, "kind": "host",
                                              "host": "example-tenant.atlassian.net", "cloudId": self.CLOUD})
        self.assertEqual([a["users"] for a in out["apps"]], [58])
        self.assertEqual(out["total_lifetime_vendor"], 25.79)

    def test_app_entitlement_number_resolves_too(self):
        out = self.whois(self.APP_ENT.lower())                # the number is matched case-insensitively
        self.assertEqual(out["domain"], "example-tenant.atlassian.net")
        self.assertEqual(out["entitlement"]["kind"], "app")

    def test_number_known_only_to_a_transaction_resolves_through_cloud_id(self):
        # A transaction has cloudId but no hostname; the licence row may carry an older number.
        self.license = dict(self.license, hostEntitlementNumber="E-999-ZZZ-999-ZZZ")
        self.licenses = [self.license]
        out = self.whois(self.HOST_ENT)
        self.assertEqual(out["domain"], "example-tenant.atlassian.net")
        self.assertEqual(out["cloudIds"], [self.CLOUD])

    def test_unknown_entitlement_number_stops_with_a_clear_message(self):
        with self.assertRaises(SystemExit) as cm:
            self.whois("E-000-NOP-000-NOP")
        self.assertIn("E-000-NOP-000-NOP", str(cm.exception))
        self.assertIn("no license or transaction", str(cm.exception))

    def test_a_number_that_only_appears_inside_another_field_does_not_match(self):
        # text= is a substring search over the whole record: a hit is not yet a match.
        self.license = dict(self.license, hostEntitlementNumber="E-999-ZZZ-999-ZZZ",
                            appEntitlementNumber="E-888-YYY-888-YYY", note=self.HOST_ENT)
        self.licenses, self.transactions = [self.license], []
        with self.assertRaises(SystemExit):
            self.whois(self.HOST_ENT)

    def test_a_plain_domain_is_not_treated_as_an_entitlement(self):
        out = self.whois("example-tenant")
        self.assertEqual(out["domain"], "example-tenant")
        self.assertNotIn("entitlement", out)


def subprocess_result(code, stdout, stderr):
    return type("R", (), {"returncode": code, "stdout": stdout, "stderr": stderr})()


def arr_tx(start, end, price, billing="Annual", vendor=None, sale_type="Renewal", cid="c1", key=FULL):
    return {"cloudId": cid, "addonKey": key, "customerDetails": {"company": cid},
            "paymentStatus": "Fully paid",
            "purchaseDetails": {"purchasePrice": price, "vendorAmount": price if vendor is None else vendor,
                                "billingPeriod": billing, "saleType": sale_type, "saleDate": start,
                                "maintenanceStartDate": start, "maintenanceEndDate": end}}


class SubscriptionArr(unittest.TestCase):
    """Regression (2026-12-01): a hand-rolled ARR took each subscription's "latest" transaction
    and annualised it. A same-day true-up ($1.56 over 0 days) stood in for a $1,852 annual
    renewal, and a split annual invoice (three lines + a refunded duplicate) was counted as one
    43-day line. Run-rate ARR must use every charge that covers the as-of date, net of refunds."""
    ASOF = "2026-12-01"

    def rate(self, txs, asof=None):
        return mp_report.subscription_arr(txs, mp_report.pdate(asof or self.ASOF))

    def test_same_day_true_up_does_not_replace_the_renewal(self):
        r = self.rate([arr_tx("2026-07-15", "2026-07-15", 1.56),
                       arr_tx("2026-07-15", "2027-07-15", 1852.44)])
        self.assertAlmostEqual(r["list"], 1852.44, delta=1)

    def test_monthly_charge_is_times_twelve(self):
        r = self.rate([arr_tx("2026-11-05", "2026-12-05", 109.01, billing="Monthly"),
                       arr_tx("2026-11-04", "2026-11-05", 0.70, billing="Monthly")])
        self.assertAlmostEqual(r["list"], 1308.12, places=2)
        self.assertEqual(r["billing"], "Monthly")

    def test_split_annual_invoice_with_refunded_duplicate(self):
        lines = [("2026-08-18", "2026-09-30", 332.49), ("2026-09-30", "2027-08-18", 2475.51),
                 ("2027-08-18", "2027-09-30", 372.16)]
        txs = [arr_tx(s, e, p) for s, e, p in lines] * 2
        txs.append(arr_tx("2026-08-18", "2027-09-30", -3180.16, sale_type="Refund"))
        r = self.rate(txs)
        # true annual rate of the covering line is 2475.51 / 322 days * 365 = 2806
        self.assertAlmostEqual(r["list"], 2806, delta=0.03 * 2806)

    def test_vendor_amount_tracks_separately(self):
        r = self.rate([arr_tx("2026-11-05", "2026-12-05", 116.20, billing="Monthly", vendor=87.15)])
        self.assertAlmostEqual(r["vendor"], 87.15 * 12, places=2)

    def test_renewal_due_today_not_yet_posted_counts_as_pending(self):
        r = self.rate([arr_tx("2026-11-01", "2026-12-01", 35.99, billing="Monthly")])
        self.assertAlmostEqual(r["list"], 35.99 * 12, places=2)
        self.assertTrue(r["pending"])

    def test_lapsed_beyond_grace_window_is_zero(self):
        r = self.rate([arr_tx("2026-07-15", "2026-08-15", 50.0, billing="Monthly")])
        self.assertEqual(r["list"], 0)

    def test_zero_dollar_free_tier_is_zero(self):
        r = self.rate([arr_tx("2026-11-26", "2026-12-26", 0.0, billing="Monthly")])
        self.assertEqual(r["list"], 0)


class ArrCommand(unittest.TestCase):
    def run_arr(self, lics, txs, asof="2026-12-01"):
        data = {"licenses": lics, "sales/transactions": txs}
        orig = mp_report.export
        mp_report.export = lambda kind, *_, **__: data[kind]
        try:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                mp_report.cmd_arr(argparse.Namespace(asof=asof, json=True, app="all", top=10), None)
        finally:
            mp_report.export = orig
        import json
        return json.loads(out.getvalue())

    def lic(self, cid, key=FULL, status="active", host=None):
        return {"cloudId": cid, "addonKey": key, "status": status, "licenseType": "COMMERCIAL",
                "cloudSiteHostname": host or f"{cid}.atlassian.net", "tier": "100 Users"}

    def test_totals_by_app_and_exclusions(self):
        lics = [self.lic("a"), self.lic("b", key=DIA), self.lic("gone", status="inactive"),
                self.lic("z", host="zenuml.atlassian.net"),
                # free Lite listing on the same site as a paying Full: no double count
                self.lic("a", key=LITE)]
        txs = [arr_tx("2026-11-10", "2026-12-10", 10.0, billing="Monthly", cid="a"),
               arr_tx("2026-06-01", "2027-06-01", 365.0, cid="b", key=DIA),
               arr_tx("2026-11-10", "2026-12-10", 99.0, billing="Monthly", cid="gone"),
               arr_tx("2026-11-10", "2026-12-10", 99.0, billing="Monthly", cid="z")]
        r = self.run_arr(lics, txs)
        self.assertEqual(r["count"], 2)
        self.assertAlmostEqual(r["total_list"], 120 + 365, places=0)
        self.assertAlmostEqual(r["by_app"]["Full"]["list"], 120, places=2)
        self.assertAlmostEqual(r["by_app"]["Diagramly"]["list"], 365, places=0)
        self.assertEqual(r["rows"][0]["host"], "b.atlassian.net")


class DuplicateLicenseRows(unittest.TestCase):
    """Regression (2026-12-03): one site can hold two licence rows of the same app, for example
    an old COMMERCIAL entitlement that ended and a new LEGACY_FREE one after a reinstall. Every
    subcommand that joined transactions per licence row gave BOTH rows the site's whole
    transaction aggregate, so `whois` reported $100.24 lifetime for a site that paid $50.12,
    and the active LEGACY_FREE row read "LAPSED — was paying". Each transaction must count once
    per site: it belongs to the row with its appEntitlementNumber, else to one designated row
    of the same (cloudId, addonKey)."""
    CID, OLD, NEW = "cloud-dup-0001", "E-OLD-AAA-111-BBB", "E-NEW-CCC-222-DDD"
    HOST = "example-tenant.atlassian.net"

    def lic(self, ent, lt, status, mend, key=FULL, cid=None):
        return {"addonKey": key, "cloudId": cid or self.CID, "cloudSiteHostname": self.HOST,
                "appEntitlementNumber": ent, "licenseType": lt, "status": status,
                "tier": "10 Users", "maintenanceEndDate": mend, "inGracePeriod": "No",
                "contactDetails": {"company": "Example Co"}}

    def tx(self, ent, sale, amt, key=FULL, mend=None):
        t = {"addonKey": key, "cloudId": self.CID, "transactionId": f"AT-{sale}-{amt}",
             "customerDetails": {"company": "Example Co"},
             "purchaseDetails": {"vendorAmount": amt, "billingPeriod": "Monthly", "saleType": "Renewal",
                                 "saleDate": sale, "tier": "10 Users",
                                 "maintenanceEndDate": mend or sale}}
        if ent is not None:
            t["appEntitlementNumber"] = ent
        return t

    def setUp(self):
        self.licenses = [self.lic(self.NEW, "LEGACY_FREE", "active", None),
                         self.lic(self.OLD, "COMMERCIAL", "inactive", "2024-03-02")]
        self.transactions = [self.tx(self.OLD, "2024-01-02", 20.0, mend="2024-02-02"),
                             self.tx(self.OLD, "2024-02-02", 30.12, mend="2024-03-02")]
        self._export, self._edge = mp_report.export, mp_report._tenant_info_cloudid
        mp_report._tenant_info_cloudid = lambda *_: None
        mp_report.export = self.fake_export

    def tearDown(self):
        mp_report.export, mp_report._tenant_info_cloudid = self._export, self._edge

    def fake_export(self, kind, auth, **filters):
        import json as _json
        rows = self.transactions if kind.startswith("sales") else self.licenses
        if filters.get("addon"):
            rows = [r for r in rows if r.get("addonKey") == filters["addon"]]
        text = str(filters.get("text") or "").lower()
        return [r for r in rows if text in _json.dumps(r).lower()]

    def call(self, fn, **kw):
        import json as _json
        args = argparse.Namespace(json=True, no_kv=True, app="full", **kw)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            fn(args, auth=None)
        return _json.loads(buf.getvalue())

    def whois(self):
        return self.call(mp_report.cmd_whois, domain="example-tenant")

    def by_ent(self, out):
        return {a["mEnd"]: a for a in out["apps"]}

    # ----- whois -----
    def test_whois_counts_each_transaction_once(self):
        out = self.whois()
        self.assertEqual(out["total_lifetime_vendor"], 50.12)

    def test_whois_gives_the_money_to_the_entitlement_that_paid(self):
        rows = self.by_ent(self.whois())
        self.assertEqual(rows["2024-03-02"]["lifetime_vendor"], 50.12)
        self.assertEqual(rows["2024-03-02"]["state"], "LAPSED")
        self.assertEqual(rows[None]["lifetime_vendor"], 0.0)
        self.assertNotEqual(rows[None]["state"], "LAPSED")

    def test_whois_transactions_split_across_rows_go_to_their_own_row(self):
        self.licenses[0] = self.lic(self.NEW, "COMMERCIAL", "active", "2099-01-01")
        self.transactions.append(self.tx(self.NEW, "2098-12-01", 7.0, mend="2099-01-01"))
        out = self.whois()
        rows = self.by_ent(out)
        self.assertEqual(rows["2099-01-01"]["lifetime_vendor"], 7.0)
        self.assertEqual(rows["2024-03-02"]["lifetime_vendor"], 50.12)
        self.assertEqual(out["total_lifetime_vendor"], 57.12)

    def test_whois_single_row_keeps_unmatched_and_missing_entitlement_money(self):
        self.licenses = [self.lic(self.NEW, "COMMERCIAL", "active", "2099-01-01")]
        self.transactions = [self.tx(self.OLD, "2024-01-02", 20.0), self.tx(None, "2024-02-02", 30.12)]
        out = self.whois()
        self.assertEqual(out["apps"][0]["lifetime_vendor"], 50.12)
        self.assertEqual(out["total_lifetime_vendor"], 50.12)

    def test_whois_rows_without_entitlement_numbers_count_once_on_the_active_row(self):
        self.licenses = [self.lic(None, "COMMERCIAL", "inactive", "2024-03-02"),
                         self.lic(None, "COMMERCIAL", "active", "2099-01-01")]
        self.transactions = [self.tx(None, "2024-01-02", 20.0), self.tx(None, "2024-02-02", 30.12)]
        out = self.whois()
        rows = self.by_ent(out)
        self.assertEqual(rows["2099-01-01"]["lifetime_vendor"], 50.12)
        self.assertEqual(rows["2024-03-02"]["lifetime_vendor"], 0.0)
        self.assertEqual(out["total_lifetime_vendor"], 50.12)

    def test_whois_same_entitlement_on_two_rows_counts_once(self):
        self.licenses = [self.lic(self.OLD, "COMMERCIAL", "inactive", "2024-03-02"),
                         self.lic(self.OLD, "COMMERCIAL", "inactive", "2024-03-02")]
        self.assertEqual(self.whois()["total_lifetime_vendor"], 50.12)

    # ----- renewals / overdue -----
    def test_renewals_puts_lifetime_on_one_row_only(self):
        self.licenses[0] = self.lic(self.NEW, "LEGACY_FREE", "active", "2024-03-10")
        rows = self.call(mp_report.cmd_renewals, frm="2024-01-01", to="2024-12-31",
                        billing="any", paid_only=False)
        self.assertEqual(len(rows), 2)
        self.assertEqual(round(sum(r["lifetime_vendor"] for r in rows), 2), 50.12)
        paid = self.call(mp_report.cmd_renewals, frm="2024-01-01", to="2024-12-31",
                        billing="any", paid_only=True)
        self.assertEqual([r["mEnd"] for r in paid], ["2024-03-02"])

    def test_renewals_both_apps_keeps_full_money_off_the_lite_row(self):
        self.licenses = [self.lic(self.OLD, "COMMERCIAL", "inactive", "2024-03-02"),
                         self.lic("E-LITE-000-000-000", "FREE", "active", "2024-03-05", key=LITE)]
        args = dict(frm="2024-01-01", to="2024-12-31", billing="any", paid_only=True)
        import json as _json
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            mp_report.cmd_renewals(argparse.Namespace(json=True, app="both", **args), None)
        rows = _json.loads(buf.getvalue())
        self.assertEqual([r["app"] for r in rows], ["Full"])

    def test_overdue_paid_only_lists_the_paying_entitlement_once(self):
        rows = self.call(mp_report.cmd_overdue, asof="2026-12-03", paid_only=True)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["lifetime_vendor"], 50.12)
        self.assertEqual(rows[0]["status"], "inactive")

    def test_rows_without_cloud_id_get_no_transactions(self):
        # Server / Data Center licences carry no cloudId and no entitlement number. They are
        # not one site, so a transaction without a cloudId cannot be tied to any of them; the
        # old join gave every such row the same $740.95 bucket (67 rows in the 2026-12-03 snapshot).
        server = [dict(self.lic(None, "COMMERCIAL", "inactive", "2022-01-01"), cloudId=None),
                  dict(self.lic(None, "EVALUATION", "inactive", "2021-01-01"), cloudId=None)]
        tx = dict(self.tx(None, "2021-06-01", 99.0), cloudId=None)
        aggs = mp_report.aggregate_tx_by_license(server, [tx])
        self.assertEqual(aggs, [{}, {}])

    def test_renewals_and_overdue_ignore_cloudless_rows_money(self):
        self.licenses = [dict(self.lic(None, "COMMERCIAL", "inactive", "2022-01-01"), cloudId=None),
                         dict(self.lic(None, "EVALUATION", "inactive", "2021-01-01"), cloudId=None)]
        self.transactions = [dict(self.tx(None, "2021-06-01", 99.0), cloudId=None)]
        rows = self.call(mp_report.cmd_renewals, frm="2000-01-01", to="2099-12-31",
                         billing="any", paid_only=True)
        self.assertEqual(rows, [])
        self.assertEqual(self.call(mp_report.cmd_overdue, asof="2026-12-03", paid_only=True), [])

    # ----- revenue / client already count transactions, not licence rows -----
    def test_revenue_counts_once(self):
        out = self.call(mp_report.cmd_revenue, period="any", top=10)
        self.assertEqual(out["total_vendor"], 50.12)

    def test_client_counts_once(self):
        out = self.call(mp_report.cmd_client, name="example-tenant")
        self.assertEqual(out["lifetime_vendor"], 50.12)


if __name__ == "__main__":
    unittest.main()
