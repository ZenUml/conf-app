import datetime as dt
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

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


def ms(day):
    return int(dt.datetime.fromisoformat(day + "T12:00:00+00:00").timestamp() * 1000)


def row(event, user, day, **props):
    return {"event": event, "properties": {"distinct_id": user, "time": ms(day), "$insert_id":
            f"{event}-{user}-{day}", **props}}


class FakeExport:
    """Raw Export double: serves rows by date and event, records each request."""

    def __init__(self, rows):
        self.rows, self.calls = rows, []

    def __call__(self, params):
        self.calls.append(dict(params))
        events = json.loads(params["event"]) if "event" in params else None
        for r in self.rows:
            day = dt.datetime.fromtimestamp(r["properties"]["time"] / 1000, dt.timezone.utc).date().isoformat()
            if params["from_date"] <= day <= params["to_date"] and (not events or r["event"] in events):
                yield r


class RawExportTest(unittest.TestCase):
    """Mixpanel refuses JQL for our Service Accounts (403
    jql_identity_not_allowed, 2026-12-21 scheduled run), so every Mixpanel read
    must work through Raw Export alone."""

    ROWS = [
        row("macro_create_succeeded", "u1", "2026-12-18", client_domain="example-tenant", product_type="lite"),
        row("macro_viewed", "u2", "2026-07-02", client_domain="example-tenant", product_type="lite"),
        row("app_opened", "u3", "2026-12-19", client_domain="example-tenant", product_type="lite"),
        row("macro_save_succeeded", "u4", "2026-09-09", client_domain="example-tenant", product_type="full"),
        row("macro_viewed", "outsider", "2026-12-19", client_domain="other", product_type="lite"),
    ]

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cache = tmp.name
        self.export = FakeExport(self.ROWS)
        refuse = es.ToolError("Mixpanel JQL HTTP 403: jql_identity_not_allowed")
        for p in (mock.patch.object(es, "export_rows", self.export, create=True),
                  mock.patch.object(es, "run", side_effect=refuse)):
            p.start()
            self.addCleanup(p.stop)

    def test_compute_runs_while_jql_is_refused(self):
        args = es.argparse.Namespace(until="2026-12-21", days=7, repo=".", cache_dir=self.cache,
                                     min_editors=1, ever_since="2026-07-01", licence=False)
        with mock.patch.object(es, "d1_editors", return_value={"example-tenant.atlassian.net": {"u2", "u5"}}):
            sites, _, _ = es.compute(args)
        self.assertEqual((sites[0]["editors"], sites[0]["adopters"], sites[0]["loaded"]), (3, 1, 2))

    def test_window_savers(self):
        ws = es.window_savers("2026-12-14", "2026-12-21")
        self.assertEqual(dict(ws), {"example-tenant": {"u1"}})

    def test_user_flags_merge_history_and_window(self):
        ids = {"u1", "u2", "u3", "u4"}
        f = es.user_flags(self.cache, ids, "2026-07-01", "2026-12-14", "2026-12-21", today="2026-12-21")
        self.assertEqual(dict(f), {"u1": {"created", "created_w"}, "u2": {"viewed"},
                                   "u3": {"other"}, "u4": {"saved"}})

    def test_closed_history_days_are_fetched_once(self):
        args = (self.cache, {"u2"}, "2026-07-01", "2026-12-14", "2026-12-21")
        first = es.user_flags(*args, today="2026-12-21")
        n = len(self.export.calls)
        second = es.user_flags(*args, today="2026-12-21")
        self.assertEqual(first, second)
        again = self.export.calls[n:]
        # days younger than CACHE_AFTER_DAYS may still receive late events
        self.assertTrue(all(c["from_date"] >= "2026-10-01" for c in again), again)
        self.assertLess(len(again), n)

    def test_site_activity_dedupes_and_weights(self):
        dup = row("macro_viewed", "u1", "2026-12-18", client_domain="example-tenant",
                  product_type="lite", sample_rate=0.1)
        self.export.rows = [dup, dup, self.ROWS[4]]
        rows = es.site_activity_rows("example-tenant", "2026-12-07", "2026-12-14", "2026-12-20")
        self.assertEqual(rows, [{"key": ["macro_viewed", "lite", "cur", "2026-12-14", "u1"],
                                 "value": [1, 10.0]}])

class RateLimitTest(unittest.TestCase):
    PARAMS = {"from_date": "2026-12-01", "to_date": "2026-12-02"}

    def test_waits_out_the_hourly_limit(self):
        # Raw Export allows 60 requests an hour; a first run met it (429) and
        # the limit stayed for longer than a few minutes.
        slept = []

        def export(params):
            if sum(slept) < 45 * 60:
                raise es.urllib.error.HTTPError("u", 429, "Too Many Requests", {}, None)
            yield 1

        with mock.patch.object(es, "export_rows", export), \
                mock.patch.object(es.time, "sleep", slept.append):
            self.assertEqual(es.fetch(self.PARAMS, list), [1])

    def test_refused_credential_is_not_retried(self):
        def export(params):
            raise es.urllib.error.HTTPError("u", 401, "Unauthorized", {}, None)
            yield

        with mock.patch.object(es, "export_rows", export), \
                mock.patch.object(es.time, "sleep") as sleep, self.assertRaises(es.ToolError):
            es.fetch(self.PARAMS, list)
        sleep.assert_not_called()


class D1WindowTest(unittest.TestCase):
    def test_past_week_is_bounded_at_until(self):
        # Without an upper bound a backfilled week counts every editor since.
        out = json.dumps([{"results": [{"d": "example-tenant.atlassian.net", "u": "u1"}]}])
        with mock.patch.object(es, "run", return_value=out) as run:
            es.d1_editors(".", "2026-12-13", "2026-12-20")
        sql = run.call_args[0][0][-1]
        self.assertIn("eventDate >= '2026-12-13'", sql)
        self.assertIn("eventDate <= '2026-12-20'", sql)


if __name__ == "__main__":
    unittest.main()
