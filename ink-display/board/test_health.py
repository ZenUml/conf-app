"""Board health: missing and outdated data is found without anyone reading the image. Synthetic data only."""
import contextlib
import http.client
import io
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timedelta
from pathlib import Path

import health
from server import BoardState, make_server
from sources import FETCHERS
from store import Store

HERE = Path(__file__).parent
T0 = datetime(2026, 11, 6, 12, 0)  # a Friday


def healthy(now: datetime = T0) -> dict:
    """One complete synthetic record for every section on the screen."""
    cell = {"name": "ALPHA", "percent": "50%", "sampled_at": now.timestamp()}
    cloud = {"today": "$1", "yesterday": "$2", "month": "$10", "credit": "$100", "credit_label": "EST CREDIT LEFT",
             "daily": [{"day": "5", "cost": 2.0}], "servers": []}
    daily = [{"day": "11-06", "active": 0, "users": 0}]
    return {
        "tokens": {"cells": [cell, cell, cell]},
        "sites": {"funnel": {"now": [3, 2, 1, 1, 0], "before": [2, 1, 1, 0, 0]}, "rows": [],
                  "forge_marketplace_only": True},
        "revenue": {"d30": "$10", "d90": "$20", "ytd": "$30", "rows": []},
        "aws": dict(cloud),
        "gcp": dict(cloud),
        "waiting": {"schema_version": 2, "count": 0, "rows": [], "generated_at": now.astimezone().isoformat()},
        "figmamcp": {"daily": daily},
        "diagramly": {"daily": daily},
        "mixpanel": {"month": "2026-11", "days_in_month": 30, "quota": 1_000_000, "used": 100,
                     "projected_month_end": 500, "cumulative": [], "updated_at": "2026-11-06T01:00:00+00:00"},
    }


