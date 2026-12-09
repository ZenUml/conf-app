import datetime as dt
import unittest
from pathlib import Path
from unittest import mock

from sources import marketplace, sites

SYDNEY = sites.SYDNEY
NOW = dt.datetime(2026, 11, 6, 20, 0, tzinfo=SYDNEY)
TODAY = NOW.date()  # this window 31 Oct..6 Nov, before 24..30 Oct (Sydney days)
LITE, FULL = "com.zenuml.confluence-addon-lite", "com.zenuml.confluence-addon"
UTC = dt.timezone.utc
EARLY = dt.datetime(2026, 6, 1, tzinfo=UTC)  # ledger baseline long before every window: all windows known


def utc(stamp):
    return dt.datetime.fromisoformat(stamp.replace("Z", "+00:00"))


def inst(host, at, product="LITE"):
    """A new (site, app) pair with its install time, as install_dates returns it."""
    return {"site": marketplace.site_key(host), "product": product, "at": utc(at)}


def seen(host, first_seen, after=None, product="LITE"):
    """A new pair as forge_installs.observe returns it."""
    return {"site": marketplace.site_key(host), "product": product, "first_seen": utc(first_seen),
            "after": utc(after) if after else None}


def forge(*pairs, tracked_since=EARLY, errors=None):
    return lambda: {"installs": list(pairs), "tracked_since": tracked_since, "errors": errors or {}}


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


def run(installs, mp=(), licences=(), tracked_since=EARLY):
    return sites.build(installs, lambda domains: list(mp), marketplace.index(list(licences)), TODAY,
                       tracked_since=tracked_since)


class NewSites(unittest.TestCase):
    def cohorts(self, installs):
        windows = {"now": (TODAY - dt.timedelta(6), TODAY), "before": (TODAY - dt.timedelta(13), TODAY - dt.timedelta(7))}
        return sites.new_sites(installs, windows)

    def test_window_edges_use_sydney_days(self):
        c = self.cohorts([
            inst("edge-in.atlassian.net", "2026-10-30T13:00:00.000Z"),    # 31 Oct 00:00 Sydney: this week
            inst("edge-out.atlassian.net", "2026-10-30T12:59:00.000Z"),   # 30 Oct 23:59 Sydney: week before
            inst("early.atlassian.net", "2026-10-23T13:30:00.000Z"),      # 24 Oct 00:30 Sydney: week before
        ])
        self.assertEqual(sorted(c["now"]), ["edge-in"])
        self.assertEqual(sorted(c["before"]), ["early", "edge-out"])

    def test_a_new_app_on_a_known_site_is_new(self):
        c = self.cohorts([inst("grow.atlassian.net", "2026-11-02T00:00:00.000Z", "FULL")])
        self.assertEqual(c["now"], {"grow": "FULL"})

    def test_internal_sites_are_dropped(self):
        c = self.cohorts([inst("zenuml-test.atlassian.net", "2026-11-02T00:00:00.000Z"),
                          inst("lite-stg-1.atlassian.net", "2026-11-02T00:00:00.000Z"),
                          inst("real.atlassian.net", "2026-11-02T00:00:00.000Z")])
        self.assertEqual(list(c["now"]), ["real"])

    def test_site_counted_once_with_earliest_install(self):
        c = self.cohorts([inst("two.atlassian.net", "2026-11-03T00:00:00.000Z", "FULL"),
                          inst("two.atlassian.net", "2026-11-02T00:00:00.000Z", "LITE")])
        self.assertEqual(c["now"], {"two": "LITE"})


