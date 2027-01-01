"""health_notify_command: only lasting findings, once a day each. Synthetic data and fake commands only."""
import contextlib
import io
import json
import sys
import tempfile
import time
import unittest
from datetime import datetime, timedelta
from pathlib import Path

import health
import notify
from server import BoardState
from sources import FETCHERS
from store import Store
from test_health import healthy

T0 = datetime(2026, 11, 6, 12, 0)
GCP = {"section": "gcp", "field": "credit", "kind": "missing", "detail": "credit left is unknown"}
AWS = {"section": "aws", "field": "cost", "kind": "stale", "detail": "the cost read is over a day old"}
GCP_LINE = "ALERT gcp.credit: missing, credit left is unknown\n"
AWS_LINE = "ALERT aws.cost: stale, the cost read is over a day old\n"


class Case(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.state = self.dir / "health-notify.json"
        self.sent = []
        self.fail = None

    def run_fake(self, argv, text):
        self.sent.append((argv, text))
        if self.fail:
            raise self.fail

    def notifier(self, command=("fake", "send")):
        return notify.Notifier(self.state, list(command), run=self.run_fake)

    def watch(self, notifier, findings, start: datetime, minutes: float):
        """Observe every 30 s, as the server loop does; returns the log."""
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            for i in range(int(minutes * 2) + 1):
                notifier.observe(findings, start + timedelta(seconds=30 * i))
                notifier.join()
        return out.getvalue()


class LastingTest(Case):
    def test_a_finding_is_sent_after_thirty_minutes_and_only_once(self):
        n = self.notifier()
        self.watch(n, [GCP], T0, 29.5)
        self.assertEqual(self.sent, [])
        self.watch(n, [GCP], T0 + timedelta(minutes=30), 60)
        self.assertEqual(self.sent, [(["fake", "send"], GCP_LINE)])

    def test_a_short_finding_is_never_sent_and_recovery_is_silent(self):
        n = self.notifier()
        self.watch(n, [GCP], T0, 20)
        self.watch(n, [], T0 + timedelta(minutes=20.5), 1)
        self.watch(n, [GCP], T0 + timedelta(minutes=22), 20)
        self.assertEqual(self.sent, [])
        self.watch(n, [GCP], T0 + timedelta(minutes=42.5), 15)
        self.watch(n, [], T0 + timedelta(minutes=58), 60)
        self.assertEqual(len(self.sent), 1)

    def test_findings_that_come_due_together_share_one_run_and_a_later_one_is_alone(self):
        n = self.notifier()
        self.watch(n, [AWS, GCP], T0, 31)
        self.assertEqual([text for _, text in self.sent], [AWS_LINE + GCP_LINE])
        self.sent.clear()
        other = {**GCP, "section": "sites", "field": "funnel"}
        self.watch(n, [AWS, GCP, other], T0 + timedelta(minutes=31.5), 31)
        self.assertEqual([text for _, text in self.sent],
                         ["ALERT sites.funnel: missing, credit left is unknown\n"])

    def test_the_same_finding_waits_a_day_even_after_it_cleared(self):
        n = self.notifier()
        self.watch(n, [GCP], T0, 31)
        self.watch(n, [], T0 + timedelta(hours=1), 1)
        self.watch(n, [GCP], T0 + timedelta(hours=2), 60)
        self.assertEqual(len(self.sent), 1)
        self.watch(n, [GCP], T0 + timedelta(hours=25), 31)
        self.assertEqual(len(self.sent), 2)

    def test_time_nobody_looked_does_not_count(self):
        """A sleeping Mac or a stopped server: the thirty minutes start again."""
        n = self.notifier()
        self.watch(n, [GCP], T0, 5)
        self.watch(n, [GCP], T0 + timedelta(hours=8), 29)
        self.assertEqual(self.sent, [])
        self.watch(n, [GCP], T0 + timedelta(hours=8, minutes=29.5), 2)
        self.assertEqual(len(self.sent), 1)

    def test_state_survives_a_restart(self):
        self.watch(self.notifier(), [GCP], T0, 20)
        self.watch(self.notifier(), [GCP], T0 + timedelta(minutes=22), 9)
        self.assertEqual(len(self.sent), 1)
        self.watch(self.notifier(), [GCP], T0 + timedelta(minutes=33), 60)
        self.assertEqual(len(self.sent), 1)

    def test_an_unreadable_state_file_starts_again(self):
        self.state.write_text("[1]")
        self.watch(self.notifier(), [GCP], T0, 31)
        self.assertEqual(len(self.sent), 1)


class NightTokenSampleTest(Case):
    """No new token sample all night is normal. The same gap in the daytime is not."""

    def samples(self, last_sample: datetime, at: datetime) -> list[dict]:
        """The real findings for a board whose token samples stopped at last_sample."""
        data = healthy(at)
        for cell in data["tokens"]["cells"]:
            cell["sampled_at"] = last_sample.timestamp()
        store = Store(self.dir / "cache")
        for name, value in data.items():
            store.save(name, value, at)
        return health.evaluate(store, FETCHERS, at)

    def run_gap(self, last_sample: datetime, until: datetime):
        notifier = self.notifier()
        at = last_sample
        while at <= until:
            with contextlib.redirect_stdout(io.StringIO()):
                notifier.observe(self.samples(last_sample, at), at)
                notifier.join()
            at += timedelta(minutes=5)

    def test_a_sample_that_stays_old_overnight_sends_nothing(self):
        self.run_gap(datetime(2026, 11, 6, 21, 30), datetime(2026, 11, 7, 9, 0))
        self.assertEqual(len(self.sent), 0, "an overnight gap was sent")

    def test_a_daytime_gap_is_sent_after_the_usual_thirty_minutes(self):
        self.run_gap(datetime(2026, 11, 6, 13, 0), datetime(2026, 11, 6, 13, 55))
        self.assertEqual(self.sent, [])
        self.run_gap(datetime(2026, 11, 6, 13, 0), datetime(2026, 11, 6, 14, 10))
        self.assertEqual(len(self.sent), 1)
        self.assertIn("ALERT tokens.samples: stale", self.sent[0][1])

    def test_a_gap_that_outlasts_the_night_is_sent_in_the_morning(self):
        self.run_gap(datetime(2026, 11, 6, 21, 30), datetime(2026, 11, 7, 9, 40))
        self.assertEqual(len(self.sent), 1)

    def test_a_missing_sample_time_is_still_sent_at_night(self):
        missing = {"section": "tokens", "field": "samples", "kind": "missing", "detail": "no sample time"}
        self.watch(self.notifier(), [missing], datetime(2026, 11, 7, 1, 0), 31)
        self.assertEqual(len(self.sent), 1)

    def test_other_findings_are_still_sent_at_night(self):
        self.watch(self.notifier(), [GCP], datetime(2026, 11, 7, 1, 0), 31)
        self.assertEqual(len(self.sent), 1)


class FailureTest(Case):
    def test_a_failed_run_is_logged_and_retried_after_thirty_minutes(self):
        self.fail = RuntimeError("secret-value")
        n = self.notifier(("fake", "secret-argument"))
        log = self.watch(n, [GCP], T0, 59.5)  # due at 30, next try at 60
        self.assertEqual(len(self.sent), 1)
        self.assertEqual(log.count("board health notify failed: RuntimeError"), 1)
        self.assertNotIn("secret", log)
        self.fail = None
        self.watch(n, [GCP], T0 + timedelta(minutes=60), 5)
        self.assertEqual(len(self.sent), 2)
        self.watch(n, [GCP], T0 + timedelta(minutes=65.5), 60)
        self.assertEqual(len(self.sent), 2)

    def test_the_backoff_survives_a_restart(self):
        self.fail = RuntimeError()
        self.watch(self.notifier(), [GCP], T0, 31)
        self.watch(self.notifier(), [GCP], T0 + timedelta(minutes=32), 20)
        self.assertEqual(len(self.sent), 1)


class CommandTest(Case):
    def test_the_command_gets_the_lines_on_stdin(self):
        target = self.dir / "got"
        script = "import pathlib,sys; pathlib.Path(sys.argv[1]).write_text(sys.stdin.read())"
        notify.run_command([sys.executable, "-c", script, str(target)], GCP_LINE)
        self.assertEqual(target.read_text(), GCP_LINE)

    def test_exit_status_missing_program_and_timeout_are_errors(self):
        with self.assertRaises(Exception):
            notify.run_command([sys.executable, "-c", "raise SystemExit(3)"], GCP_LINE)
        with self.assertRaises(OSError):
            notify.run_command([str(self.dir / "absent")], GCP_LINE)
        started = time.monotonic()
        with self.assertRaises(Exception):
            notify.run_command([sys.executable, "-c", "import time; time.sleep(30)"], GCP_LINE, timeout=0.5)
        self.assertLess(time.monotonic() - started, 10)

    def test_a_slow_command_does_not_hold_up_the_loop_or_run_twice(self):
        calls = []

        def slow(argv, text):
            calls.append(text)
            time.sleep(1)

        n = notify.Notifier(self.state, ["fake"], run=slow)
        n.observe([GCP], T0)
        for i in range(1, 63):
            n.observe([GCP], T0 + timedelta(seconds=30 * i))
        started = time.monotonic()
        n.observe([GCP], T0 + timedelta(seconds=30 * 63))
        self.assertLess(time.monotonic() - started, 0.5)
        n.join()
        self.assertEqual(len(calls), 1)


class ServerTest(Case):
    def board(self, **kwargs):
        data = healthy(T0)
        data["revenue"]["ytd"] = "—"
        self.now = T0
        store = Store(self.dir / "cache")
        fetchers = {name: (lambda name=name: data[name]) for name in FETCHERS}
        return BoardState(store, fetchers, clock=lambda: self.now, **kwargs)

    def refresh_for(self, state, minutes):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            for i in range(minutes * 2 + 1):
                self.now = T0 + timedelta(seconds=30 * i)
                state.refresh()
                if state.notifier:
                    state.notifier.join()
        return out.getvalue()

    def test_without_a_command_nothing_is_run_or_kept(self):
        state = self.board()
        self.refresh_for(state, 40)
        self.assertIsNone(state.notifier)
        self.assertFalse(self.state.exists())

    def test_the_configured_command_gets_lasting_findings(self):
        target = self.dir / "got"
        script = "import pathlib,sys; pathlib.Path(sys.argv[1]).write_text(sys.stdin.read())"
        state = self.board(notify_command=[sys.executable, "-c", script, str(target)])
        self.refresh_for(state, 31)
        self.assertIn("ALERT revenue.totals: missing", target.read_text())
        self.assertIn("revenue.totals", json.dumps(json.loads(self.state.read_text())))

    def test_a_failing_command_leaves_the_board_working(self):
        state = self.board(notify_command=[str(self.dir / "absent")])
        log = self.refresh_for(state, 31)
        self.assertIn("board health notify failed: FileNotFoundError", log)
        self.assertIsNone(state.error)
        self.assertEqual(state.snapshot()[:4], b"\x89PNG")

    def test_a_command_that_is_not_an_argv_list_is_ignored(self):
        for wrong in ("send it", [], [1], {"a": 1}):
            with contextlib.redirect_stdout(io.StringIO()) as out:
                state = self.board(notify_command=wrong)
            self.assertIsNone(state.notifier)
            self.assertIn("health_notify_command ignored", out.getvalue())


if __name__ == "__main__":
    unittest.main()
