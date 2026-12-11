"""Run: python3 -m unittest discover -s .claude/skills/release-app/scripts -p 'test_*.py'"""
import io
import json
import os
import sys
import unittest
from contextlib import redirect_stdout
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import soak_errors  # noqa: E402

SIG = "load_custom_content_v2_missing | - | 404 | - | <n>"


def rows(spec):
    """spec: (window, sig, tenant count, weighted events per tenant, received per tenant)."""
    out = []
    for win, sig, n_tenants, events, received in spec:
        for t in range(n_tenants):
            out.append({"key": [win, sig, f"tenant-{t}"], "value": {"sum": float(events), "count": received}})
    return out


class Decide(unittest.TestCase):
    def test_steady_errors_pass(self):
        blocked, _, _ = soak_errors.decide(rows([(w, SIG, 4, 10, 10) for w in range(5)]))
        self.assertFalse(blocked)

    def test_spike_on_three_tenants_blocks(self):
        spec = [(w, SIG, 3, 10, 10) for w in range(1, 5)] + [(0, SIG, 3, 40, 40)]
        blocked, _, findings = soak_errors.decide(rows(spec))
        self.assertTrue(blocked)
        self.assertIn("spike", findings[0])

    def test_same_spike_on_two_tenants_passes(self):
        # One or two sites' bursts are not a release-wide regression.
        spec = [(w, SIG, 2, 15, 15) for w in range(1, 5)] + [(0, SIG, 2, 60, 60)]
        self.assertFalse(soak_errors.decide(rows(spec))[0])

    def test_new_signature_needs_three_tenants_and_twenty_events(self):
        self.assertTrue(soak_errors.decide(rows([(0, SIG, 3, 7, 7)]))[0])
        self.assertFalse(soak_errors.decide(rows([(0, SIG, 3, 6, 6)]))[0])
        self.assertFalse(soak_errors.decide(rows([(0, SIG, 2, 30, 30)]))[0])

    def test_signature_seen_only_three_weeks_ago_is_not_new(self):
        # Week 3 is outside the growth baseline but inside the "new" lookback.
        spec = [(3, SIG, 3, 10, 10), (0, SIG, 3, 10, 10)]
        self.assertFalse(soak_errors.decide(rows(spec))[0])

    def test_growth_compares_with_recent_weeks_not_old_highs(self):
        # Errors fell from 400 to 100 a week; a return to 300 is growth.
        spec = [(1, SIG, 1, 100, 100), (2, SIG, 1, 100, 100), (3, SIG, 1, 400, 400), (4, SIG, 1, 400, 400),
                (0, SIG, 1, 300, 300)]
        blocked, _, findings = soak_errors.decide(rows(spec))
        self.assertTrue(blocked)
        self.assertIn("all errors", findings[0])


class RenamedErrorClass(unittest.TestCase):
    """End to end: Mixpanel events -> soak_aggregate.js -> decide()."""

    HERE = os.path.dirname(os.path.abspath(__file__))
    T = 1796500000
    DAY = 604800

    def event(self, message, tenant, time):
        return {"event": "report_macro_metrics_failed", "properties": {
            "time": time, "distinct_id": f"u-{tenant}-{time}", "client_domain": f"{tenant}.example.net",
            "product_type": "lite", "error_message": message, "$insert_id": f"{tenant}-{time}-{message[:6]}"}}

    def rows_for(self, baseline_msg, current_msg):
        import subprocess
        events = []
        for t in range(4):
            events += [self.event(baseline_msg, f"b{t}", self.T - self.DAY + 10 + i) for i in range(5)]
        for t in range(4):
            events += [self.event(current_msg, f"c{t}", self.T + 10 + i) for i in range(5)]
        wins = [[self.T * 1000, (self.T + 3600) * 1000], [(self.T - self.DAY) * 1000, (self.T - self.DAY + 3600) * 1000]]
        opts = json.dumps({"variant": "lite", "internal": [], "windows": wins})
        out = subprocess.run(["node", os.path.join(self.HERE, "soak_aggregate.js"), opts], check=True,
                             input="\n".join(json.dumps(e) for e in events).encode(), capture_output=True).stdout
        return json.loads(out)

    def test_class_rename_alone_is_not_a_new_signature(self):
        rows = self.rows_for('Error: HTTP 400: {"error":"Missing required fields"}',
                             'RemoteCallError: HTTP 400: {"error":"Missing required fields"}')
        self.assertFalse(soak_errors.decide(rows)[0])

    def test_a_different_message_is_still_new(self):
        rows = self.rows_for('Error: HTTP 400: {"error":"Missing required fields"}',
                             'RemoteCallError: HTTP 400: {"error":"Invalid payload"}')
        blocked, _, findings = soak_errors.decide(rows)
        self.assertTrue(blocked)
        self.assertIn("new", findings[0])


def pairs(spec):
    """spec: (tenant, sig, {window: weighted events})."""
    return [{"key": [win, sig, tenant], "value": {"sum": float(n), "count": int(n)}}
            for tenant, sig, by_win in spec for win, n in by_win.items()]


OTHER = "convert_to_png | - | - | - | toPng_failed"
# 2026-12-09 Full gate (Lite soak 15:20-23:22 UTC): one tenant re-sent a burst it
# had also sent in the week-1 window; everyone else was flat. Total 443 vs median 282.
BACKGROUND = ("tenant-b", OTHER, {0: 120, 1: 137, 2: 110})


