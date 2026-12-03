import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import editor_share as es  # noqa: E402


class SegmentTest(unittest.TestCase):
    def test_boundaries(self):
        self.assertEqual(es.segment(0.20, 0.60), "A")
        self.assertEqual(es.segment(0.199, 0.60), "B")
        self.assertEqual(es.segment(0.20, 0.599), "B")
        self.assertEqual(es.segment(0.0, 0.50), "B")
        self.assertEqual(es.segment(0.10, 0.499), "C")
        self.assertEqual(es.segment(0.099, 0.499), "D")


class AggregateTest(unittest.TestCase):
    def test_site(self):
        flags = {
            "u1": {"created", "saved", "created_w"},
            "u2": {"saved"},
            "u3": {"viewed"},
            "u4": {"other"},
            "x": {"created"},  # not an editor of this site
        }
        o = es.aggregate_site("example-tenant", {"u1", "u2", "u3", "u4", "u5"}, flags)
        self.assertEqual((o["editors"], o["created"], o["adopters"], o["loaded"]), (5, 1, 2, 3))
        self.assertEqual((o["any"], o["none"], o["active"], o["gap"]), (4, 1, 1, 1))
        self.assertAlmostEqual(o["adoption"], 0.4)
        self.assertAlmostEqual(o["exposure"], 0.6)
        self.assertEqual(o["segment"], "A")

    def test_fold_rows(self):
        rows = [{"key": ["u1", "create", 1], "value": 2}, {"key": ["u1", "view", 0], "value": 1},
                {"key": ["u2", "save", 0], "value": 1}, {"key": ["u3", "weird", 1], "value": 1}]
        f = es.fold_rows(rows)
        self.assertEqual(f["u1"], {"created", "created_w", "viewed"})
        self.assertEqual(f["u2"], {"saved"})
        self.assertEqual(f["u3"], {"other"})

    def test_d1_quality(self):
        flags = {}
        o = es.aggregate_site("s", {"a", "b"}, flags, {"a", "m1", "m2", "m3", "m4"})
        self.assertEqual((o["win_savers"], o["win_missing"]), (5, 4))
        self.assertTrue(o["d1_flag"])


    def test_window_authors_missing_from_d1_count_as_active_editors(self):
        # D1 page_updated can miss every author of a site (2026-12-03: all 17
        # window savers of one Full site had no page_updated row). They edited
        # pages in the window, so they are editors and active.
        flags = {"a": {"viewed"}, "m1": {"saved", "saved_w"}}
        o = es.aggregate_site("s", {"a", "b"}, flags, {"m1", "m2"})
        self.assertEqual((o["editors"], o["d1_editors"]), (4, 2))
        self.assertEqual((o["active"], o["adopters"]), (2, 2))
        self.assertAlmostEqual(o["active_share"], 0.5)
        self.assertEqual((o["win_savers"], o["win_missing"]), (2, 2))


class FlagTest(unittest.TestCase):
    def test_rule(self):
        self.assertFalse(es.d1_flag(4, 4))      # fewer than 5 savers
        self.assertTrue(es.d1_flag(5, 2))       # 0.4 > 0.3
        self.assertFalse(es.d1_flag(10, 3))     # exactly 0.3 is not over
        self.assertTrue(es.d1_flag(10, 4))


class InternalTest(unittest.TestCase):
    def test_filter(self):
        for s in ("zenuml", "lite-stg", "whimet6", "whimet-x.atlassian.net", "diagramly.atlassian.net"):
            self.assertTrue(es.is_internal(s), s)
        for s in ("example-tenant", "zenuml-customer", "example-tenant.atlassian.net"):
            self.assertFalse(es.is_internal(s), s)


