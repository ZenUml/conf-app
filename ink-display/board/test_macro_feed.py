import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path

from sources import macro_activity, macro_feed, sites

UTC = dt.timezone.utc
SITE = "example-tenant"
CLOUD = "example-cloud"


def time(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def row(at, event="macro_viewed", product="lite", event_id="first"):
    return {"event": event, "eventTime": at, "product": product, "siteName": SITE,
            "cloudId": CLOUD, "eventId": event_id}


class MacroFeedTest(unittest.TestCase):
    def test_expired_history_and_new_rows_recover_a_positive_across_three_sydney_days(self):
        history = macro_activity.parse({
            "coverage_start": "2026-12-08", "observed_through": "2026-12-21T18:12:00+11:00",
            "sites": {SITE: {"2026-12-20": ["macro_viewed"], "2026-12-21": ["macro_viewed"]}},
        })
        begin, end = dt.date(2026, 12, 16), dt.date(2026, 12, 22)
        self.assertEqual(history.steps(SITE, begin, end), [True, None, None])
        received = [row("2026-12-21T13:00:00Z"), row("2026-12-21T13:00:00Z"),
                    row("2026-12-21T13:15:00Z", product="full", event_id="more")]
        feed = macro_feed.Activity(history, {}, {"lite": {"events": received, "coverage": []}},
                                   {SITE: CLOUD}, time("2026-12-21T23:50:00Z"))
        self.assertEqual(feed.steps(SITE, begin, end), [True, None, True])
        board = sites.build([{"site": SITE, "product": "LITE", "at": time("2026-12-19T00:00:00Z")}],
                            {}, end, tracked_since=time("2026-11-01T00:00:00Z"), activity=feed)
        self.assertEqual(board["rows"][0]["steps"], [True, True, None, True, False])
        self.assertEqual(board["funnel"]["now"], [1, 1, None, 1, 0])
        self.assertEqual(board["funnel_status"]["now"], [None, "lower_bound", "unknown", "lower_bound", None])

    def test_complete_event_read_means_not_seen_only_inside_the_observable_interval(self):
        target = dt.date(2026, 12, 22)
        now = time("2026-12-21T23:50:00Z")
        data = {"lite": {"sites": {SITE: CLOUD}, "queried_from": "2026-12-21T13:00:00Z",
                         "queried_through": "2026-12-21T23:50:00Z", "events": []}}
        feed = macro_feed.Activity(None, {}, data, {SITE: CLOUD}, now)
        self.assertEqual(feed.steps(SITE, target, target, {"lite"}), [False, False, False])
        self.assertEqual(feed.steps(SITE, target, target, {"lite", "asyncapi"}), [None, None, None])
        self.assertEqual(feed.steps(SITE, target - dt.timedelta(days=1), target, {"lite"}), [None, None, None])
        data["lite"]["queried_from"] = "2026-12-21T13:00:01Z"
        self.assertEqual(feed.steps(SITE, target, target, {"lite"}), [None, None, None])

    def test_absence_in_a_successful_read_does_not_write_a_zero_activity_total(self):
        history = macro_activity.parse({
            "coverage_start": "2026-12-08", "observed_through": "2026-12-22T18:12:00+11:00",
            "sites": {SITE: {}},
        })
        feed = macro_feed.Activity(history, {}, {}, {SITE: CLOUD}, time("2026-12-22T07:12:00Z"))
        out = sites.build([{"site": SITE, "product": "LITE", "at": time("2026-12-19T00:00:00Z")}],
                          {}, dt.date(2026, 12, 22), tracked_since=time("2026-11-01T00:00:00Z"), activity=feed)
        self.assertEqual(out["funnel"]["now"], [1, None, None, None, 0])
        self.assertEqual(out["funnel_status"]["now"], [None, "not_observed", "not_observed", "not_observed", None])
        self.assertEqual(out["rows"][0]["steps"], [True, False, False, False, False])

    def test_a_week_with_no_new_site_counts_zero_not_not_seen(self):
        feed = macro_feed.Activity(None, {}, {}, {}, time("2026-12-28T06:00:00Z"))
        out = sites.build([], {}, dt.date(2026, 12, 28), tracked_since=time("2026-11-01T00:00:00Z"), activity=feed)
        for window in ("now", "before"):
            self.assertEqual(out["funnel"][window], [0, 0, 0, 0, 0])
            self.assertEqual(out["funnel_status"][window], [None, "exact", "exact", "exact", None])

    def test_failed_read_and_known_collection_gap_never_mean_not_seen(self):
        target = dt.date(2026, 12, 22)
        now = time("2026-12-21T23:50:00Z")
        data = {"lite": {"sites": {SITE: CLOUD}, "queried_from": "2026-12-21T13:00:00Z",
                         "queried_through": "2026-12-21T23:50:00Z", "events": [
                             row("2026-12-21T15:00:00Z")]}}
        failed = macro_feed.Activity(None, {}, data, {SITE: CLOUD}, now, errors={"lite": "HTTP 503"})
        gap = macro_feed.Activity(None, {}, data, {SITE: CLOUD}, now,
                                  gaps={"lite": [(time("2026-12-21T14:00:00Z"), time("2026-12-21T15:00:00Z"))]})
        for feed in (failed, gap):
            self.assertEqual(feed.steps(SITE, target, target, {"lite"}), [True, None, None])

    def test_widened_scope_refetches_missing_history_for_the_same_sites(self):
        now = time("2026-12-28T14:00:00Z")
        cloud_sites = {SITE: CLOUD}
        old = {"sites": cloud_sites, "queried_from": "2026-12-26T00:00:00Z",
               "queried_through": "2026-12-28T13:00:00Z", "events": []}
        calls = []

        def request(params):
            calls.append(params)
            return {"rows": [], "nextCursor": None, "firstVerifiedIngestAt": None, "lastCompleteAt": None}

        macro_feed.fetch_product("lite", old, now, dt.date(2026, 12, 23), cloud_sites, request)
        self.assertEqual(calls[0]["start"], "2026-12-22T13:00:00.000Z")

    def test_refresh_reads_all_pages_and_keeps_last_good_product_after_failure(self):
        now = time("2026-12-22T00:00:00Z")
        failed = False
        calls = []

        def request(params):
            calls.append(params)
            self.assertEqual(params["kind"], "events")
            if failed and params["product"] == "lite" and "cursor" in params:
                raise macro_feed.FeedError("HTTP 503")
            if params["product"] != "lite":
                return {"rows": [], "nextCursor": None}
            if "cursor" not in params:
                return {"rows": [row("2026-12-21T12:00:00Z")], "nextCursor": "next"}
            return {"rows": [row("2026-12-21T12:01:00Z", event_id="second")], "nextCursor": None}

        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "state.json"
            seeds, errors = macro_feed.refresh(now, dt.date(2026, 12, 21), {SITE: CLOUD}, path, request)
            self.assertEqual(errors, {})
            self.assertEqual(len(seeds["lite"]["events"]), 2)
            self.assertEqual(seeds["lite"]["queried_through"], "2026-12-22T00:00:00.000Z")
            failed = True
            latest, errors = macro_feed.refresh(now + dt.timedelta(hours=1), dt.date(2026, 12, 21),
                                               {SITE: CLOUD}, path, request)
            self.assertIn("lite", errors)
            self.assertEqual(latest["lite"], seeds["lite"])
            self.assertEqual(json.loads(path.read_text())["lite"], seeds["lite"])
            self.assertTrue(any(q.get("cursor") == "next" for q in calls))
            self.assertNotIn("asyncapi", {q["product"] for q in calls})


if __name__ == "__main__":
    unittest.main()