class Case(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.cache = self.home / ".local/share/remarkable-board/cache"
        self.store = Store(self.cache)

    def save(self, data: dict, at: datetime = T0):
        for name, value in data.items():
            self.store.save(name, value, at)

    def found(self, now: datetime = T0) -> set:
        return {(f["section"], f["field"], f["kind"]) for f in health.evaluate(self.store, FETCHERS, now)}


class MissingTest(Case):
    def test_complete_board_has_no_findings(self):
        self.save(healthy())
        self.assertEqual(self.found(), set())

    def test_a_section_never_fetched_is_missing(self):
        data = healthy()
        del data["sites"]
        self.save(data)
        self.assertEqual(self.found(), {("sites", "section", "missing")})

    def test_every_screen_section_is_checked_and_no_other(self):
        self.assertEqual({f[0] for f in self.found()}, set(FETCHERS))

    def test_new_customers_without_counts_is_missing(self):
        data = healthy()
        data["sites"]["funnel"]["now"] = [None, None, None, None, None]
        self.save(data)
        self.assertEqual(self.found(), {("sites", "funnel", "missing")})

    def test_new_customers_partial_reads_are_missing(self):
        data = healthy()
        data["sites"].update(install_error="lite: timeout", activity_errors={"full": "failed"})
        self.save(data)
        self.assertEqual(self.found(), {("sites", "installs", "missing"), ("sites", "activity", "missing")})

    def test_new_customers_with_no_activity_at_all_is_missing(self):
        data = healthy()
        data["sites"]["funnel"]["now"] = [3, None, None, None, 0]
        data["sites"]["funnel_status"] = {"now": [None, "unknown", "unknown", "unknown", None]}
        self.save(data)
        self.assertEqual(self.found(), {("sites", "activity", "missing")})

    def test_credit_that_could_not_be_derived_is_missing(self):
        data = healthy()
        data["gcp"].update(credit="--", credit_label="EST CREDIT STALE")
        self.save(data)
        self.assertEqual(self.found(), {("gcp", "credit", "missing")})

    def test_no_cost_for_today_and_yesterday_is_missing(self):
        data = healthy()
        data["aws"].update(today="--", yesterday="--", daily=[])
        self.save(data)
        self.assertEqual(self.found(), {("aws", "cost", "missing")})

    def test_other_sections_with_empty_content_are_missing(self):
        data = healthy()
        data["tokens"] = {"cells": []}
        data["revenue"]["d30"] = "—"
        data["waiting"] = {"unavailable": True}
        data["figmamcp"] = {"daily": []}
        data["diagramly"] = {}
        data["mixpanel"] = {}
        self.save(data)
        self.assertEqual(self.found(), {
            ("tokens", "cells", "missing"), ("revenue", "totals", "missing"), ("waiting", "feed", "missing"),
            ("figmamcp", "daily", "missing"), ("diagramly", "daily", "missing"), ("mixpanel", "events", "missing")})

    def test_a_shape_the_check_cannot_read_is_reported_not_raised(self):
        data = healthy()
        data["tokens"] = {"cells": 7}
        self.save(data)
        self.assertEqual(self.found(), {("tokens", "section", "missing")})


class StaleTest(Case):
    def test_a_section_past_three_intervals_is_stale(self):
        data = healthy()
        self.save(data)
        self.save({"revenue": data["revenue"]}, T0 - timedelta(seconds=3 * 3600 + 1))
        self.assertEqual(self.found(), {("revenue", "section", "stale")})

    def test_credit_kept_from_an_earlier_read_is_stale(self):
        data = healthy()
        data["aws"]["credit_label"] = "EST CREDIT STALE"
        self.save(data)
        self.assertEqual(self.found(), {("aws", "credit", "stale")})

    def test_old_cost_read_is_stale(self):
        data = healthy()
        data["aws"]["cost_stale"] = True
        self.save(data)
        self.assertEqual(self.found(), {("aws", "cost", "stale")})

    def test_old_token_sample_and_old_feed_are_stale(self):
        import layout
        self.assertEqual(health.TOKEN_STALE_SECONDS, layout.STALE_AFTER)
        data = healthy()
        data["tokens"]["cells"][0] = {**data["tokens"]["cells"][0],
                                      "sampled_at": T0.timestamp() - layout.STALE_AFTER - 1}
        data["waiting"]["generated_at"] = (T0 - timedelta(days=3)).astimezone().isoformat()
        self.save(data)
        self.assertEqual(self.found(), {("tokens", "samples", "stale"), ("waiting", "feed", "stale")})


class RealZeroTest(Case):
    def test_zero_is_a_value_not_a_gap(self):
        data = healthy()
        data["sites"]["funnel"] = {"now": [0, 0, 0, 0, 0], "before": [0, 0, 0, 0, 0]}
        data["revenue"].update(d30="$0", d90="$0", ytd="$0")
        for cloud in ("aws", "gcp"):
            data[cloud].update(today="$0.00", yesterday="$0.00", month="$0.00", credit="$0.00", servers=[],
                               daily=[{"day": "5", "cost": 0.0}])
        data["mixpanel"].update(used=0, projected_month_end=0)
        data["tokens"]["cells"][0] = {**data["tokens"]["cells"][0], "percent": "0%"}
        self.save(data)
        self.assertEqual(self.found(), set())

    def test_activity_looked_for_and_not_seen_is_not_a_gap(self):
        data = healthy()
        data["sites"]["funnel"]["now"] = [3, None, None, None, 0]
        data["sites"]["funnel_status"] = {"now": [None, "not_observed", "not_observed", "not_observed", None]}
        self.save(data)
        self.assertEqual(self.found(), set())

    def test_no_billing_rows_yet_today_is_not_a_gap(self):
        data = healthy()
        data["gcp"]["today"] = "--"
        self.save(data)
        self.assertEqual(self.found(), set())


class RecoveryTest(Case):
    def test_alert_is_raised_once_keeps_its_start_and_clears_on_recovery(self):
        data = healthy()
        data["gcp"].update(credit="--", credit_label="EST CREDIT STALE")
        self.save(data)
        path = self.home / "health.json"
        first = health.update(path, health.evaluate(self.store, FETCHERS, T0), T0)
        self.assertEqual([line.split(":")[0] for line in first], ["ALERT gcp.credit"])
        later = T0 + timedelta(seconds=30)
        self.assertEqual(health.update(path, health.evaluate(self.store, FETCHERS, later), later), [])
        self.assertEqual(json.loads(path.read_text())["findings"][0]["since"], T0.isoformat())
        self.save({"gcp": healthy()["gcp"]}, later)
        self.assertEqual(health.update(path, health.evaluate(self.store, FETCHERS, later), later),
                         ["RECOVERED gcp.credit"])
        report = json.loads(path.read_text())
        self.assertEqual((report["ok"], report["findings"]), (True, []))

    def test_server_finds_logs_serves_and_clears_an_alert(self):
        now = [T0]
        data = healthy()
        data["revenue"]["ytd"] = "—"
        fetchers = {name: (lambda n=name: data[n]) for name in FETCHERS}
        state = BoardState(self.store, fetchers, clock=lambda: now[0])
        server = make_server("127.0.0.1", 0, "t0ken", state)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def served():
            conn = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=10)
            conn.request("GET", "/r/t0ken/health.json")
            response = conn.getresponse()
            body = response.read()
            return response.status, json.loads(body) if response.status == 200 else None

        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(served()[0], 503)  # nothing evaluated yet
            state.refresh()
            status, report = served()
        self.assertEqual((status, report["ok"]), (200, False))
        self.assertIn("board health ALERT revenue.totals", out.getvalue())
        self.assertNotIn("t0ken", out.getvalue())
        data["revenue"]["ytd"] = "$30"
        now[0] = T0 + timedelta(seconds=3600)
        data["tokens"] = healthy(now[0])["tokens"]
        data["waiting"] = healthy(now[0])["waiting"]
        with contextlib.redirect_stdout(out):
            state.refresh()
            report = served()[1]
        self.assertEqual((report["ok"], report["findings"]), (True, []))
        self.assertIn("board health RECOVERED revenue.totals", out.getvalue())


class ScriptTest(Case):
    def run_script(self, *args):
        env = {**os.environ, "HOME": str(self.home)}
        return subprocess.run([sys.executable, str(HERE / "check_health.py"), *args],
                              capture_output=True, text=True, env=env, timeout=60)

    def test_exit_code_and_output_follow_the_cache_under_home(self):
        now = datetime.now()
        data = healthy(now)
        data["mixpanel"] = {}
        self.save(data, now)
        result = self.run_script()
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("ALERT mixpanel.events", result.stdout)
        self.save({"mixpanel": healthy(now)["mixpanel"]}, now)
        result = self.run_script()
        self.assertEqual((result.returncode, result.stdout.strip()), (0, "OK: 9 sections checked"), result.stderr)

    def test_it_writes_nothing(self):
        self.assertEqual(self.run_script().returncode, 1)
        self.assertEqual(list(self.home.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
