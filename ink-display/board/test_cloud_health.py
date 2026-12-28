"""The cron-driven cloud board finds outdated data by itself and can report it before the process ends."""
import json
import sys
import tempfile
import time
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

import cloud_render
from sources import mpapi, tokens_cloud

START = datetime(2026, 12, 28, 12, 0)


def cells(at: float, *names):
    return {"cells": [{"name": name, "percent": "50%", "sampled_at": at} for name in names]}


class CloudHealthTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        self.clock = START.timestamp()
        self.providers = ("CLAUDE", "CODEX")
        self.sampled_at = None  # None: sampled at the time of the run
        outer = self

        class Clock(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime.fromtimestamp(outer.clock, tz)

        fetchers = {"tokens": lambda: cells(self.sampled_at or self.clock, *self.providers)}
        for patch in (
            mock.patch.object(cloud_render, "OUT", self.out),
            mock.patch.object(cloud_render, "BOARD_HOME", self.out / "board-home"),
            mock.patch.object(cloud_render, "MIXPANEL_STATE", self.out / "mixpanel-state.json"),
            mock.patch.object(cloud_render, "FETCH_STATE", self.out / "fetch-state.json"),
            mock.patch.object(cloud_render, "fetchers", lambda cost_explorer: fetchers),
            mock.patch.object(cloud_render, "use_mixpanel_account"),
            mock.patch.object(cloud_render.atlassian_cloud, "configure"),
            mock.patch.object(cloud_render.layout, "render_page", return_value=b""),
            mock.patch.object(cloud_render.time, "time", lambda: self.clock),
            mock.patch.object(cloud_render, "datetime", Clock),
            mock.patch.object(tokens_cloud, "CURSOR_AUTH", self.out / "cursor-auth.json"),
            mock.patch.object(mpapi, "_spend", mpapi._spend),
            mock.patch.object(mpapi, "_calls", []),
            mock.patch("builtins.print"),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def run_at(self, minutes: int) -> list:
        now = START + timedelta(minutes=minutes)
        self.clock = now.timestamp()
        return cloud_render.render(False, now, {})

    def report(self) -> dict:
        return json.loads((self.out / "health.json").read_text())

    def test_the_two_providers_of_this_host_are_complete(self):
        self.assertEqual(self.run_at(0), [])
        self.assertTrue(self.report()["ok"])

    def test_a_lost_provider_is_found(self):
        self.providers = ("CLAUDE",)
        self.assertEqual(self.run_at(0), ["tokens.cells:missing"])

    def test_a_cursor_login_makes_cursor_expected(self):
        (self.out / "cursor-auth.json").write_text("{}")
        self.assertEqual(self.run_at(0), ["tokens.cells:missing"])

    def test_outdated_data_is_found_and_keeps_its_start_time(self):
        self.sampled_at = START.timestamp()
        self.assertEqual(self.run_at(0), [])
        self.assertEqual(self.run_at(35), ["tokens.samples:stale"])
        self.run_at(40)
        report = self.report()
        self.assertFalse(report["ok"])
        self.assertEqual(report["findings"][0]["since"], (START + timedelta(minutes=35)).isoformat())

    def test_no_destination_means_nothing_is_run_and_no_notify_state(self):
        self.providers = ("CLAUDE",)
        for minutes in range(0, 45, 5):
            self.run_at(minutes)
        self.assertFalse((self.out / "health-notify.json").exists())

    def test_a_configured_command_has_finished_when_the_run_returns(self):
        sent = self.out / "sent.txt"
        script = "import sys,time; t=sys.stdin.read(); time.sleep(0.5); open(sys.argv[1],'a').write(t)"
        (self.out / "board-home").mkdir()
        (self.out / "board-home/config.json").write_text(json.dumps(
            {"health_notify_command": [sys.executable, "-c", script, str(sent)]}))
        self.providers = ("CLAUDE",)
        for minutes in range(0, 30, 5):
            self.run_at(minutes)
        self.assertFalse(sent.exists())  # not yet observed for 30 minutes
        self.run_at(30)
        self.assertEqual(sent.read_text(), "ALERT tokens.cells: missing, a provider is missing or has no value\n")


if __name__ == "__main__":
    unittest.main()
