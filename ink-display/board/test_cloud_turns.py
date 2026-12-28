"""Cron starts a new process each run, so whose turn it is inside the Mixpanel group must come from disk."""
import os
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

import cloud_render
from sources import mpapi

SECTIONS = ("figmamcp", "diagramly", "mixpanel")
DATA = {"daily": [1]}


@unittest.skipUnless(hasattr(os, "fork"), "needs fork")
class TurnsAcrossProcessesTest(unittest.TestCase):
    def run_a_day(self, failing: str) -> dict:
        """One forked process every 5 minutes for 24 h; `failing` always answers 429. Minutes of each success."""
        start = datetime(2026, 12, 28, 0, 0)
        clock = [start.timestamp()]
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            successes = out / "successes"
            successes.touch()

            def fetcher(name):
                def fetch():
                    mpapi._spend()  # a call leaves the board
                    if name == failing:
                        raise mpapi.MixpanelUnavailable("Mixpanel HTTP 429", status=429)
                    with successes.open("a") as log:
                        log.write(f"{name} {int(clock[0] - start.timestamp()) // 60}\n")
                    return DATA
                return fetch

            fetchers = {name: fetcher(name) for name in SECTIONS}
            patches = [
                mock.patch.object(cloud_render, "OUT", out),
                mock.patch.object(cloud_render, "MIXPANEL_STATE", out / "mixpanel-state.json"),
                mock.patch.object(cloud_render, "FETCH_STATE", out / "fetch-state.json"),
                mock.patch.object(cloud_render, "fetchers", lambda cost_explorer: fetchers),
                mock.patch.object(cloud_render, "use_mixpanel_account"),
                mock.patch.object(cloud_render.atlassian_cloud, "configure"),
                mock.patch.object(cloud_render.layout, "render_page", return_value=b""),
                mock.patch.object(cloud_render.time, "time", lambda: clock[0]),
                mock.patch.object(mpapi, "_spend", mpapi._spend),  # render wraps it; restored afterwards
                mock.patch.object(mpapi, "_calls", []),
                mock.patch.dict(mpapi._names_cache, clear=True),
                mock.patch("builtins.print"),
            ]
            for patch in patches:
                patch.start()
            try:
                for run in range(24 * 12):
                    clock[0] = start.timestamp() + run * 300
                    child = os.fork()
                    if child == 0:
                        code = 1
                        try:
                            cloud_render.render(False, start + timedelta(seconds=run * 300), {})
                            code = 0
                        finally:
                            os._exit(code)
                    self.assertEqual(os.waitpid(child, 0)[1], 0, f"run {run} crashed")
            finally:
                for patch in reversed(patches):
                    patch.stop()
            done = [line.split() for line in successes.read_text().splitlines()]
        return {name: [int(minute) for section, minute in done if section == name] for name in SECTIONS}

    def test_one_section_that_always_hits_the_quota_does_not_starve_the_others(self):
        for failing in SECTIONS:
            with self.subTest(failing=failing):
                successes = self.run_a_day(failing)
                for name in set(SECTIONS) - {failing}:
                    gaps = [b - a for a, b in zip([0] + successes[name], successes[name] + [24 * 60])]
                    self.assertTrue(successes[name], f"{name} never succeeded")
                    self.assertLessEqual(max(gaps), 3 * 60, f"{name} turns stale")


if __name__ == "__main__":
    unittest.main()
