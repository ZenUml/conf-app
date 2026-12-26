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


def forge(*pairs, tracked_since=EARLY, errors=None, confirmed=None):
    return lambda: {"installs": list(pairs), "tracked_since": tracked_since, "errors": errors or {},
                    "confirmed": confirmed or {}}


def lic(host, key=LITE, tier="10 Users", kind="FREE", status="active", cloud=None):
    return {"addonKey": key, "cloudSiteHostname": host, "cloudId": cloud or f"cloud-{host.split('.')[0]}",
            "tier": tier, "licenseType": kind, "status": status}


def run(installs, licences=(), tracked_since=EARLY):
    return sites.build(installs, marketplace.index(list(licences)), TODAY, tracked_since=tracked_since)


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


class BaselineGap(unittest.TestCase):
    """The first Forge read is a baseline, not a wave of new sites: windows before it are unknown, not zero."""
    def test_a_window_that_starts_before_the_baseline_is_unknown(self):
        baseline = dt.datetime(2026, 11, 6, 9, 0, tzinfo=UTC)  # first read today: no window is covered
        out = run([], tracked_since=baseline)
        self.assertEqual(out["funnel"], {"now": [None, None, None, None, None], "before": [None, None, None, None, None]})
        self.assertEqual(out["tracked_since"], "06 NOV")

    def test_this_week_is_known_once_the_baseline_is_older_than_its_first_day(self):
        baseline = dt.datetime(2026, 10, 30, 12, 0, tzinfo=UTC)  # 30 Oct 23:00 Sydney, before 31 Oct 00:00
        out = run([inst("new.atlassian.net", "2026-11-02T00:00:00.000Z")], tracked_since=baseline)
        self.assertEqual(out["funnel"]["now"], [1, None, None, None, 0])
        self.assertEqual(out["funnel"]["before"], [None, None, None, None, None])
        self.assertEqual(out["tracked_since"], "30 OCT")

    def test_no_successful_read_of_some_app_yet_is_unknown(self):
        out = run([], tracked_since=None)
        self.assertEqual(out["funnel"]["now"], [None, None, None, None, None])
        self.assertEqual(out["tracked_since"], "—")

    def test_a_ledger_older_than_the_row_window_drops_the_label(self):
        self.assertNotIn("tracked_since", run([]))

    def test_licence_rows_still_show_during_the_gap(self):
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-05")]
        out = sites.build([], marketplace.index(recs), TODAY,
                          starts=sites.licence_starts(recs, TODAY - dt.timedelta(59), TODAY),
                          tracked_since=dt.datetime(2026, 11, 6, 9, 0, tzinfo=UTC))
        self.assertEqual([r["name"] for r in out["rows"]], ["examplecorp trial"])


