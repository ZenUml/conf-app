"""Synthetic data only: no real sites or licences."""
import datetime as dt
import unittest

import paid_prompts as p

NOW = dt.datetime(2027, 1, 20, 12, 0, tzinfo=dt.timezone.utc)
CID = "00000000-0000-4000-8000-00000000000%d"


def licence(n, site, start="2027-01-01", status="active", kind="COMMERCIAL"):
    return {"cloudId": CID % n, "cloudSiteHostname": site + ".atlassian.net", "status": status,
            "licenseType": kind, "maintenanceStartDate": start}


def shown(site, when, user="u1", version="v2027.01.100000-lite", name="paywall_banner_shown"):
    t = int(dt.datetime.fromisoformat(when + "+00:00").timestamp() * 1000)
    return {"n": name, "t": t, "d": user, "p": {"client_domain": site, "app_version": version, "product_type": "lite"}}


def snapshot(*ids, age_h=10):
    return {"checkedAt": int((NOW.timestamp() - age_h * 3600) * 1000), "cloudIds": [CID % i for i in ids]}


def run(licences, rows, snap):
    return p.evaluate(licences, rows, snap, NOW)


class PromptsOnPaidSites(unittest.TestCase):
    def test_paid_and_trial_sites_that_saw_a_prompt_are_listed(self):
        r = run([licence(1, "paid-co"), licence(2, "trial-co", kind="EVALUATION")],
                [shown("paid-co", "2027-01-19T01:00:00"), shown("paid-co", "2027-01-19T02:00:00", "u2"),
                 shown("trial-co", "2027-01-19T03:00:00", name="paywall_triggered")], snapshot(1, 2))
        self.assertEqual([(s["site"], s["events"], s["users"]) for s in r["sites"]],
                         [("paid-co", 2, 2), ("trial-co", 1, 1)])

    def test_unpaid_and_inactive_sites_are_not_listed(self):
        r = run([licence(1, "old-co", status="inactive"), licence(2, "free-co", kind="LEGACY_FREE"),
                 licence(3, "other-paid-co")],
                [shown(s, "2027-01-19T01:00:00") for s in ("old-co", "free-co", "lite-co")], snapshot(3))
        self.assertEqual(r["sites"], [])

    def test_prompts_in_the_first_day_of_a_licence_are_not_listed(self):
        rows = [shown("new-co", "2027-01-19T23:00:00")]
        self.assertEqual(run([licence(1, "new-co", start="2027-01-19")], rows, snapshot(1))["sites"], [])

    def test_duplicate_export_rows_count_once(self):
        row = shown("paid-co", "2027-01-19T01:00:00")
        self.assertEqual(run([licence(1, "paid-co")], [row, dict(row)], snapshot(1))["sites"][0]["events"], 1)

    def test_old_pages_are_ignored_only_in_the_week_after_the_fix(self):
        old = "v2026.12.122052-lite"
        lic = [licence(1, "paid-co", start="2026-12-01")]
        during = run(lic, [shown("paid-co", "2026-12-24T01:00:00", version=old)], snapshot(1))
        self.assertEqual((during["sites"], len(during["stale_page_sites"])), ([], 1))
        for when in ("2026-12-22T01:00:00", "2027-01-19T01:00:00"):  # before the fix, long after it
            self.assertEqual(len(run(lic, [shown("paid-co", when, version=old)], snapshot(1))["sites"]), 1, when)


class SnapshotHealth(unittest.TestCase):
    def test_a_licensed_site_missing_from_the_list_is_reported_without_any_prompt(self):
        r = run([licence(1, "paid-co"), licence(2, "missed-co")], [], snapshot(1))
        self.assertEqual([g["site"] for g in r["missing_from_snapshot"]], ["missed-co"])

    def test_a_licence_younger_than_two_days_is_not_missing_yet(self):
        r = run([licence(1, "new-co", start="2027-01-19")], [], snapshot())
        self.assertEqual(r["missing_from_snapshot"], [])

    def test_stale_or_absent_list_is_a_problem(self):
        lic = [licence(1, "paid-co")]
        self.assertEqual(run(lic, [], snapshot(1, age_h=31))["problems"], ["snapshot_stale"])
        self.assertEqual(run(lic, [], None)["problems"], ["snapshot_unreadable"])
        self.assertEqual(run(lic, [], snapshot(1))["problems"], [])

    def test_an_empty_licence_export_is_an_error_not_a_clean_result(self):
        with self.assertRaises(p.PaidCheckError):
            run([], [], snapshot())


class ReportOnce(unittest.TestCase):
    def test_a_site_is_reported_once_a_week(self):
        r = run([licence(1, "paid-co")], [shown("paid-co", "2027-01-19T01:00:00")], snapshot(1))
        new, reported = p.new_findings(r, {}, NOW)
        self.assertEqual(new, ["site:paid-co"])
        again, reported = p.new_findings(r, reported, NOW + dt.timedelta(hours=8))
        self.assertEqual(again, [])
        later, _ = p.new_findings(r, reported, NOW + dt.timedelta(days=8))
        self.assertEqual(later, ["site:paid-co"])


class ScheduledStep(unittest.TestCase):
    def test_one_failed_run_is_quiet_and_a_second_is_a_finding_once(self):
        def broken(*_):
            raise p.PaidCheckError("export down")
        state, seen = {}, []
        for hours in (0, 8, 16):
            _, new = p.scheduled_step(state, 8, NOW + dt.timedelta(hours=hours), collect=broken)
            seen.append(new)
        self.assertEqual(seen, [[], ["paid_check_failed"], []])

    def test_looks_back_at_least_two_days_and_records_what_it_reported(self):
        asked = []
        def ok(since_ms, until_ms, now):
            asked.append((until_ms - since_ms) / p.HOUR_MS)
            return run([licence(1, "paid-co")], [shown("paid-co", "2027-01-19T01:00:00")], snapshot(1))
        state = {"paid_failures": 1}
        _, new = p.scheduled_step(state, 8, NOW, collect=ok)
        self.assertEqual((asked, new, state["paid_failures"]), ([48], ["site:paid-co"], 0))


if __name__ == "__main__":
    unittest.main()
