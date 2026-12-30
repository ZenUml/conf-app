"""The cloud board's run logs are appended for ever, so they are cut to their newest lines."""
import json
import stat
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import cloud_publish
import cloud_render
import runlog


class RunLogTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        for patch in (mock.patch.object(runlog, "MAX_BYTES", 2000), mock.patch.object(runlog, "KEEP_BYTES", 1000),
                      mock.patch.object(cloud_render, "OUT", self.out), mock.patch("builtins.print")):
            patch.start()
            self.addCleanup(patch.stop)

    def check(self, path: Path, key: str, last):
        self.assertLessEqual(path.stat().st_size, 2000)
        rows = [json.loads(line) for line in path.read_text().splitlines()]  # whole lines only
        self.assertGreater(len(rows), 3)
        self.assertEqual(rows[-1][key], last)
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)

    def test_runs_log_keeps_the_newest_runs(self):
        for n in range(200):
            cloud_render.log_run({"n": n})
        self.check(self.out / "runs.jsonl", "n", 199)

    def test_publish_log_keeps_the_newest_attempts(self):
        log = self.out / "publish.jsonl"
        for n in range(200):  # no config: each attempt logs an error and sends nothing
            cloud_publish.main(["--config", str(self.out / "none.env"), "--log", str(log)], now=1_000_000 + n * 300)
        rows = log.read_text().splitlines()
        self.check(log, "at", json.loads(rows[-1])["at"])
        self.assertIn("1970-01-13T", rows[-1])

    def test_a_small_log_is_left_alone(self):
        log = self.out / "runs.jsonl"
        for n in range(3):
            cloud_render.log_run({"n": n})
        self.assertEqual([json.loads(line)["n"] for line in log.read_text().splitlines()], [0, 1, 2])


if __name__ == "__main__":
    unittest.main()