class InstallDates(unittest.TestCase):
    """The CLI has no install date: a pair is dated by the read that first saw it, or by its Marketplace trial or
    first-purchase start when that falls between the previous read and that read."""
    def test_without_a_licence_start_the_first_seen_time_is_the_date(self):
        got = sites.install_dates([seen("a.atlassian.net", "2026-11-03T21:00:00Z", "2026-11-02T21:00:00Z")], [])
        self.assertEqual(got[0]["at"], utc("2026-11-03T21:00:00Z"))

    def test_a_trial_start_between_the_two_reads_dates_the_install(self):
        recs = [lic("a.atlassian.net", FULL, kind="EVALUATION") | {"latestEvaluationStartDate": "2026-11-02"}]
        got = sites.install_dates([seen("a.atlassian.net", "2026-11-04T21:00:00Z", "2026-10-31T21:00:00Z", "FULL")], recs)
        self.assertEqual(got[0]["at"], dt.datetime(2026, 11, 2, tzinfo=SYDNEY))

    def test_a_start_outside_the_interval_or_of_another_app_is_ignored(self):
        recs = [lic("a.atlassian.net", FULL, kind="EVALUATION") | {"latestEvaluationStartDate": "2026-10-01"},
                lic("a.atlassian.net", LITE, kind="COMMERCIAL") | {"maintenanceStartDate": "2026-11-02"}]
        got = sites.install_dates([seen("a.atlassian.net", "2026-11-04T21:00:00Z", "2026-10-31T21:00:00Z", "FULL")], recs)
        self.assertEqual(got[0]["at"], utc("2026-11-04T21:00:00Z"))


class RowStepsStartAtTheInstallInterval(unittest.TestCase):
    def test_a_view_on_the_install_day_before_the_daily_read_counts(self):
        # installed and opened on 3 Nov after the 3 Nov 08:00 read; first seen by the 4 Nov 08:00 read (Sydney)
        pair = seen("example-late.atlassian.net", "2026-11-03T21:00:00Z", "2026-11-02T21:00:00Z")
        out = sites.fetch(forge=forge(pair), mixpanel=lambda s: events("example-late", macro_viewed=["2026-11-03T02:00"]),
                          licenses=lambda: [], now=NOW)
        self.assertEqual(out["rows"][0]["steps"][:2], [True, True])