class TenantBurst(unittest.TestCase):
    def test_one_tenant_repeating_a_known_burst_passes(self):
        spec = [BACKGROUND, ("tenant-a", SIG, {0: 323, 1: 298, 2: 18})]
        blocked, summary, findings = soak_errors.decide(pairs(spec))
        self.assertFalse(blocked, findings)
        self.assertIn("443 errors in the soak window", summary)

    def test_same_volume_from_a_new_tenant_blocks(self):
        spec = [BACKGROUND, ("tenant-a", SIG, {1: 298, 2: 18}), ("tenant-c", SIG, {0: 323})]
        blocked, _, findings = soak_errors.decide(pairs(spec))
        self.assertTrue(blocked)
        self.assertIn("all errors", findings[0])

    def test_same_volume_from_a_new_signature_blocks(self):
        spec = [BACKGROUND, ("tenant-a", SIG, {1: 298, 2: 18}), ("tenant-a", OTHER, {0: 323})]
        self.assertTrue(soak_errors.decide(pairs(spec))[0])

    def test_tenant_far_above_its_own_peak_still_counts(self):
        spec = [BACKGROUND, ("tenant-a", SIG, {0: 600, 1: 298, 2: 18})]
        self.assertTrue(soak_errors.decide(pairs(spec))[0])

    def test_twenty_tenants_each_back_at_their_own_peak_block(self):
        # 2.0x overall, below the 2.5x per-signature spike: only the total rule sees it.
        spec = [(f"t{i}", SIG, {0: 40, 1: 40}) for i in range(10)] + [(f"u{i}", SIG, {0: 40, 2: 40}) for i in range(10)]
        blocked, _, findings = soak_errors.decide(pairs(spec))
        self.assertTrue(blocked)
        self.assertIn("all errors", findings[0])

    def test_pseudo_tenant_gets_no_exemption(self):
        # (none) and unknown_atlassian_domain aggregate many sites.
        for pseudo in ("(none)", "unknown_atlassian_domain"):
            spec = [BACKGROUND, (pseudo, SIG, {0: 500, 1: 500})]
            self.assertTrue(soak_errors.decide(pairs(spec))[0], pseudo)

    def test_history_in_one_week_is_exempt_only_up_to_that_week(self):
        # No halving: 300 now against one earlier week of 300 is that week again;
        # 500 now is 200 above it, and those 200 count.
        self.assertFalse(soak_errors.decide(pairs([BACKGROUND, ("tenant-a", SIG, {0: 300, 1: 300})]))[0])
        self.assertTrue(soak_errors.decide(pairs([BACKGROUND, ("tenant-a", SIG, {0: 500, 1: 200})]))[0])

    def test_only_one_tenant_is_exempt(self):
        spec = [BACKGROUND, ("tenant-a", SIG, {0: 323, 1: 298, 2: 18}), ("tenant-c", OTHER, {0: 323, 1: 298, 2: 18})]
        self.assertTrue(soak_errors.decide(pairs(spec))[0])

    def test_quiet_window_is_not_trimmed(self):
        # Pairs moving within their own range do not shave the total below the raw count:
        # a window over the limit with no tenant above its usual weeks still blocks.
        spec = [(f"t{i}", SIG, {0: 13, 1: 10, 2: 6}) for i in range(30)]
        blocked, summary, _ = soak_errors.decide(pairs(spec))
        self.assertTrue(blocked)
        self.assertIn("390 errors in the soak window", summary)

    def test_weight_ten_sampled_pair_is_capped_at_its_peak(self):
        # One sampled event (weight 10) in a baseline week exempts at most 10.
        spec = [BACKGROUND, ("tenant-a", "customcontent_orphan_observed | - | - | - | <n>", {0: 300, 2: 10})]
        self.assertTrue(soak_errors.decide(pairs(spec))[0])


def export_lines(events):
    return io.BytesIO("".join(json.dumps(e) + "\n" for e in events).encode())


class Main(unittest.TestCase):
    """main() reads Mixpanel Raw Export (JQL is refused since 2026-12-02)."""
    SINCE, NOW = "2026-12-06T08:00:00Z", "2026-12-06T16:00:00Z"

    def run_main(self, export):
        out = io.StringIO()
        with mock.patch.object(soak_errors, "export", export), redirect_stdout(out):
            code = soak_errors.main(["--since", self.SINCE, "--now", self.NOW])
        return code, out.getvalue()

    def test_export_rows_reach_decide(self):
        t = int(soak_errors.parse_time("2026-12-06T09:00:00Z").timestamp())
        events = [{"event": "save_failed", "properties": {
            "time": t, "product_type": "lite", "client_domain": f"site{i}.atlassian.net",
            "distinct_id": str(i), "$insert_id": str(i)}} for i in range(3)]
        calls = []

        def export(first_day, last_day, where):
            calls.append((first_day.isoformat(), last_day.isoformat(), where))
            return export_lines(events)

        code, out = self.run_main(export)
        self.assertEqual(code, 0, out)
        self.assertIn("3 errors in the soak window", out)
        # Pads a day both sides of the 4-week lookback; filters to the variant server-side.
        self.assertEqual(calls[0][:2], ("2026-11-07", "2026-12-07"))
        self.assertIn('properties["product_type"] == "lite"', calls[0][2])

    def test_export_failure_is_exit_2(self):
        def export(*_):
            raise RuntimeError("Export HTTP 403: nope")

        code, out = self.run_main(export)
        self.assertEqual(code, 2)
        self.assertTrue(out.startswith("BLOCK: lite error check could not query Mixpanel"), out)


if __name__ == "__main__":
    unittest.main()