class LicenceTest(unittest.TestCase):
    def app(self, n, state="PAID", users=10):
        return {"app": n, "state": state, "users": users, "status": "active"}

    def test_normal(self):
        w = {"apps": [self.app("Lite", "FREE", 5), self.app("Full", "PAID", 50),
                      {"app": "Old", "state": "PAID", "users": 999, "status": "cancelled"}]}
        self.assertEqual(es.licence_summary(w), (50, "Full:PAID;Lite:FREE"))

    def test_none(self):
        self.assertEqual(es.licence_summary({"apps": []}), (None, "none"))

    def test_unmatched(self):
        w = {"apps": [self.app(f"A{i}") for i in range(7)]}
        self.assertEqual(es.licence_summary(w), (None, "unmatched"))

    def test_active_evaluation_beats_legacy_paid_history(self):
        # Two Full rows on one cloudId: an active evaluation and an expired legacy
        # commercial licence. whois gives both state LAPSED (they share one
        # transaction aggregate), so the label must come from the raw fields.
        w = {"apps": [
            {"app": "Full", "status": "active", "licenseType": "EVALUATION", "state": "LAPSED",
             "users": None, "mEnd": "2026-12-24"},
            {"app": "Full", "status": "inactive", "licenseType": "COMMERCIAL", "state": "LAPSED",
             "users": 1000, "mEnd": "2023-11-23"}]}
        self.assertEqual(es.licence_summary(w, today="2026-12-03"), (None, "Full:EVAL→2026-12-24"))

    def test_expired_full_and_active_lite_both_shown(self):
        w = {"apps": [
            {"app": "Lite", "status": "active", "licenseType": "FREE", "state": "FREE",
             "users": 669, "mEnd": None},
            {"app": "Full", "status": "inactive", "licenseType": "COMMERCIAL", "state": "COMMERCIAL_$0",
             "users": 800, "mEnd": "2026-10-14"}]}
        self.assertEqual(es.licence_summary(w, today="2026-12-03"),
                         (669, "Full:EXPIRED 2026-10-14;Lite:FREE"))

    def test_rows_of_other_hosts_dropped(self):
        # whois matches the slug as text, so example-tenant also returns
        # example-tenant-sandbox rows. Only the exact host counts.
        w = {"apps": [
            {"app": "Lite", "status": "active", "licenseType": "FREE", "users": 50,
             "cloudId": "c1", "host": "example-tenant.atlassian.net"},
            {"app": "Full", "status": "active", "licenseType": "EVALUATION", "users": 10,
             "cloudId": "c2", "host": "example-tenant-sandbox.atlassian.net", "mEnd": "2026-12-31"}]}
        self.assertEqual(es.licence_summary(w, today="2026-12-03", site="example-tenant"), (50, "Lite:FREE"))
        self.assertEqual(es.licence_summary(w, today="2026-12-03"), (None, "ambiguous"))

    def test_legacy_free_is_lapsed_not_free_or_paid(self):
        # docs/marketplace/legacy-free.md: an ended paid subscription whose app
        # stayed installed. whois may call it PAID from old transactions.
        w = {"apps": [{"app": "Full", "status": "active", "licenseType": "LEGACY_FREE",
                       "state": "PAID", "users": 662, "mEnd": None}]}
        self.assertEqual(es.licence_summary(w, today="2026-12-03"), (662, "Full:LAPSED-LEGACY_FREE"))

    def test_evaluation_past_end(self):
        w = {"apps": [{"app": "Full", "status": "active", "licenseType": "EVALUATION",
                       "state": "TRIAL", "users": 10, "mEnd": "2026-11-01"}]}
        self.assertEqual(es.licence_summary(w, today="2026-12-03"), (10, "Full:EVAL-ENDED 2026-11-01"))


class SortTest(unittest.TestCase):
    def test_segment_then_adopters(self):
        s = [{"segment": "B", "adopters": 9, "gap": 0, "adoption": 0, "editors": 0},
             {"segment": "A", "adopters": 1, "gap": 0, "adoption": 0, "editors": 0},
             {"segment": "A", "adopters": 5, "gap": 0, "adoption": 0, "editors": 0}]
        self.assertEqual([o["adopters"] for o in es.sort_sites(s, "adopters")], [5, 1, 9])


class ActivityTest(unittest.TestCase):
    def test_windows(self):
        self.assertEqual(es.activity_windows("2026-12-03", 30), ("2026-10-05", "2026-11-04", "2026-12-03"))

    def test_week_start(self):
        self.assertEqual(es.week_start("2026-12-03"), "2026-11-30")   # Wednesday
        self.assertEqual(es.week_start("2026-11-30"), "2026-11-30")   # Monday

    def test_trend(self):
        self.assertEqual(es.trend(13, 8), "+62%")
        self.assertEqual(es.trend(1, 0), "new")
        self.assertEqual(es.trend(0, 0), "-")

    def test_fold(self):
        rows = [
            {"key": ["macro_viewed", "full", "cur", "2026-11-30", "u1"], "value": [3, 12.0]},
            {"key": ["macro_viewed", "lite", "cur", "2026-11-30", "u1"], "value": [1, 1.0]},
            {"key": ["macro_viewed", "lite", "cur", "2026-11-23", "u2"], "value": [2, 2.0]},
            {"key": ["macro_viewed", "full", "prev", "2026-10-19", "u3"], "value": [1, 1.0]},
            {"key": ["macro_save_succeeded", "full", "cur", "2026-11-30", "unknown_user_account_id"],
             "value": [5, 5.0]},
            {"key": ["some_other_event", "full", "cur", "2026-11-30", "u1"], "value": [1, 1.0]},
        ]
        o = es.fold_activity(rows, "2026-10-14", "2026-11-13", "2026-12-03")
        cur = o["periods"]["cur"]
        self.assertEqual(cur["viewers"]["full"], {"users": 1, "events": 3, "est": 12})
        self.assertEqual(cur["viewers"]["lite"], {"users": 2, "events": 3, "est": 3})
        # "all" is the union of users, not the sum over products
        self.assertEqual(cur["viewers"]["all"], {"users": 2, "events": 6, "est": 15})
        self.assertEqual(o["periods"]["prev"]["viewers"]["all"]["users"], 1)
        self.assertNotIn("savers", cur)                       # placeholder dropped
        weeks = {w["week"]: w for w in o["weeks"]}
        self.assertEqual(o["weeks"][0]["week"], "2026-10-12")
        self.assertTrue(weeks["2026-10-12"]["partial"])       # starts before prev_since
        self.assertFalse(weeks["2026-11-23"]["partial"])
        self.assertTrue(weeks["2026-11-30"]["partial"])       # ends after until
        self.assertEqual(weeks["2026-11-30"]["viewers"], {"users": 1, "est": 13})


if __name__ == "__main__":
    unittest.main()