class BaselineGap(unittest.TestCase):
    """The first Forge read is a baseline, not a wave of new sites: windows before it are unknown, not zero."""
    def test_a_window_that_starts_before_the_baseline_is_unknown(self):
        baseline = dt.datetime(2026, 11, 6, 9, 0, tzinfo=UTC)  # first read today: no window is covered
        out = run([], tracked_since=baseline)
        self.assertEqual(out["funnel"], {"now": [None] * 5, "before": [None] * 5})
        self.assertEqual(out["tracked_since"], "06 NOV")

    def test_this_week_is_known_once_the_baseline_is_older_than_its_first_day(self):
        baseline = dt.datetime(2026, 10, 30, 12, 0, tzinfo=UTC)  # 30 Oct 23:00 Sydney, before 31 Oct 00:00
        out = run([inst("new.atlassian.net", "2026-11-02T00:00:00.000Z")], tracked_since=baseline)
        self.assertEqual(out["funnel"]["now"], [1, 0, 0, 0, 0])
        self.assertEqual(out["funnel"]["before"], [None] * 5)
        self.assertEqual(out["tracked_since"], "30 OCT")

    def test_no_successful_read_of_some_app_yet_is_unknown(self):
        out = run([], tracked_since=None)
        self.assertEqual(out["funnel"]["now"], [None] * 5)
        self.assertEqual(out["tracked_since"], "—")

    def test_a_ledger_older_than_the_row_window_drops_the_label(self):
        self.assertNotIn("tracked_since", run([]))

    def test_licence_rows_still_show_during_the_gap(self):
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-05")]
        out = sites.build([], lambda d: [], marketplace.index(recs), TODAY,
                          starts=sites.licence_starts(recs, TODAY - dt.timedelta(59), TODAY),
                          tracked_since=dt.datetime(2026, 11, 6, 9, 0, tzinfo=UTC))
        self.assertEqual([r["name"] for r in out["rows"]], ["examplecorp trial"])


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
        out = sites.build([], mock.Mock(side_effect=AssertionError("must not query")), {}, TODAY, tracked_since=EARLY)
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

    def starts(self, records):
        return sites.licence_starts(records, self.FIRST, self.LAST)

    def test_trial_on_installed_app_appears_first_and_recent(self):
        newer = inst("fresh.atlassian.net", "2026-11-02T00:00:00.000Z")
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-05")]
        out = sites.build([newer], lambda d: [], marketplace.index(recs), TODAY, starts=self.starts(recs), tracked_since=EARLY)
        self.assertEqual([(r["name"], r["product"], r["recent"]) for r in out["rows"]],
                         [("examplecorp trial", "FULL", True), ("fresh", "LITE", True)])

    def test_licence_row_has_place_seats_and_steps(self):
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-03", tier="50 Users")]
        mp = events("examplecorp", macro_viewed=["2026-11-04T01:00"]) + events("examplecorp", macro_viewed=["2026-11-02T01:00"])
        out = sites.build([], lambda d: mp, marketplace.index(recs), TODAY, starts=self.starts(recs), tracked_since=EARLY)
        row = out["rows"][0]
        self.assertEqual((row["seats"], row["steps"]), ("50", [True, True, False, False, False]))  # the 2 Nov view is before the trial

    def test_licence_site_is_sent_to_mixpanel(self):
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-05")]
        seen = []
        sites.build([], lambda d: seen.append(d) or [], marketplace.index(recs), TODAY, starts=self.starts(recs), tracked_since=EARLY)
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
        out = sites.build(installs, lambda d: [], marketplace.index(recs), TODAY, starts=self.starts(recs), tracked_since=EARLY)
        self.assertEqual([r["name"] for r in out["rows"]], ["examplecorp trial"])

    def test_install_newer_than_the_trial_keeps_the_install_row(self):
        installs = [inst("examplecorp.atlassian.net", "2026-11-05T00:00:00.000Z")]
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-01")]
        out = sites.build(installs, lambda d: [], marketplace.index(recs), TODAY, starts=self.starts(recs), tracked_since=EARLY)
        self.assertEqual([r["name"] for r in out["rows"]], ["examplecorp"])

    def test_old_trial_row_is_not_recent(self):
        recs = [eval_rec("examplecorp.atlassian.net", "2026-10-10")]
        out = sites.build([], lambda d: [], marketplace.index(recs), TODAY, starts=self.starts(recs), tracked_since=EARLY)
        self.assertEqual([(r["name"], r["recent"]) for r in out["rows"]], [("examplecorp trial", False)])

    def test_funnel_ignores_licence_starts(self):
        installs = [inst("fresh.atlassian.net", "2026-11-02T00:00:00.000Z")]
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-05")]
        plain = sites.build(installs, lambda d: [], {}, TODAY, tracked_since=EARLY)
        with_trial = sites.build(installs, lambda d: [], marketplace.index(recs), TODAY, starts=self.starts(recs), tracked_since=EARLY)
        self.assertEqual(with_trial["funnel"], plain["funnel"])

    def test_fetch_shows_a_trial_on_an_installed_app(self):
        out = sites.fetch(forge=forge(), mixpanel=lambda s: [], licenses=lambda: [eval_rec("examplecorp.atlassian.net", "2026-11-05")], now=NOW)
        self.assertEqual([(r["name"], r["product"], r["recent"]) for r in out["rows"]], [("examplecorp trial", "FULL", True)])
        self.assertEqual(out["funnel"]["now"], [0] * 5)


class Fetch(unittest.TestCase):
    def test_fetch_wires_runners_and_windows(self):
        scripts = []
        out = sites.fetch(forge=forge(seen("new.atlassian.net", "2026-11-02T00:00:00Z", "2026-11-01T00:00:00Z")),
                          mixpanel=lambda s: scripts.append(s) or events("new", macro_viewed=["2026-11-03T01:00"]),
                          licenses=lambda: [lic("new.atlassian.net", tier="12 Users")], now=NOW)
        self.assertEqual(out["funnel"]["now"], [1, 1, 0, 0, 0])
        self.assertEqual(out["rows"], [{"product": "LITE", "name": "new", "place": "", "seats": "12", "steps": [True, True, False, False, False], "recent": True}])
        self.assertNotIn("partial", out)
        self.assertEqual(len(scripts), 1)
        self.assertIn('["new"]', scripts[0]["where"])
        self.assertEqual(scripts[0]["events"], list(sites.EVENTS))
        self.assertEqual((scripts[0]["from_date"], scripts[0]["to_date"]), ("2026-09-07", "2026-11-06"))  # UTC days, to_date = the UTC date

    def test_sites_reads_no_d1(self):
        source = Path(sites.__file__).read_text()
        self.assertNotIn("d1_query", source)
        self.assertNotIn("ForgeInstallation", source)

    def test_forge_and_licence_failures_raise(self):
        def boom(*_):
            raise RuntimeError("down")
        with self.assertRaises(RuntimeError):
            sites.fetch(forge=boom, mixpanel=lambda s: [], licenses=lambda: [], now=NOW)
        with self.assertRaises(RuntimeError):
            sites.fetch(forge=forge(), mixpanel=lambda s: [], licenses=boom, now=NOW)

    def test_one_failed_app_read_marks_the_section_partial(self):
        out = sites.fetch(forge=forge(errors={"asyncapi": "RuntimeError: forge exited 1"}), mixpanel=lambda s: [],
                          licenses=lambda: [], now=NOW)
        self.assertTrue(out["partial"])
        self.assertIn("asyncapi", out["install_error"])

    def test_unsafe_site_key_is_refused_in_the_query(self):
        with self.assertRaises(ValueError):
            sites.query(['x"]) or true or ("'], TODAY, TODAY, NOW)

    def test_fetch_early_in_the_sydney_day_asks_for_utc_today_at_most(self):
        early = dt.datetime(2026, 12, 7, 8, 0, tzinfo=SYDNEY)  # 6 Dec 21:00 UTC; Mixpanel's today is 6 Dec
        specs = []
        sites.fetch(forge=forge(seen("new.atlassian.net", "2026-12-06T20:00:00Z", "2026-12-05T20:00:00Z")), mixpanel=lambda s: specs.append(s) or [], licenses=lambda: [], now=early)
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


