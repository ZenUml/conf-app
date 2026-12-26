import datetime as dt
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import usage_radar as ur  # noqa: E402

WEEK = dt.date(2026, 12, 7)


def series(*values, end=WEEK):
    """Weekly values, the last one in `end`."""
    return {end - dt.timedelta(weeks=len(values) - 1 - i): v for i, v in enumerate(values)}


def counts(viewers=None, savers=None, rest=(1000,) * 8):
    return {"viewers": {"rest": series(*rest), **{s: series(*v) for s, v in (viewers or {}).items()}},
            "savers": {s: series(*v) for s, v in (savers or {}).items()}}


def found(c, week=WEEK):
    fresh, ongoing = ur.detect(c, week)
    return [(x["site"], x["metric"], x["direction"]) for x in fresh], [x["site"] for x in ongoing]


class Detect(unittest.TestCase):
    def test_half_the_viewers_gone_alerts(self):
        self.assertEqual(found(counts({"a": [40] * 7 + [20]})), ([("a", "viewers", "down")], []))

    def test_smaller_drop_is_quiet(self):
        self.assertEqual(found(counts({"a": [40] * 7 + [21]})), ([], []))

    def test_one_odd_week_does_not_alert_on_the_way_back(self):
        self.assertEqual(found(counts({"a": [40] * 6 + [10, 40]})), ([], []))

    def test_growth_alerts(self):
        self.assertEqual(found(counts({"a": [40] * 7 + [60]})), ([("a", "viewers", "up")], []))

    def test_small_site_is_ignored(self):
        self.assertEqual(found(counts({"a": [29] * 7 + [0]})), ([], []))

    def test_savers_alert_when_viewers_hold(self):
        c = counts({"a": [600] * 8}, {"a": [70] * 7 + [30]})
        self.assertEqual(found(c), ([("a", "savers", "down")], []))

    def test_few_savers_are_ignored(self):
        self.assertEqual(found(counts(savers={"a": [9] * 7 + [0]})), ([], []))

    def test_shared_holiday_drop_is_discounted(self):
        rest = [1000] * 7 + [400]
        self.assertEqual(found(counts({"a": [40] * 7 + [16]}, rest=rest)), ([], []))
        self.assertEqual(found(counts({"b": [100] * 7 + [5]}, rest=rest))[0], [("b", "viewers", "down")])

    def test_shared_rebound_is_discounted(self):
        self.assertEqual(found(counts({"a": [40] * 7 + [80]}, rest=[500] * 7 + [1000])), ([], []))

    def test_a_dominant_site_does_not_excuse_its_own_drop(self):
        c = counts({"big": [5000] * 7 + [2000]})
        self.assertEqual(found(c)[0], [("big", "viewers", "down")])

    def test_standing_drop_is_ongoing_with_its_original_level(self):
        fresh, ongoing = ur.detect(counts({"a": [120] * 6 + [30, 30]}), WEEK)
        self.assertEqual(fresh, [])
        self.assertEqual((ongoing[0]["site"], ongoing[0]["base"]), ("a", 120))

    def test_drop_that_halves_again_realerts(self):
        self.assertEqual(found(counts({"a": [120] * 6 + [50, 4]}))[0], [("a", "viewers", "down")])

    def test_zero_stays_ongoing(self):
        self.assertEqual(found(counts({"a": [40] * 6 + [0, 0]})), ([], ["a"]))


def event(name, site, user, day, **props):
    t = int(dt.datetime.combine(day, dt.time(12), dt.timezone.utc).timestamp())
    return json.dumps({"event": name, "properties": {"client_domain": site, "distinct_id": user, "time": t, **props}})


class Collect(unittest.TestCase):
    def collect(self, *lines):
        return ur.count(ur.collect(lines, WEEK, WEEK))

    def test_counts_distinct_people_per_metric(self):
        c = self.collect(event("macro_viewed", "a", "u1", WEEK), event("macro_viewed", "a", "u1", WEEK),
                         event("macro_viewed", "a", "u2", WEEK + dt.timedelta(days=6)),
                         event("macro_create_succeeded", "a", "u1", WEEK), event("macro_save_succeeded", "a", "u1", WEEK))
        self.assertEqual(c, {"viewers": {"a": {WEEK: 2}}, "savers": {"a": {WEEK: 1}}})

    def test_drops_internal_placeholder_and_out_of_range(self):
        c = self.collect(event("macro_viewed", "zenuml-stg", "u", WEEK), event("macro_viewed", "whimet4", "u", WEEK),
                         event("macro_viewed", "unknown_atlassian_domain", "u", WEEK), event("macro_viewed", None, "u", WEEK),
                         event("macro_viewed", "a", "unknown_user_account_id", WEEK),
                         event("macro_viewed", "a", "u", WEEK - dt.timedelta(days=1)),
                         event("macro_viewed", "a", "u", WEEK + dt.timedelta(days=7)), "")
        self.assertEqual(c, {"viewers": {}, "savers": {}})


