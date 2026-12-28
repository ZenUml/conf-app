"""The paid Cost Explorer read happens on the cron run exactly 6 h after the last one, not one run later."""
import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

import cloud_render
from sources import aws

TICK, SIX_HOURS = 300, 6 * 3600
START = datetime(2026, 12, 28, 10, 30).timestamp()


class CostSlotTest(unittest.TestCase):
    def run_ticks(self, ticks: int, delays):
        """One fetch_aws every 5 minutes. delays(tick) -> (seconds before the fetch, seconds of server inventory)."""
        clock = [START]
        billed, stale = [], []

        def run(*args):
            billed.append(int((clock[0] - START) // TICK))
            clock[0] += 3  # one Cost Explorer request
            money = {"UnblendedCost": {"Amount": "1"}}
            return {"ResultsByTime": [{"TimePeriod": {"Start": "2026-12-27T00:00:00Z"}, "Total": money,
                                       "Groups": [{"Keys": ["Usage"], "Metrics": money}]}]}

        def fetch(runner, home):
            now = datetime.fromtimestamp(clock[0]).astimezone()  # aws.fetch takes its time before the inventory
            clock[0] += inventory[0]
            costs = aws.cached_costs(runner, home, now)
            if not costs or costs.get("stale"):
                stale.append(tick)
            return {}

        inventory = [0]
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(cloud_render, "OUT", Path(tmp)), \
                mock.patch.object(cloud_render, "BOARD_HOME", Path(tmp)), \
                mock.patch.object(cloud_render.time, "time", lambda: clock[0]), \
                mock.patch.object(aws, "run", run), mock.patch.object(aws, "fetch", fetch), \
                mock.patch.object(aws, "COST_SECONDS", aws.COST_SECONDS):
            for tick in range(ticks):
                before, inventory[0] = delays(tick)
                clock[0] = START + tick * TICK + before
                cloud_render.fetch_aws(True)
        return billed, stale

    def check(self, delays):
        billed, stale = self.run_ticks(2 * 288, delays)
        self.assertEqual(stale, [], "a run showed the old figure as stale")
        self.assertEqual(billed, [tick for tick in range(0, 2 * 288, 72) for _ in range(2)])

    def test_each_read_is_six_hours_after_the_last_with_two_requests(self):
        self.check(lambda tick: (2, 20))

    def test_a_slow_read_followed_by_a_quick_one_does_not_slip(self):
        # the read 6 h ago started and was billed later in its run than this run does it
        self.check(lambda tick: (40, 90) if tick % 144 == 0 else (1, 15))

    def test_a_late_tick_before_the_slot_neither_reads_nor_marks_stale(self):
        self.check(lambda tick: (60, 20) if tick % 72 == 71 else (1, 20))


if __name__ == "__main__":
    unittest.main()
