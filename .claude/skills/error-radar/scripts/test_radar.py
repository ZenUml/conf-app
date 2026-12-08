"""Run: python3 -m unittest discover -s .claude/skills/error-radar/scripts -p 'test_*.py'"""
import datetime as dt
import os
import sys
import tempfile
import unittest
import unittest.mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import radar  # noqa: E402

DAY = dt.date(2026, 10, 14)  # a Wednesday
SIG = "attachment_upload_failed | SyntaxError | - | none | <html…>"
OTHER = "load_custom_content_v2_missing | - | - | - | <n>"


def rows(spec):
    """spec: list of (day, sig, tenant, events, raw). Users = events // 5 + 1."""
    counts, users = [], {}
    for day, sig, tenant, n, raw in spec:
        counts.append({"key": [day.isoformat(), sig, tenant, "v1"], "value": {"count": raw, "sum": float(n)}})
        users[(day.isoformat(), sig)] = users.get((day.isoformat(), sig), 0) + n // 5 + 1
    return radar.Data({"counts": counts, "users": [{"key": list(k), "value": v} for k, v in users.items()]})


def history(sig, per_day, tenants=("tenant-a",), days=40, end=DAY):
    out = []
    for i in range(1, days + 1):
        d = end - dt.timedelta(days=i)
        for t in tenants:
            out.append((d, sig, t, per_day, per_day))
    return out


def kinds(alerts, sig):
    return next((a["kinds"] for a in alerts if a["signature"] == sig), [])


