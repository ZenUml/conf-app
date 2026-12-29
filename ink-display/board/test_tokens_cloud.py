import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path

from sources import tokens_cloud

UTC = dt.timezone.utc
RESET = dt.datetime(2026, 12, 31, 13, tzinfo=UTC)
START = RESET - dt.timedelta(days=7)


def usage(used):
    return lambda: f"Current week (all models): {used}% used · day 1 of 7 · resets Dec 31, 1pm (UTC)"


def codex_log(root, at, used, reset):
    record = {"timestamp": at.isoformat(), "payload": {"rate_limits": {"primary": {
        "used_percent": used, "window_minutes": 10080, "resets_at": reset.timestamp()}}}}
    with (root / "s.jsonl").open("a") as log:
        log.write(json.dumps(record) + "\n")


def points(data, name):
    cell = next(c for c in data["cells"] if c["name"] == name)
    return {i: v for i, v in enumerate(cell["chart"]) if v is not None}


class TokenHistoryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.history = self.root / "history" / "token-history.json"

    def fetch(self, now, used, cursor=lambda: None):
        return tokens_cloud.fetch(claude=usage(used), sessions=self.root, now=now, history=self.history, cursor=cursor)

    def test_claude_readings_accumulate_into_the_weekly_curve(self):
        self.fetch(START, 0)
        self.fetch(START + dt.timedelta(days=3.5), 40)
        data = self.fetch(RESET - dt.timedelta(minutes=1), 80)
        # 48 slots over the week; 0..50 stands for 0..100% left
        self.assertEqual(points(data, "CLAUDE"), {0: 50, 24: 30, 47: 10})

    def test_a_new_week_starts_an_empty_curve(self):
        self.fetch(START - dt.timedelta(days=7), 90)
        data = self.fetch(START, 0)
        self.assertEqual(points(data, "CLAUDE"), {0: 50})

    def test_codex_curve_comes_from_the_session_logs_of_the_current_window(self):
        codex_log(self.root, START - dt.timedelta(days=1), 90, START + dt.timedelta(days=1))  # earlier window
        codex_log(self.root, START, 0, RESET)
        codex_log(self.root, START + dt.timedelta(days=3.5), 20, RESET)
        data = self.fetch(START + dt.timedelta(days=4), 0)
        self.assertEqual(points(data, "CODEX"), {0: 50, 24: 40})

    def test_codex_readings_survive_an_overwritten_log(self):
        codex_log(self.root, START, 10, RESET)
        self.fetch(START, 0)
        (self.root / "s.jsonl").unlink()  # the synced Mac file holds one record and is replaced
        codex_log(self.root, START + dt.timedelta(days=3.5), 20, RESET)
        data = self.fetch(START + dt.timedelta(days=4), 0)
        self.assertEqual(points(data, "CODEX"), {0: 45, 24: 40})

    def test_cursor_cell_shows_what_is_left_of_its_billing_cycle(self):
        start, end = dt.datetime(2026, 12, 10, tzinfo=UTC), dt.datetime(2027, 1, 10, tzinfo=UTC)
        reply = {"billingCycleStart": str(int(start.timestamp() * 1000)),
                 "billingCycleEnd": str(int(end.timestamp() * 1000)), "planUsage": {"totalPercentUsed": 30.0}}
        data = self.fetch(start + (end - start) / 2, 0, cursor=lambda: reply)
        cursor = data["cells"][-1]
        self.assertEqual((cursor["name"], cursor["percent"], cursor["countdown"], cursor["reset"]),
                         ("CURSOR", "70%", "15d 12h", "10 Jan"))
        self.assertEqual(points(data, "CURSOR"), {24: 35})

    def test_cursor_percent_falls_back_to_spend_over_limit(self):
        reply = {"billingCycleStart": str(int(START.timestamp() * 1000)),
                 "billingCycleEnd": str(int(RESET.timestamp() * 1000)),
                 "planUsage": {"includedSpend": 500, "limit": 2000}}
        data = self.fetch(START, 0, cursor=lambda: reply)
        self.assertEqual(data["cells"][-1]["percent"], "75%")

    def test_no_cursor_login_means_no_cell_and_no_error(self):
        data = self.fetch(START, 0, cursor=lambda: tokens_cloud.read_cursor(self.root / "auth.json"))
        self.assertNotIn("CURSOR", [c["name"] for c in data["cells"]])
        self.assertNotIn("cursor", data.get("errors", {}))


if __name__ == "__main__":
    unittest.main()
