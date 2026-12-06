import datetime as dt
import unittest
from unittest import mock

from sources import marketplace, sites

SYDNEY = sites.SYDNEY
NOW = dt.datetime(2026, 11, 6, 20, 0, tzinfo=SYDNEY)
TODAY = NOW.date()  # this window 31 Oct..6 Nov, before 24..30 Oct (Sydney days)
LITE_APP, FULL_APP = "ZenUML Diagrams and Open API Lite", "ZenUML Diagrams for Confluence"
LITE, FULL = "com.zenuml.confluence-addon-lite", "com.zenuml.confluence-addon"


def inst(host, at, app=LITE_APP, cloud=None, event="avi:forge:installed:app"):
    return {"clientDomain": host, "cloudId": cloud or f"cloud-{host}", "app": app, "eventType": event, "createdAt": at}


def lic(host, key=LITE, tier="10 Users", kind="FREE", status="active", cloud=None):
    return {"addonKey": key, "cloudSiteHostname": host, "cloudId": cloud or f"cloud-{host.split('.')[0]}",
            "tier": tier, "licenseType": kind, "status": status}


def events(domain, **by_event):
    """JQL rows: by_event = {"macro_viewed": ["2026-11-02T01:00", ...]} (UTC timestamps)."""
    out = []
    for name, stamps in by_event.items():
        for s in stamps:
            hour = int(dt.datetime.fromisoformat(s).replace(tzinfo=dt.timezone.utc).timestamp() // 3600)
            out.append({"key": [domain, name, hour], "value": 1})
    return out


def run(installs, prior=(), mp=(), licences=()):
    index = marketplace.index(list(licences))
    clouds = marketplace.cloud_hosts(list(licences))
    return sites.build(installs, set(prior), lambda domains: list(mp), index, TODAY, clouds)


class NewSites(unittest.TestCase):
    def cohorts(self, installs, prior=(), clouds=None):
        windows = {"now": (TODAY - dt.timedelta(6), TODAY), "before": (TODAY - dt.timedelta(13), TODAY - dt.timedelta(7))}
        return sites.new_sites(installs, set(prior), windows, clouds)

    def test_window_edges_use_sydney_days(self):
        c = self.cohorts([
            inst("edge-in.atlassian.net", "2026-10-30T13:00:00.000Z"),    # 31 Oct 00:00 Sydney: this week
            inst("edge-out.atlassian.net", "2026-10-30T12:59:00.000Z"),   # 30 Oct 23:59 Sydney: week before
            inst("early.atlassian.net", "2026-10-23T13:30:00.000Z"),      # 24 Oct 00:30 Sydney: week before
        ])
        self.assertEqual(sorted(c["now"]), ["edge-in"])
        self.assertEqual(sorted(c["before"]), ["early", "edge-out"])

    def test_reinstall_of_same_app_is_not_new_but_other_app_is(self):
        c = self.cohorts([inst("old.atlassian.net", "2026-11-02T00:00:00.000Z"),
                          inst("grow.atlassian.net", "2026-11-02T00:00:00.000Z", FULL_APP)],
                         prior=[("old", LITE_APP), ("grow", LITE_APP)])
        self.assertEqual(c["now"], {"grow": FULL_APP})

    def test_internal_sites_and_uninstalls_are_dropped(self):
        c = self.cohorts([inst("zenuml-test.atlassian.net", "2026-11-02T00:00:00.000Z"),
                          inst("lite-stg-1.atlassian.net", "2026-11-02T00:00:00.000Z"),
                          inst("gone.atlassian.net", "2026-11-02T00:00:00.000Z", event="avi:forge:uninstalled:app"),
                          inst("real.atlassian.net", "2026-11-02T00:00:00.000Z")])
        self.assertEqual(list(c["now"]), ["real"])

    def test_null_domain_is_named_through_its_cloud_id(self):
        c = self.cohorts([inst(None, "2026-11-02T00:00:00.000Z", cloud="c-1"),
                          inst(None, "2026-11-02T00:00:00.000Z", cloud="c-unknown")], clouds={"c-1": "named"})
        self.assertEqual(sorted(c["now"]), ["c-unknown", "named"])

    def test_site_counted_once_with_earliest_install(self):
        c = self.cohorts([inst("two.atlassian.net", "2026-11-03T00:00:00.000Z", FULL_APP),
                          inst("two.atlassian.net", "2026-11-02T00:00:00.000Z", LITE_APP)])
        self.assertEqual(c["now"], {"two": LITE_APP})


class Funnel(unittest.TestCase):
    def setUp(self):
        self.installs = [inst(f"{n}.atlassian.net", "2026-11-01T00:00:00.000Z") for n in ("alpha", "beta", "gamma", "delta")]
        self.installs.append(inst("old.atlassian.net", "2026-10-26T00:00:00.000Z"))
        self.mp = (
            # alpha: views and a create on 4 distinct Sydney days
            events("alpha", macro_viewed=["2026-11-01T01:00", "2026-11-02T01:00", "2026-11-03T01:00"],
                   macro_create_succeeded=["2026-11-04T01:00"])
            # beta: views on one Sydney day (two timestamps either side of UTC midnight, same Sydney day)
            + events("beta", macro_viewed=["2026-11-02T14:00", "2026-11-02T20:00"])
            # gamma: only a save, on 3 days -> not opened, not created, but active 3d
            + events("gamma", macro_save_succeeded=["2026-11-01T01:00", "2026-11-02T01:00", "2026-11-03T01:00"])
            # old (week before): viewed after its own window ended -> not counted for it
            + events("old", macro_viewed=["2026-11-03T01:00"]))
        self.lic = [lic("alpha.atlassian.net", tier="85 Users", kind="COMMERCIAL"), lic("beta.atlassian.net", tier="9 Users"),
                    lic("gamma.atlassian.net", FULL, "Evaluation", "EVALUATION"),
                    lic("old.atlassian.net", kind="COMMERCIAL", status="inactive")]

    def test_funnel_counts(self):
        out = run(self.installs, mp=self.mp, licences=self.lic)
        self.assertEqual(out["funnel"]["now"], [4, 2, 1, 2, 1])   # alpha+gamma active 3d+; alpha paid
        self.assertEqual(out["funnel"]["before"], [1, 0, 0, 0, 0])  # old: later views fall outside its window; inactive licence is not paid

    def test_row_fields(self):
        out = run(self.installs, mp=self.mp, licences=self.lic)
        by = {r["name"]: r for r in out["rows"]}
        self.assertEqual((by["alpha"]["seats"], by["alpha"]["product"]), ("85", "LITE"))
        self.assertEqual((by["gamma"]["product"], by["gamma"]["seats"]), ("FULL", ""))
        self.assertEqual(by["delta"]["product"], "LITE")  # product from the install's app
        self.assertFalse(by["old"]["recent"])

    def test_row_steps_are_the_funnel_steps_each_site_reached_since_install(self):
        out = run(self.installs, mp=self.mp, licences=self.lic)
        steps = {r["name"]: r["steps"] for r in out["rows"]}
        T, F = True, False
        self.assertEqual(steps["alpha"], [T, T, T, T, T])  # views + create on 4 days, commercial licence
        self.assertEqual(steps["beta"], [T, T, F, F, F])
        self.assertEqual(steps["gamma"], [T, F, F, T, F])  # saves only, on 3 days
        self.assertEqual(steps["delta"], [T, F, F, F, F])
        self.assertEqual(steps["old"], [T, T, F, F, F])    # a later view counts for the row; inactive licence is not paid

    def test_rows_are_the_newest_sites_first_with_a_recent_flag(self):
        installs = [inst("c.atlassian.net", "2026-10-30T13:00:00.000Z"),   # 31 Oct 00:00 Sydney: first day of the window
                    inst("a.atlassian.net", "2026-11-05T00:00:00.000Z"),
                    inst("d.atlassian.net", "2026-10-30T12:00:00.000Z"),   # 30 Oct 23:00 Sydney: week before
                    inst("b.atlassian.net", "2026-11-03T00:00:00.000Z"),
                    inst("e.atlassian.net", "2026-10-25T00:00:00.000Z")]
        out = run(installs, licences=[lic("e.atlassian.net", tier="999 Users")])
        self.assertEqual([(r["name"], r["recent"]) for r in out["rows"]],
                         [("a", True), ("b", True), ("c", True), ("d", False), ("e", False)])

    def test_row_limit_is_seven(self):
        days = [f"2026-11-0{d}T01:00" for d in range(1, 7)]
        installs = [inst(f"s{i}.atlassian.net", f"2026-11-01T{10 + i:02d}:00:00.000Z") for i in range(9)]
        out = run(installs, mp=events("s8", macro_viewed=days))
        self.assertEqual([r["name"] for r in out["rows"]], ["s8", "s7", "s6", "s5", "s4", "s3", "s2"])

    def test_list_can_fill_with_older_sites_without_changing_weekly_funnel(self):
        installs = [inst("new.atlassian.net", "2026-11-03T00:00:00.000Z"),
                    inst("old1.atlassian.net", "2026-10-10T00:00:00.000Z"),
                    inst("old2.atlassian.net", "2026-09-20T00:00:00.000Z")]
        out = run(installs)
        self.assertEqual([(r["name"], r["recent"]) for r in out["rows"]],
                         [("new", True), ("old1", False), ("old2", False)])
        self.assertEqual((out["funnel"]["now"][0], out["funnel"]["before"][0]), (1, 0))

    def test_no_installs_gives_zero_funnel_and_skips_mixpanel(self):
        out = sites.build([], set(), mock.Mock(side_effect=AssertionError("must not query")), {}, TODAY)
        self.assertEqual(out["funnel"], {"now": [0] * 5, "before": [0] * 5})
        self.assertEqual(out["rows"], [])
        self.assertEqual(out["window_labels"], ["31 OCT–06 NOV", "24 OCT–30 OCT"])


def eval_rec(host, start, key=FULL, kind="EVALUATION", **extra):
    rec = lic(host, key, kind=kind)
    rec.update({"latestEvaluationStartDate": start, "maintenanceStartDate": "2025-04-10", "maintenanceEndDate": "2026-12-24"})
    rec.update(extra)
    return rec


class LicenceStarts(unittest.TestCase):
    """A trial or first purchase on an app the site already has makes no install row; the licence record shows it."""
    FIRST, LAST = TODAY - dt.timedelta(days=59), TODAY  # 2026-09-08 .. 2026-11-06
    ALREADY = [inst("examplecorp.atlassian.net", "2026-04-10T00:00:00.000Z", FULL_APP)]
    PRIOR = [("examplecorp", FULL_APP)]

    def starts(self, records):
        return sites.licence_starts(records, self.FIRST, self.LAST)

    def test_trial_on_installed_app_appears_first_and_recent(self):
        newer = inst("fresh.atlassian.net", "2026-11-02T00:00:00.000Z")
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-05")]
        out = sites.build([newer], set(self.PRIOR), lambda d: [], marketplace.index(recs), TODAY, {},
                          starts=self.starts(recs))
        self.assertEqual([(r["name"], r["product"], r["recent"]) for r in out["rows"]],
                         [("examplecorp trial", "FULL", True), ("fresh", "LITE", True)])

    def test_licence_row_has_place_seats_and_steps(self):
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-03", tier="50 Users")]
        mp = events("examplecorp", macro_viewed=["2026-11-04T01:00"]) + events("examplecorp", macro_viewed=["2026-11-02T01:00"])
        out = sites.build([], set(self.PRIOR), lambda d: mp, marketplace.index(recs), TODAY, {}, starts=self.starts(recs))
        row = out["rows"][0]
        self.assertEqual((row["seats"], row["steps"]), ("50", [True, True, False, False, False]))  # the 2 Nov view is before the trial

    def test_licence_site_is_sent_to_mixpanel(self):
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-05")]
        seen = []
        sites.build([], set(), lambda d: seen.append(d) or [], marketplace.index(recs), TODAY, {}, starts=self.starts(recs))
        self.assertEqual(seen, [["examplecorp"]])

    def test_renewal_does_not_appear(self):
        recs = [eval_rec("examplecorp.atlassian.net", "2025-05-01", kind="COMMERCIAL", latestMaintenanceStartDate="2026-11-05")]
        self.assertEqual(self.starts(recs), {})

    def test_first_commercial_term_in_window_is_paid(self):
        recs = [lic("examplecorp.atlassian.net", FULL, kind="COMMERCIAL") | {"maintenanceStartDate": "2026-11-04"}]
        self.assertEqual(self.starts(recs), {"examplecorp": {"date": dt.date(2026, 11, 4), "product": "FULL", "kind": "paid"}})

    def test_evaluation_started_61_days_ago_does_not_appear(self):
        old = TODAY - dt.timedelta(days=61)
        self.assertEqual(self.starts([eval_rec("examplecorp.atlassian.net", old.isoformat())]), {})
        edge = TODAY - dt.timedelta(days=59)
        self.assertIn("examplecorp", self.starts([eval_rec("examplecorp.atlassian.net", edge.isoformat())]))

    def test_internal_sites_missing_hosts_and_unknown_apps_are_skipped(self):
        recs = [eval_rec("zenuml-test.atlassian.net", "2026-11-05"), eval_rec("", "2026-11-05"),
                eval_rec("other.atlassian.net", "2026-11-05", key="some.other.app"),
                eval_rec("badtype.atlassian.net", "2026-11-05", kind="ACADEMIC"),
                eval_rec("nodate.atlassian.net", None)]
        self.assertEqual(self.starts(recs), {})

    def test_newest_start_wins_and_paid_beats_trial_on_a_tie(self):
        recs = [eval_rec("examplecorp.atlassian.net", "2026-10-01"),
                eval_rec("examplecorp.atlassian.net", "2026-11-02", key=LITE),
                lic("examplecorp.atlassian.net", kind="COMMERCIAL") | {"maintenanceStartDate": "2026-11-02"}]
        got = self.starts(recs)["examplecorp"]
        self.assertEqual((got["date"], got["kind"]), (dt.date(2026, 11, 2), "paid"))

    def test_install_and_newer_trial_on_one_site_make_one_row(self):
        installs = [inst("examplecorp.atlassian.net", "2026-10-20T00:00:00.000Z")]
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-05")]
        out = sites.build(installs, set(), lambda d: [], marketplace.index(recs), TODAY, {}, starts=self.starts(recs))
        self.assertEqual([r["name"] for r in out["rows"]], ["examplecorp trial"])

    def test_install_newer_than_the_trial_keeps_the_install_row(self):
        installs = [inst("examplecorp.atlassian.net", "2026-11-05T00:00:00.000Z")]
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-01")]
        out = sites.build(installs, set(), lambda d: [], marketplace.index(recs), TODAY, {}, starts=self.starts(recs))
        self.assertEqual([r["name"] for r in out["rows"]], ["examplecorp"])

    def test_old_trial_row_is_not_recent(self):
        recs = [eval_rec("examplecorp.atlassian.net", "2026-10-10")]
        out = sites.build([], set(), lambda d: [], marketplace.index(recs), TODAY, {}, starts=self.starts(recs))
        self.assertEqual([(r["name"], r["recent"]) for r in out["rows"]], [("examplecorp trial", False)])

    def test_funnel_ignores_licence_starts(self):
        installs = [inst("fresh.atlassian.net", "2026-11-02T00:00:00.000Z")]
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-05")]
        plain = sites.build(installs, set(), lambda d: [], {}, TODAY)
        with_trial = sites.build(installs, set(self.PRIOR), lambda d: [], marketplace.index(recs), TODAY, {}, starts=self.starts(recs))
        self.assertEqual(with_trial["funnel"], plain["funnel"])

    def test_fetch_shows_a_trial_on_an_installed_app(self):
        def d1(sql):
            return [] if "NOT LIKE 'backfill%'" in sql else [{"clientDomain": "examplecorp.atlassian.net", "cloudId": "c", "app": FULL_APP}]
        out = sites.fetch(d1=d1, mixpanel=lambda s: [], licenses=lambda: [eval_rec("examplecorp.atlassian.net", "2026-11-05")], now=NOW)
        self.assertEqual([(r["name"], r["product"], r["recent"]) for r in out["rows"]], [("examplecorp trial", "FULL", True)])
        self.assertEqual(out["funnel"]["now"], [0] * 5)


class ProductNames(unittest.TestCase):
    def test_current_full_app_name_maps_to_full(self):
        self.assertEqual(sites.PRODUCT_BY_APP["ZenUML Mermaid, Sequence Diagram & Flowchart"], "FULL")


class Fetch(unittest.TestCase):
    def d1(self, installs, prior):
        calls = []

        def d1(sql):
            calls.append(sql)
            return installs if "NOT LIKE 'backfill%'" in sql else prior
        return d1, calls

    def test_fetch_wires_runners_and_windows(self):
        d1, calls = self.d1([inst("new.atlassian.net", "2026-11-02T00:00:00.000Z")], [])
        scripts = []
        out = sites.fetch(d1=d1, mixpanel=lambda s: scripts.append(s) or events("new", macro_viewed=["2026-11-03T01:00"]),
                          licenses=lambda: [lic("new.atlassian.net", tier="12 Users")], now=NOW)
        self.assertEqual(out["funnel"]["now"], [1, 1, 0, 0, 0])
        self.assertEqual(out["rows"], [{"product": "LITE", "name": "new", "place": "", "seats": "12", "steps": [True, True, False, False, False], "recent": True}])
        self.assertIn("createdAt >= '2026-09-07T14:00:00.000Z'", calls[0])  # 8 Sep 00:00 Sydney
        self.assertIn("createdAt < '2026-09-07T14:00:00.000Z'", calls[1])
        self.assertEqual(len(scripts), 1)
        self.assertIn('["new"]', scripts[0]["where"])
        self.assertEqual(scripts[0]["events"], list(sites.EVENTS))
        self.assertEqual((scripts[0]["from_date"], scripts[0]["to_date"]), ("2026-09-07", "2026-11-06"))  # UTC days, to_date = the UTC date

    def test_d1_and_licence_failures_raise(self):
        def boom(_):
            raise RuntimeError("down")
        d1, _ = self.d1([inst("new.atlassian.net", "2026-11-02T00:00:00.000Z")], [])
        with self.assertRaises(RuntimeError):
            sites.fetch(d1=boom, mixpanel=lambda s: [], licenses=lambda: [], now=NOW)
        with self.assertRaises(RuntimeError):
            sites.fetch(d1=d1, mixpanel=lambda s: [], licenses=lambda: boom(0), now=NOW)


    def test_unsafe_site_key_is_refused_in_the_query(self):
        with self.assertRaises(ValueError):
            sites.query(['x"]) or true or ("'], TODAY, TODAY, NOW)

    def test_fetch_early_in_the_sydney_day_asks_for_utc_today_at_most(self):
        early = dt.datetime(2026, 12, 7, 8, 0, tzinfo=SYDNEY)  # 6 Dec 21:00 UTC; Mixpanel's today is 6 Dec
        d1, _ = self.d1([inst("new.atlassian.net", "2026-12-06T20:00:00.000Z")], [])
        specs = []
        sites.fetch(d1=d1, mixpanel=lambda s: specs.append(s) or [], licenses=lambda: [], now=early)
        self.assertEqual(specs[0]["to_date"], "2026-12-06")
        self.assertEqual(specs[0]["from_date"], "2026-10-08")  # 60 Sydney days from 9 Oct

    def test_query_matches_the_domain_case_insensitively(self):
        spec = sites.query(["a-site", "b"], TODAY, TODAY, NOW)
        self.assertEqual(spec["where"], 'lower(string(properties["client_domain"])) in ["a-site", "b"]')

    def test_export_events_become_the_rows_the_old_jql_returned(self):
        def ev(name, domain, stamp):
            at = dt.datetime.fromisoformat(stamp).replace(tzinfo=dt.timezone.utc)
            return {"event": name, "properties": {"time": int(at.timestamp()), "client_domain": domain}}
        raw = [ev("macro_viewed", "New", "2026-11-03T01:10"), ev("macro_viewed", "new", "2026-11-03T01:40"),
               ev("macro_create_succeeded", "new", "2026-11-04T02:00"), ev("macro_viewed", "other", "2026-11-03T01:00"),
               ev("macro_viewed", None, "2026-11-03T01:00")]
        expected = events("new", macro_viewed=["2026-11-03T01:00"], macro_create_succeeded=["2026-11-04T02:00"])
        expected[0]["value"] = 2
        self.assertEqual(sorted(sites.rows_from_events(raw, ["new"]), key=str), sorted(expected, key=str))


class MixpanelDown(unittest.TestCase):
    """The site list comes from D1 and the licence export; Mixpanel only gives Opened, Created and Active 3d+.
    When the Mixpanel call fails, those three steps are unknown (None, not zero) and the rest still shows."""
    INSTALLS = [inst("new.atlassian.net", "2026-11-02T00:00:00.000Z"),
                inst("paid.atlassian.net", "2026-11-03T00:00:00.000Z"),
                inst("older.atlassian.net", "2026-10-26T00:00:00.000Z")]
    LICENCES = [lic("new.atlassian.net", tier="12 Users"), lic("paid.atlassian.net", kind="COMMERCIAL")]

    def fetch(self, error, previous=None):
        def d1(sql):
            return self.INSTALLS if "NOT LIKE 'backfill%'" in sql else []

        def mixpanel(_):
            raise error
        return sites.fetch(d1=d1, mixpanel=mixpanel, licenses=lambda: self.LICENCES, now=NOW,
                           previous=lambda: previous)

    def errors(self):
        import io
        import urllib.error
        from sources import mpapi
        yield mpapi.MixpanelUnavailable("Mixpanel HTTP 429: query_api.request.resource_exhausted")
        yield mpapi.MixpanelUnavailable("Mixpanel HTTP 403: query_api.request.jql_identity_not_allowed")
        yield urllib.error.HTTPError("https://data.mixpanel.com/api/2.0/export", 400, "Bad Request", {},
                                     io.BytesIO(b"to_date cannot be later than today"))
        yield TimeoutError("timed out")

    def test_installs_installed_and_paid_survive_and_mixpanel_steps_are_unknown(self):
        for error in self.errors():
            with self.subTest(error=type(error).__name__):
                out = self.fetch(error)
                self.assertEqual(out["funnel"]["now"], [2, None, None, None, 1])
                self.assertEqual(out["funnel"]["before"], [1, None, None, None, 0])
                self.assertEqual([r["name"] for r in out["rows"]], ["paid", "new", "older"])
                self.assertEqual(out["rows"][0]["steps"], [True, None, None, None, True])
                self.assertEqual(out["rows"][1]["seats"], "12")
                self.assertTrue(out["partial"])
                self.assertIn(type(error).__name__, out["mixpanel_error"])

    def test_earlier_good_steps_for_the_same_site_are_kept(self):
        previous = {"rows": [{"name": "new", "steps": [True, True, True, False, False]},
                             {"name": "older", "steps": [True, None, None, None, False]},  # unknown last time too
                             {"name": "gone", "steps": [True, True, True, True, True]}]}
        out = self.fetch(TimeoutError("timed out"), previous)
        steps = {r["name"]: r["steps"] for r in out["rows"]}
        self.assertEqual(steps["new"], [True, True, True, False, False])
        self.assertEqual(steps["older"], [True, None, None, None, False])
        self.assertEqual(steps["paid"], [True, None, None, None, True])  # paid is never taken from the cache

    def test_a_good_fetch_is_not_partial(self):
        d1 = lambda sql: self.INSTALLS if "NOT LIKE 'backfill%'" in sql else []  # noqa: E731
        out = sites.fetch(d1=d1, mixpanel=lambda s: [], licenses=lambda: self.LICENCES, now=NOW)
        self.assertNotIn("partial", out)
        self.assertEqual(out["funnel"]["now"], [2, 0, 0, 0, 1])


if __name__ == "__main__":
    unittest.main()