class MigrationOrReinstall(unittest.TestCase):
    """A pair whose Marketplace licence for the same site and app started more than 7 days before the previous read
    (the earliest moment the install could have appeared) is a migration or reinstall (迁移/重装): not a new
    customer, not in the funnel, no row."""
    def rec(self, host, start, key=LITE, kind="FREE"):
        return lic(host, key, kind=kind) | {"maintenanceStartDate": start, "latestMaintenanceStartDate": start}

    def fetch(self, pairs, records):
        return sites.fetch(forge=forge(*pairs), mixpanel=lambda s: [], licenses=lambda: records, now=NOW)

    def test_old_licence_pairs_leave_the_funnel_and_rows(self):
        pairs = [seen("example-moved.atlassian.net", "2026-11-04T21:00:00Z", "2026-11-03T21:00:00Z"),   # 5 Nov Sydney
                 seen("example-moved-earlier.atlassian.net", "2026-10-26T00:00:00Z", "2026-10-25T00:00:00Z"),
                 seen("example-new.atlassian.net", "2026-11-03T00:00:00Z", "2026-11-02T00:00:00Z"),
                 seen("example-recent.atlassian.net", "2026-11-04T21:00:00Z", "2026-11-03T21:00:00Z")]
        records = [self.rec("example-moved.atlassian.net", "2026-04-10"),
                   self.rec("example-moved-earlier.atlassian.net", "2026-04-10"),
                   self.rec("example-recent.atlassian.net", "2026-11-01")]  # 4 days before first seen: new
        out = self.fetch(pairs, records)
        self.assertEqual(out["funnel"], {"now": [2, 0, 0, 0, 0], "before": [0, 0, 0, 0, 0]})
        self.assertEqual(sorted(r["name"] for r in out["rows"]), ["example-new", "example-recent"])

    def test_boundary_is_more_than_7_sydney_days_before_the_previous_read(self):
        pair = seen("example-edge.atlassian.net", "2026-11-04T21:00:00Z", "2026-11-04T20:00:00Z")  # both 5 Nov Sydney
        seven = self.fetch([pair], [self.rec("example-edge.atlassian.net", "2026-10-29")])
        eight = self.fetch([pair], [self.rec("example-edge.atlassian.net", "2026-10-28")])
        self.assertEqual(seven["funnel"]["now"][0], 1)
        self.assertEqual(eight["funnel"]["now"][0], 0)
        self.assertEqual(eight["rows"], [])

    def test_a_licence_started_inside_a_long_read_gap_is_not_a_migration(self):
        # previous read 1 Oct, first seen 5 Nov: the install can have happened any day in between
        pair = seen("example-gap.atlassian.net", "2026-11-04T21:00:00Z", "2026-09-30T21:00:00Z")
        inside = self.fetch([pair], [self.rec("example-gap.atlassian.net", "2026-10-20")])
        before = self.fetch([pair], [self.rec("example-gap.atlassian.net", "2026-09-20")])
        self.assertEqual(inside["funnel"]["now"][0], 1)
        self.assertEqual([r["name"] for r in inside["rows"]], ["example-gap"])
        self.assertEqual(before["funnel"]["now"][0], 0)

    def test_earliest_start_of_any_record_and_field_counts(self):
        # a fresh trial (inside 7 days) on a site whose expired licence for the same app started months ago
        pair = seen("example-back.atlassian.net", "2026-11-04T21:00:00Z", "2026-11-03T21:00:00Z", "FULL")
        records = [eval_rec("example-back.atlassian.net", "2026-11-04") | {"maintenanceStartDate": "2026-11-04"},
                   self.rec("example-back.atlassian.net", "2026-03-01", key=FULL, kind="COMMERCIAL") | {"status": "inactive"}]
        got = sites.install_dates([pair], records)
        self.assertTrue(got[0]["migrated"])

    def test_a_licence_of_another_app_does_not_make_a_migration(self):
        pairs = [seen("example-grow.atlassian.net", "2026-11-04T21:00:00Z", "2026-11-03T21:00:00Z", "FULL"),
                 seen("example-grow.atlassian.net", "2026-11-04T21:00:00Z", "2026-11-03T21:00:00Z", "LITE")]
        out = self.fetch(pairs, [self.rec("example-grow.atlassian.net", "2026-04-10", key=LITE)])
        self.assertEqual(out["funnel"]["now"][0], 1)  # the Lite pair moved; the new Full app counts the site
        self.assertEqual([(r["name"], r["product"]) for r in out["rows"]], [("example-grow", "LITE")])

    def test_no_licence_behaves_as_before(self):
        got = sites.install_dates([seen("a.atlassian.net", "2026-11-03T21:00:00Z", "2026-11-02T21:00:00Z")], [])
        self.assertFalse(got[0]["migrated"])