class Cohorts(unittest.TestCase):
    def setUp(self):
        self.installs = [inst(f"{n}.atlassian.net", "2026-11-01T00:00:00.000Z") for n in ("alpha", "beta", "gamma", "delta")]
        self.installs.append(inst("old.atlassian.net", "2026-10-26T00:00:00.000Z"))
        self.lic = [lic("alpha.atlassian.net", tier="85 Users", kind="COMMERCIAL"), lic("beta.atlassian.net", tier="9 Users"),
                    lic("gamma.atlassian.net", FULL, "Evaluation", "EVALUATION"),
                    lic("old.atlassian.net", kind="COMMERCIAL", status="inactive")]

    def test_cohort_counts(self):
        out = run(self.installs, licences=self.lic)
        self.assertEqual(out["funnel"]["now"], [4, None, None, None, 1])  # alpha has an active commercial licence
        self.assertEqual(out["funnel"]["before"], [1, None, None, None, 0])  # old: the inactive licence is excluded

    def test_row_fields(self):
        out = run(self.installs, licences=self.lic)
        by = {r["name"]: r for r in out["rows"]}
        self.assertEqual((by["alpha"]["seats"], by["alpha"]["product"]), ("85", "LITE"))
        self.assertEqual((by["gamma"]["product"], by["gamma"]["seats"]), ("LITE", ""))
        self.assertEqual(by["delta"]["product"], "LITE")  # product from the install's app
        self.assertFalse(by["old"]["recent"])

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
        installs = [inst(f"s{i}.atlassian.net", f"2026-11-01T{10 + i:02d}:00:00.000Z") for i in range(9)]
        out = run(installs)
        self.assertEqual([r["name"] for r in out["rows"]], ["s8", "s7", "s6", "s5", "s4", "s3", "s2"])

    def test_list_can_fill_with_older_sites_without_changing_weekly_funnel(self):
        installs = [inst("new.atlassian.net", "2026-11-03T00:00:00.000Z"),
                    inst("old1.atlassian.net", "2026-10-10T00:00:00.000Z"),
                    inst("old2.atlassian.net", "2026-09-20T00:00:00.000Z")]
        out = run(installs)
        self.assertEqual([(r["name"], r["recent"]) for r in out["rows"]],
                         [("new", True), ("old1", False), ("old2", False)])
        self.assertEqual((out["funnel"]["now"][0], out["funnel"]["before"][0]), (1, 0))

    def test_no_installs_gives_zero_counts(self):
        out = run([])
        self.assertEqual(out["funnel"], {"now": [0, None, None, None, 0], "before": [0, None, None, None, 0]})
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
        out = sites.build([newer], marketplace.index(recs), TODAY, starts=self.starts(recs), tracked_since=EARLY)
        self.assertEqual([(r["name"], r["product"], r["recent"]) for r in out["rows"]],
                         [("examplecorp trial", "FULL", True), ("fresh", "LITE", True)])

    def test_licence_row_has_seats_and_confirmed_event(self):
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-03", tier="50 Users")]
        out = sites.build([], marketplace.index(recs), TODAY, starts=self.starts(recs), tracked_since=EARLY)
        row = out["rows"][0]
        self.assertEqual((row["seats"], row["name"]), ("50", "examplecorp trial"))
        self.assertEqual(row["steps"], [None, None, None, None, False])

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
        out = sites.build(installs, marketplace.index(recs), TODAY, starts=self.starts(recs), tracked_since=EARLY)
        self.assertEqual([r["name"] for r in out["rows"]], ["examplecorp trial"])

    def test_install_newer_than_the_trial_keeps_the_install_row(self):
        installs = [inst("examplecorp.atlassian.net", "2026-11-05T00:00:00.000Z")]
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-01")]
        out = sites.build(installs, marketplace.index(recs), TODAY, starts=self.starts(recs), tracked_since=EARLY)
        self.assertEqual([r["name"] for r in out["rows"]], ["examplecorp"])

    def test_old_trial_row_is_not_recent(self):
        recs = [eval_rec("examplecorp.atlassian.net", "2026-10-10")]
        out = sites.build([], marketplace.index(recs), TODAY, starts=self.starts(recs), tracked_since=EARLY)
        self.assertEqual([(r["name"], r["recent"]) for r in out["rows"]], [("examplecorp trial", False)])

    def test_cohort_ignores_licence_starts(self):
        installs = [inst("fresh.atlassian.net", "2026-11-02T00:00:00.000Z")]
        recs = [eval_rec("examplecorp.atlassian.net", "2026-11-05")]
        plain = sites.build(installs, {}, TODAY, tracked_since=EARLY)
        with_trial = sites.build(installs, marketplace.index(recs), TODAY, starts=self.starts(recs), tracked_since=EARLY)
        self.assertEqual(with_trial["funnel"], plain["funnel"])

    def test_fetch_shows_a_trial_on_an_installed_app(self):
        out = sites.fetch(forge=forge(), licenses=lambda: [eval_rec("examplecorp.atlassian.net", "2026-11-05")], now=NOW)
        self.assertEqual([(r["name"], r["product"], r["recent"]) for r in out["rows"]], [("examplecorp trial", "FULL", True)])
        self.assertEqual(out["funnel"]["now"], [0, None, None, None, 0])