class Output(unittest.TestCase):
    def test_rename_is_named(self):
        old, new = WEEK - dt.timedelta(weeks=1), WEEK
        users = [f"u{i}" for i in range(40)]
        lines = [event("macro_viewed", "old-name", u, old - dt.timedelta(weeks=i)) for u in users for i in range(4)]
        lines += [event("macro_viewed", "new-name", u, new) for u in users]
        people = ur.collect(lines, WEEK - dt.timedelta(weeks=7), WEEK)
        self.assertIn("probably renamed to *new-name*", ur.render(ur.count(people), WEEK, people))

    def test_zero_without_a_new_host_asks_for_a_check(self):
        self.assertIn("uninstall or a site rename", ur.render(counts({"a": [40] * 7 + [0]}), WEEK))

    def test_fleet_move_is_warned(self):
        self.assertIn(":warning:", ur.render(counts(rest=[1000] * 7 + [500]), WEEK))

    def run_main(self, data, *argv, env=None):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "c.json")
            ur.save_counts(path, data)
            with mock.patch.dict(os.environ, env or {}, clear=False), mock.patch("builtins.print") as out, \
                    mock.patch.object(ur.radar, "post_webhook") as post:
                code = ur.main(["--input", path, "--week", WEEK.isoformat(), *argv])
        return code, " ".join(str(a) for c in out.call_args_list for a in c.args), post

    def test_quiet_output_never_names_a_client_but_slack_does(self):
        code, printed, post = self.run_main(counts({"secret-client": [40] * 7 + [0]}), "--quiet", "--post",
                                            env={"SLACK_USAGE_RADAR_WEBHOOK": "https://example.invalid"})
        self.assertEqual(code, 0)
        self.assertNotIn("secret-client", printed)
        self.assertIn("viewers down=1", printed)
        self.assertIn("secret-client", post.call_args.args[1])

    def test_an_empty_week_fails_instead_of_reporting_everyone_gone(self):
        with self.assertRaises(SystemExit):
            self.run_main(counts(rest=[1000] * 7 + [0]), "--post", env={"SLACK_USAGE_RADAR_WEBHOOK": "x"})


class Fetch(unittest.TestCase):
    """A stalled or dropped Raw Export is retried; the 2026-12-21 run died on the first timeout."""

    class Resp:
        def __init__(self, lines):
            self.lines = [(line + "\n").encode() for line in lines]

        def __iter__(self):
            return iter(self.lines)

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    def fetch(self, *outcomes):
        def urlopen(req, timeout):
            self.assertEqual(timeout, ur.READ_TIMEOUT)
            outcome = next(it)
            if isinstance(outcome, BaseException):
                raise outcome
            return self.Resp(outcome)

        it = iter(outcomes)
        with mock.patch.object(ur.urllib.request, "urlopen", side_effect=urlopen) as opened, \
                mock.patch.object(ur.radar, "auth_header", return_value="Basic x"), \
                mock.patch.object(ur.time, "sleep") as slept, mock.patch("sys.stderr"):
            try:
                return ur.count(ur.fetch(WEEK, WEEK)), opened.call_count, slept.call_count
            except RuntimeError as e:
                return e, opened.call_count, slept.call_count

    def test_timeout_then_success_is_retried(self):
        c, calls, sleeps = self.fetch(TimeoutError("The read operation timed out"),
                                      [event("macro_viewed", "a", "u1", WEEK)])
        self.assertEqual(c["viewers"], {"a": {WEEK: 1}})
        self.assertEqual((calls, sleeps), (2, 1))

    def test_dropped_connection_is_retried(self):
        c, calls, _ = self.fetch(ConnectionResetError(), ur.urllib.error.URLError("reset"),
                                 [event("macro_viewed", "a", "u1", WEEK)])
        self.assertEqual(c["viewers"], {"a": {WEEK: 1}})
        self.assertEqual(calls, 3)

    def test_gives_up_after_four_timeouts(self):
        e, calls, sleeps = self.fetch(*[TimeoutError("timed out")] * 4)
        self.assertIsInstance(e, RuntimeError)
        self.assertIn("TimeoutError", str(e))
        self.assertEqual((calls, sleeps), (4, 3))


if __name__ == "__main__":
    unittest.main()