class MixpanelDown(unittest.TestCase):
    """The site list comes from the Forge CLI and the licence export; Mixpanel only gives Opened, Created and Active 3d+.
    When the Mixpanel call fails, those three steps are unknown (None, not zero) and the rest still shows."""
    INSTALLS = [seen("new.atlassian.net", "2026-11-02T00:00:00Z", "2026-11-01T00:00:00Z"),
                seen("example-paid.atlassian.net", "2026-11-03T00:00:00Z", "2026-11-02T00:00:00Z"),
                seen("example-older.atlassian.net", "2026-10-26T00:00:00Z", "2026-10-25T00:00:00Z")]
    LICENCES = [lic("new.atlassian.net", tier="12 Users"), lic("example-paid.atlassian.net", kind="COMMERCIAL")]

    def fetch(self, error, previous=None):
        def mixpanel(_):
            raise error
        return sites.fetch(forge=forge(*self.INSTALLS), mixpanel=mixpanel, licenses=lambda: self.LICENCES, now=NOW,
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
                self.assertEqual([r["name"] for r in out["rows"]], ["example-paid", "new", "example-older"])
                self.assertEqual(out["rows"][0]["steps"], [True, None, None, None, True])
                self.assertEqual(out["rows"][1]["seats"], "12")
                self.assertTrue(out["partial"])
                self.assertIn(type(error).__name__, out["mixpanel_error"])

    def test_earlier_good_steps_for_the_same_site_are_kept(self):
        previous = {"rows": [{"name": "new", "steps": [True, True, True, False, False]},
                             {"name": "example-older", "steps": [True, None, None, None, False]},  # unknown last time too
                             {"name": "gone", "steps": [True, True, True, True, True]}]}
        out = self.fetch(TimeoutError("timed out"), previous)
        steps = {r["name"]: r["steps"] for r in out["rows"]}
        self.assertEqual(steps["new"], [True, True, True, False, False])
        self.assertEqual(steps["example-older"], [True, None, None, None, False])
        self.assertEqual(steps["example-paid"], [True, None, None, None, True])  # paid is never taken from the cache

    def test_a_good_fetch_is_not_partial(self):
        out = sites.fetch(forge=forge(*self.INSTALLS), mixpanel=lambda s: [], licenses=lambda: self.LICENCES, now=NOW)
        self.assertNotIn("partial", out)
        self.assertEqual(out["funnel"]["now"], [2, 0, 0, 0, 1])


if __name__ == "__main__":
    unittest.main()