class Fetch(unittest.TestCase):
    def test_fetch_wires_runners_and_windows(self):
        out = sites.fetch(forge=forge(seen("new.atlassian.net", "2026-11-02T00:00:00Z", "2026-11-01T00:00:00Z")),
                          licenses=lambda: [lic("new.atlassian.net", tier="12 Users")], now=NOW)
        self.assertEqual(out["funnel"]["now"], [1, None, None, None, 0])
        self.assertEqual(out["rows"], [{"product": "LITE", "name": "new", "place": "", "seats": "12",
                                         "steps": [True, None, None, None, False], "recent": True}])
        self.assertNotIn("partial", out)

    def test_sites_reads_no_d1(self):
        source = Path(sites.__file__).read_text()
        self.assertNotIn("d1_query", source)
        self.assertNotIn("ForgeInstallation", source)

    def test_forge_and_licence_failures_raise(self):
        def boom(*_):
            raise RuntimeError("down")
        with self.assertRaises(RuntimeError):
            sites.fetch(forge=boom, licenses=lambda: [], now=NOW)
        with self.assertRaises(RuntimeError):
            sites.fetch(forge=forge(), licenses=boom, now=NOW)

    def test_one_failed_app_read_marks_the_section_partial(self):
        out = sites.fetch(forge=forge(errors={"asyncapi": "RuntimeError: forge exited 1"}),
                          licenses=lambda: [], now=NOW)
        self.assertTrue(out["partial"])
        self.assertIn("asyncapi", out["install_error"])
        self.assertEqual(out["funnel"]["now"], [None, None, None, None, None])

    def test_an_unmatched_commercial_licence_with_no_hostname_makes_the_count_unknown(self):
        pair = seen("new.atlassian.net", "2026-11-02T00:00:00Z")
        unmatchable = lic("", FULL, kind="COMMERCIAL")
        out = sites.fetch(forge=forge(pair), licenses=lambda: [unmatchable], now=NOW)
        self.assertTrue(out["commercial_incomplete"])
        self.assertEqual(out["funnel"]["now"], [1, None, None, None, None])
        self.assertEqual(out["funnel"]["before"], [0, None, None, None, 0])


def read(*keys, at="2026-11-06T08:00:00Z", fresh=True):
    """One app's last complete read, as forge_installs.observe returns it."""
    return {"at": utc(at), "sites": set(keys), "fresh": fresh}


class DualInstallBadge(unittest.TestCase):
    """B means the last complete Lite read and the last complete Full read both list the site; nothing else proves it.
    Failed, duplicated and incomplete reads: test_dual_badge_kept.py."""
    FULL_EVENT = seen("example-dual.atlassian.net", "2026-11-04T00:00:00Z", "2026-11-03T00:00:00Z", "FULL")

    def fetch(self, *pairs, confirmed, licences=()):
        return sites.fetch(forge=forge(*pairs, confirmed=confirmed), licenses=lambda: list(licences), now=NOW)

    def test_a_full_install_on_a_site_that_still_has_lite_shows_both(self):
        out = self.fetch(self.FULL_EVENT, confirmed={"LITE": read("example-dual"), "FULL": read("example-dual")})
        self.assertEqual([(r["name"], r["product"]) for r in out["rows"]], [("example-dual", "BOTH")])
        self.assertNotIn("kept", out["rows"][0])

    def test_the_older_read_dates_a_kept_b(self):
        out = self.fetch(self.FULL_EVENT, confirmed={"LITE": read("example-dual", at="2026-11-06T05:00:00Z", fresh=False),
                                                     "FULL": read("example-dual")})
        self.assertEqual(out["rows"][0]["confirmed_at"], "2026-11-06T16:00:00+11:00")
        self.assertTrue(out["rows"][0]["kept"])

    def test_only_the_badge_changes(self):
        licences = [lic("example-dual.atlassian.net", FULL, "492 Users", "EVALUATION")]
        one = self.fetch(self.FULL_EVENT, confirmed={"LITE": read(), "FULL": read("example-dual")}, licences=licences)
        both = self.fetch(self.FULL_EVENT, confirmed={"LITE": read("example-dual"), "FULL": read("example-dual")},
                          licences=licences)
        self.assertEqual(one["rows"][0]["product"], "FULL")
        row = both["rows"][0]
        self.assertEqual({**both, "rows": [{k: v for k, v in {**row, "product": "FULL"}.items() if k != "confirmed_at"}]}, one)

    def test_an_uninstalled_or_never_confirmed_side_keeps_the_event_letter(self):
        for name, confirmed in (("lite gone", {"LITE": read(), "FULL": read("example-dual")}),
                                ("lite never read", {"FULL": read("example-dual")}),
                                ("nothing read", {})):
            with self.subTest(name):
                out = self.fetch(self.FULL_EVENT, confirmed=confirmed)
                self.assertEqual([r["product"] for r in out["rows"]], ["FULL"])

    def test_a_licence_for_the_other_app_is_not_an_install(self):
        out = self.fetch(self.FULL_EVENT, confirmed={"LITE": read(), "FULL": read("example-dual")},
                         licences=[lic("example-dual.atlassian.net")])
        self.assertEqual(out["rows"][0]["product"], "FULL")

    def test_an_event_of_another_app_keeps_its_own_letter(self):
        pair = seen("example-dual.atlassian.net", "2026-11-04T00:00:00Z", product="DIAGRAMLY")
        out = self.fetch(pair, confirmed={k: read("example-dual") for k in ("LITE", "FULL", "DIAGRAMLY")})
        self.assertEqual(out["rows"][0]["product"], "DIAGRAMLY")