class RadarTest(unittest.TestCase):
    def test_steady_signature_does_not_alert(self):
        data = rows(history(SIG, 40) + [(DAY, SIG, "tenant-a", 40, 40)])
        self.assertEqual(radar.detect(data, DAY), [])

    def test_new_signature_alerts(self):
        data = rows(history(OTHER, 40) + [(DAY, SIG, "tenant-a", 6, 6)])
        self.assertEqual(kinds(radar.detect(data, DAY), SIG), ["new"])

    def test_new_signature_needs_a_real_tenant(self):
        data = rows(history(OTHER, 40) + [(DAY, SIG, "unknown_atlassian_domain", 50, 50)])
        self.assertEqual(kinds(radar.detect(data, DAY), SIG), [])

    def test_new_signature_is_not_a_spike_the_next_day(self):
        nxt = DAY + dt.timedelta(days=1)
        data = rows(history(OTHER, 40, end=nxt) + [(DAY, SIG, "tenant-a", 60, 60), (nxt, SIG, "tenant-a", 70, 70)])
        self.assertEqual(kinds(radar.detect(data, DAY), SIG), ["new"])
        self.assertEqual(kinds(radar.detect(data, nxt), SIG), [])

    def test_spike_alerts_once_then_again_on_doubling(self):
        d1, d2, d3 = DAY, DAY + dt.timedelta(days=1), DAY + dt.timedelta(days=2)
        spec = history(SIG, 20, end=d3)
        spec = [r for r in spec if r[0] not in (d1, d2)]
        spec += [(d1, SIG, "tenant-a", 200, 200), (d2, SIG, "tenant-a", 220, 220), (d3, SIG, "tenant-a", 500, 500)]
        data = rows(spec)
        self.assertIn("spike", kinds(radar.detect(data, d1), SIG))
        self.assertNotIn("spike", kinds(radar.detect(data, d2), SIG))
        self.assertIn("spike", kinds(radar.detect(data, d3), SIG))

    def test_sampled_signature_needs_real_arrivals(self):
        # 5 arrivals at rate 0.1 extrapolate to 50 — below the raw floor, so no spike.
        data = rows(history(SIG, 5) + [(DAY, SIG, "tenant-a", 300, 5)])
        self.assertEqual(kinds(radar.detect(data, DAY), SIG), [])

    def test_concentration_on_one_tenant(self):
        base = history(SIG, 10, tenants=("tenant-a", "tenant-b", "tenant-c", "tenant-d"))
        today = [(DAY, SIG, "tenant-a", 90, 90), (DAY, SIG, "tenant-b", 10, 10)]
        alerts = radar.detect(rows(base + today), DAY)
        self.assertIn("concentrated", kinds(alerts, SIG))
        alert = next(a for a in alerts if a["signature"] == SIG)
        self.assertEqual(alert["tenant"], "tenant-a")
        self.assertAlmostEqual(alert["share"], 0.9)

    def test_spread_to_many_tenants(self):
        base = history(SIG, 15, tenants=("tenant-a",))
        today = [(DAY, SIG, f"tenant-{i}", 3, 3) for i in range(10)]
        self.assertIn("spread", kinds(radar.detect(rows(base + today), DAY), SIG))

    def test_spread_needs_enough_events(self):
        base = history(SIG, 15, tenants=("tenant-a",))
        today = [(DAY, SIG, f"tenant-{i}", 1, 1) for i in range(10)]  # 10 tenants, 10 events
        self.assertNotIn("spread", kinds(radar.detect(rows(base + today), DAY), SIG))

    def test_catch_up_reports_each_missed_day_once(self):
        yesterday = dt.date(2026, 10, 26)
        self.assertEqual(radar.days_to_report(None, None, yesterday), [yesterday])
        self.assertEqual(radar.days_to_report(None, dt.date(2026, 10, 24), yesterday),
                         [dt.date(2026, 10, 25), yesterday])
        self.assertEqual(radar.days_to_report(None, yesterday, yesterday), [])
        # A long gap is capped rather than flooding the channel.
        caught = radar.days_to_report(None, dt.date(2026, 9, 1), yesterday)
        self.assertEqual((len(caught), caught[-1]), (radar.CATCH_UP_MAX_DAYS, yesterday))
        self.assertEqual(radar.days_to_report(dt.date(2026, 10, 23), yesterday, yesterday), [dt.date(2026, 10, 23)])

    def test_state_never_moves_backwards(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "sub", "last-day")
            self.assertIsNone(radar.read_state(path))
            radar.write_state(path, dt.date(2026, 10, 26))
            radar.write_state(path, dt.date(2026, 10, 23))
            self.assertEqual(radar.read_state(path), dt.date(2026, 10, 26))

    def test_weekend_compares_with_weekends(self):
        saturday = dt.date(2026, 10, 17)
        spec = []
        for i in range(1, 41):
            d = saturday - dt.timedelta(days=i)
            n = 5 if d.weekday() >= 5 else 200
            spec.append((d, SIG, "tenant-a", n, n))
        spec.append((saturday, SIG, "tenant-a", 150, 150))
        # 150 is below a weekday's 200 but 30x a usual Saturday.
        self.assertIn("spike", kinds(radar.detect(rows(spec), saturday), SIG))

    def test_half_a_service_account_names_the_missing_half(self):
        env = {"MIXPANEL_SA_SECRET": "x"}
        with unittest.mock.patch.dict(os.environ, env, clear=True):
            with self.assertRaises(SystemExit) as ctx:
                radar.auth_header()
        self.assertIn("MIXPANEL_SA_USER is not set", str(ctx.exception))

    def test_service_account_in_env_file_is_used_when_the_environment_has_none(self):
        # Local runs: Mixpanel refuses the project API secret since 2026-12-02.
        import base64
        with tempfile.TemporaryDirectory() as tmp:
            env_file = os.path.join(tmp, ".env.mixpanel")
            with open(env_file, "w") as f:
                f.write("API_Secret=legacy\nMIXPANEL_SA_USER=file-user\nMIXPANEL_SA_SECRET=file-secret\n")
            sys.path.insert(0, os.path.join(radar.REPO_ROOT, ".claude/skills/mixpanel/scripts"))
            import mp_query
            with unittest.mock.patch.dict(os.environ, {}, clear=True), \
                    unittest.mock.patch.object(mp_query, "env_file_paths", lambda: [env_file]):
                header = radar.auth_header()
        self.assertEqual(base64.b64decode(header.split(" ", 1)[1]).decode(), "file-user:file-secret")

    def test_export_filter_covers_every_error_suffix_and_legacy_category(self):
        # The query service account has no JQL (403 since 2026-12-02), so the
        # radar pulls Raw Export. Its server-side filter must be a superset of
        # radarIsErrorEvent, or a new error event name would never be seen.
        where = radar.EXPORT_WHERE
        for fragment in ("_failed", "_error", "_missing", "_timeout", "_exception", "orphan_observed"):
            self.assertIn(f'"{fragment}" in properties["$event_name"]', where)
        self.assertIn('properties["event_category"] == "error"', where)

    def _fake_export(self, calls, failures=()):
        import io
        import json
        import urllib.error
        failures = list(failures)
        lines = [
            {"event": "save_failed", "properties": {"time": 1796513400, "distinct_id": "u1", "$insert_id": "a",
                                                    "client_domain": "acme.atlassian.net", "sample_rate": 0.5}},
            {"event": "save_failed_diagnosed", "properties": {"time": 1796513400, "distinct_id": "u1", "$insert_id": "b"}},
        ]
        body = "\n".join(json.dumps(x) for x in lines).encode() + b"\n"

        def urlopen(req, timeout=None):
            calls.append(req.full_url)
            if failures:
                code, msg = failures.pop(0)
                raise urllib.error.HTTPError(req.full_url, code, "err", {}, io.BytesIO(msg.encode()))
            resp = io.BytesIO(body)
            resp.__enter__ = lambda *a: resp  # noqa: E731
            return resp
        return urlopen

    def test_fetch_reads_raw_export_and_keeps_the_jql_row_shape(self):
        import urllib.parse
        calls = []
        with unittest.mock.patch.object(radar.urllib.request, "urlopen", self._fake_export(calls)), \
                unittest.mock.patch.object(radar, "auth_header", lambda: "Basic x"):
            raw = radar.fetch(dt.date(2026, 12, 1), dt.date(2026, 12, 5))
        self.assertEqual(len(calls), 1)
        url = urllib.parse.urlparse(calls[0])
        self.assertEqual((url.netloc, url.path), ("data.mixpanel.com", "/api/2.0/export"))
        q = urllib.parse.parse_qs(url.query)
        self.assertEqual((q["from_date"], q["to_date"], q["where"]), (["2026-11-30"], ["2026-12-06"], [radar.EXPORT_WHERE]))
        self.assertEqual(raw["counts"], [{"key": ["2026-12-05", "save_failed | - | - | - | -", "acme.atlassian.net", "-"],
                                          "value": {"count": 1, "sum": 2}}])
        self.assertEqual(raw["users"], [{"key": ["2026-12-05", "save_failed | - | - | - | -"], "value": 1}])

    def test_fetch_retries_with_the_project_today_when_padding_runs_past_it(self):
        import urllib.parse
        calls = []
        failure = (400, '{"error": "to_date cannot be later than today: today=2026-12-06"}')
        with unittest.mock.patch.object(radar.urllib.request, "urlopen", self._fake_export(calls, [failure])), \
                unittest.mock.patch.object(radar, "auth_header", lambda: "Basic x"):
            radar.fetch(dt.date(2026, 12, 1), dt.date(2026, 12, 6))
        self.assertEqual([urllib.parse.parse_qs(urllib.parse.urlparse(c).query)["to_date"] for c in calls],
                         [["2026-12-07"], ["2026-12-06"]])

    def test_render_quiet_day_and_alert_text(self):
        self.assertIn("Nothing new or unusual", radar.render(DAY, [], [], 0))
        data = rows(history(OTHER, 40) + [(DAY, SIG, "tenant-a", 6, 6)])
        text = radar.render(DAY, radar.detect(data, DAY), ["save_failed"], 2)
        self.assertIn(":new: NEW", text)
        self.assertIn("*attachment_upload_failed*", text)
        self.assertIn("Not recorded right now (sample rate 0): save_failed", text)


if __name__ == "__main__":
    unittest.main()
