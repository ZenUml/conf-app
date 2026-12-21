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
        self.assertEqual(board["funnel"]["now"], [1, None, None, None, 0])
        self.assertEqual(board["activity_coverage"]["now"], "collecting_uncertified")

    def test_missing_asyncapi_and_partial_site_coverage_do_not_prove_zero(self):
        coverage = {"cloudId": CLOUD, "start": "2026-12-20T13:00:00Z", "end": "2026-12-22T13:00:00Z"}
        data = {"lite": {"coverage": [coverage], "events": []},
                "full": {"coverage": [coverage], "events": []},
                "diagramly": {"coverage": [coverage], "events": []}}
        target = dt.date(2026, 12, 22)
        now = time("2026-12-21T23:50:00Z")
        feed = macro_feed.Activity(None, {}, data, {SITE: CLOUD}, now)
        self.assertEqual(feed.steps(SITE, target, target), [None, None, None])
        data["asyncapi"] = {"coverage": [coverage], "events": []}
        self.assertEqual(feed.steps(SITE, target, target), [False, False, False])
        data["asyncapi"]["coverage"][0] = {**coverage, "start": "2026-12-21T13:00:01Z"}
        self.assertEqual(feed.steps(SITE, target, target), [None, None, None])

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
            if failed and params["product"] == "lite" and params["kind"] == "coverage":
                raise macro_feed.FeedError("HTTP 503")
            if params["kind"] == "coverage":
                return {"rows": [], "nextCursor": None, "firstVerifiedIngestAt": params["start"],
                        "lastCompleteAt": "2026-12-21T18:30:00Z" if params["product"] == "lite" else None}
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
            self.assertEqual(seeds["lite"]["lastCompleteAt"], "2026-12-21T18:30:00Z")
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