class MigrationOrReinstall(unittest.TestCase):
    """A pair whose Marketplace licence for the same site and app started more than 7 days before the previous read
    (the earliest moment the install could have appeared) is a migration or reinstall (迁移/重装): not a new
    customer, not in the cohorts, no row."""
    def rec(self, host, start, key=LITE, kind="FREE"):
        return lic(host, key, kind=kind) | {"maintenanceStartDate": start, "latestMaintenanceStartDate": start}

    def fetch(self, pairs, records):
        return sites.fetch(forge=forge(*pairs), licenses=lambda: records, now=NOW)

    def test_old_licence_pairs_leave_the_funnel_and_rows(self):
        pairs = [seen("example-moved.atlassian.net", "2026-11-04T21:00:00Z", "2026-11-03T21:00:00Z"),   # 5 Nov Sydney
                 seen("example-moved-earlier.atlassian.net", "2026-10-26T00:00:00Z", "2026-10-25T00:00:00Z"),
                 seen("example-new.atlassian.net", "2026-11-03T00:00:00Z", "2026-11-02T00:00:00Z"),
                 seen("example-recent.atlassian.net", "2026-11-04T21:00:00Z", "2026-11-03T21:00:00Z")]
        records = [self.rec("example-moved.atlassian.net", "2026-04-10"),
                   self.rec("example-moved-earlier.atlassian.net", "2026-04-10"),
                   self.rec("example-recent.atlassian.net", "2026-11-01")]  # 4 days before first seen: new
        out = self.fetch(pairs, records)
        self.assertEqual(out["funnel"], {"now": [2, None, None, None, 0], "before": [0, None, None, None, 0]})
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
        self.assertEqual([r["name"] for r in inside["rows"]], ["example-gap"])  # dated 20 Oct, its licence start
        self.assertEqual(before["rows"], [])

    def test_earliest_start_of_any_record_and_field_counts(self):
        # a fresh trial (inside 7 days) on a site whose expired licence for the same app started months ago
        pair = seen("example-back.atlassian.net", "2026-11-04T21:00:00Z", "2026-11-03T21:00:00Z", "FULL")
        records = [eval_rec("example-back.atlassian.net", "2026-11-04") | {"maintenanceStartDate": "2026-11-04"},
                   self.rec("example-back.atlassian.net", "2026-03-01", key=FULL, kind="COMMERCIAL") | {"status": "inactive"}]
        got = sites.install_dates([pair], records)
        self.assertTrue(got[0]["migrated"])

    def test_the_install_row_shows_the_new_app_even_with_a_licence_for_another_app(self):
        pairs = [seen("example-grow.atlassian.net", "2026-11-04T21:00:00Z", "2026-11-03T21:00:00Z", "FULL"),
                 seen("example-grow.atlassian.net", "2026-11-04T21:00:00Z", "2026-11-03T21:00:00Z", "LITE")]
        out = self.fetch(pairs, [self.rec("example-grow.atlassian.net", "2026-04-10", key=LITE)])
        self.assertEqual(out["funnel"]["now"][0], 1)  # the Lite pair moved; the new Full app counts the site
        self.assertEqual([(r["name"], r["product"]) for r in out["rows"]], [("example-grow", "FULL")])

    def test_no_licence_behaves_as_before(self):
        got = sites.install_dates([seen("a.atlassian.net", "2026-11-03T21:00:00Z", "2026-11-02T21:00:00Z")], [])
        self.assertFalse(got[0]["migrated"])


class NewCustomersRegression(unittest.TestCase):
    def test_refresh_keeps_the_original_five_steps_when_mixpanel_times_out(self):
        from sources import mpapi

        pairs = [seen(f"example-current-{i}.atlassian.net", "2026-12-18T03:00:00Z") for i in range(4)]
        pairs += [seen(f"example-earlier-{i}.atlassian.net", "2026-12-11T03:00:00Z") for i in range(2)]
        now = dt.datetime(2026, 12, 21, 17, tzinfo=SYDNEY)
        records = [lic("example-current-0.atlassian.net"),
                   lic("example-earlier-0.atlassian.net", FULL, kind="COMMERCIAL", status="inactive")]
        with mock.patch.object(mpapi, "export", side_effect=TimeoutError("The read operation timed out")) as export:
            out = sites.fetch(forge=forge(*pairs), licenses=lambda: records, now=now)
        export.assert_not_called()
        self.assertEqual(out["funnel"], {
            "now": [4, None, None, None, 0],
            "before": [2, None, None, None, 0],
        })
        self.assertNotIn("partial", out)
        self.assertTrue(all(row["steps"] == [True, None, None, None, False] for row in out["rows"]))


class ActivityBackfillRegression(unittest.TestCase):
    def test_snapshot_restores_the_original_windows_and_distinct_sydney_days(self):
        from sources import macro_activity

        today = dt.date(2026, 12, 21)
        snapshot = macro_activity.parse({
            "coverage_start": "2026-12-08",
            "observed_through": "2026-12-21T18:00:00+11:00",
            "sites": {
                "example-recent": {
                    "2026-12-15": ["macro_viewed", "macro_viewed", "macro_save_succeeded"],
                    "2026-12-16": ["macro_save_succeeded"],
                    "2026-12-17": ["macro_create_succeeded"],
                },
                "example-earlier": {"2026-12-15": ["macro_viewed"]},
                "example-quiet": {"2026-12-18": ["macro_save_succeeded", "macro_save_succeeded"]},
            },
        })
        installs = [
            inst("example-recent.atlassian.net", "2026-12-14T13:00:00Z"),
            inst("example-earlier.atlassian.net", "2026-12-13T13:00:00Z"),
            inst("example-quiet.atlassian.net", "2026-12-17T13:00:00Z"),
        ]
        board = sites.build(installs, {}, today, tracked_since=EARLY, activity=snapshot)
        self.assertEqual(board["funnel"], {"now": [2, 1, 1, 1, 0], "before": [1, 0, 0, 0, 0]})
        rows = {row["name"]: row["steps"] for row in board["rows"]}
        self.assertEqual(rows["example-earlier"], [True, True, False, False, False])
        self.assertEqual(rows["example-recent"], [True, True, True, True, False])
        self.assertEqual(rows["example-quiet"], [True, False, False, False, False])

    def test_missing_scope_or_uncovered_days_do_not_become_zeros(self):
        from sources import macro_activity

        snapshot = macro_activity.parse({
            "coverage_start": "2026-12-09",
            "observed_through": "2026-12-21T18:00:00+11:00",
            "sites": {"example-known": {"2026-12-20": ["macro_viewed"]}},
        })
        known = inst("example-known.atlassian.net", "2026-12-19T13:00:00Z")
        unknown = inst("example-unknown.atlassian.net", "2026-12-19T13:00:00Z")
        board = sites.build([known, unknown], {}, dt.date(2026, 12, 22), tracked_since=EARLY, activity=snapshot)
        self.assertEqual(board["funnel"]["now"][1:4], [None, None, None])
        self.assertEqual(board["rows"][0]["steps"][1:4], [None, None, None])
        self.assertEqual(board["rows"][1]["steps"][1:4], [True, None, None])
        self.assertEqual(snapshot.steps("example-known", dt.date(2026, 12, 8), dt.date(2026, 12, 14)),
                         [None, None, None])


if __name__ == "__main__":
    unittest.main()
