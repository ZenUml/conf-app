"""The header's two disk rows: what each source may say, the levels, and the column they are drawn in."""
import io
import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

from PIL import Image, ImageChops

import cloud_render
import disks
import layout
import server
from store import Store

GB = 1_000_000_000
NOW = datetime(2027, 1, 2, 12, 0).timestamp()
MISSING = {"gb": None, "level": None, "stale": None}
COLUMN = (1170, 60, 1404, 208)  # the two rows, below the battery


def sample(gb, age=0.0):
    return {"root_avail_bytes": int(gb * GB), "sampled_at": NOW - age}


class Files(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        self.latest, self.state = self.tmp / "latest.json", self.tmp / "out/cloud-disk-state.json"
        self.state.parent.mkdir()

    def cloud(self, value=None, now=NOW):
        if value is not None:
            self.latest.write_text(value if isinstance(value, str) else json.dumps(value))
        return disks.cloud_row(self.latest, self.state, now)


class CloudTest(Files):
    def test_the_file_is_the_capacity_job_s_under_home(self):
        self.assertEqual(disks.CLOUD_FILE, Path.home() / ".local/share/cloud-capacity/latest.json")

    def test_a_fresh_reading_is_in_decimal_gigabytes(self):
        self.assertEqual(self.cloud({**sample(50.4), "mem_avail_bytes": 1}), {"gb": 50, "level": None, "stale": None})

    def test_over_thirty_minutes_old_is_stale_and_keeps_the_value(self):
        self.assertIsNone(self.cloud(sample(50, 30 * 60))["stale"])
        row = self.cloud(sample(50, 30 * 60 + 1))
        self.assertEqual((row["gb"], row["stale"]), (50, "11:29"))

    def test_a_reading_a_day_old_shows_its_date(self):
        self.assertEqual(self.cloud(sample(50, 24 * 3600))["stale"], "01-01")

    def test_nothing_usable_is_no_data_never_zero(self):
        self.assertEqual(self.cloud(), MISSING)  # no file
        good = sample(50)
        bad = ["", "{", "[]", "null", "[" * 100_000, '{"sampled_at": 1}',
               {"sampled_at": NOW}, {"root_avail_bytes": 5}, sample(50, -301),
               *({**good, "root_avail_bytes": v} for v in (None, "5", 5.5, True, -1, 10 ** 30)),
               *({**good, "sampled_at": v} for v in (None, "x", True, -1, 10 ** 400, float("nan"), float("inf")))]
        for value in bad:
            with self.subTest(value=str(value)[:60]):
                self.assertEqual(self.cloud(value), MISSING)
        self.assertEqual(self.cloud(sample(50, -300))["gb"], 50)
        self.latest.unlink()
        self.latest.mkdir()
        self.assertEqual(self.cloud(), MISSING)

    def test_levels_with_hysteresis_kept_between_processes(self):
        steps = [(25, None), (20, None), (19.9, "low"), (22.9, "low"), (23, None), (22, None),
                 (9.9, "critical"), (11.9, "critical"), (12, "low"), (22, "low"), (23, None),
                 (5, "critical"), (30, None)]
        for gb, level in steps:  # every call reads the state the one before wrote
            with self.subTest(gb=gb, level=level):
                self.assertEqual(self.cloud(sample(gb))["level"], level)

    def test_a_stale_reading_keeps_its_level(self):
        self.cloud(sample(15))
        self.assertEqual(self.cloud(sample(21, 3600))["level"], "low")

    def test_a_missing_reading_keeps_the_state(self):
        self.cloud(sample(15))
        self.cloud("{")
        self.assertEqual(self.cloud(sample(21))["level"], "low")

    def test_a_damaged_or_unwritable_state_never_fails(self):
        for text in ("{", "[]", '{"level": 5}', "[" * 100_000):
            self.state.write_text(text)
            self.assertIsNone(self.cloud(sample(21))["level"])
        self.state.unlink()
        self.state.mkdir()
        with mock.patch("builtins.print"):
            self.assertEqual(self.cloud(sample(5))["level"], "critical")


class MacTest(unittest.TestCase):
    def row(self, gb, age=0):
        return disks.mac_row({"free_bytes": int(gb * GB), "sampled_at": NOW - age}, NOW)

    def test_levels_and_staleness(self):
        self.assertEqual([self.row(gb)["level"] for gb in (30, 29.9, 10, 9.9)], [None, "low", "low", "critical"])
        self.assertIsNone(self.row(45, 30 * 60)["stale"])
        self.assertEqual(self.row(45, 31 * 60)["stale"], "11:29")

    def test_no_or_absurd_reading_is_no_data(self):
        self.assertEqual(disks.mac_row(None, NOW), MISSING)
        self.assertEqual(disks.mac_row({"free_bytes": 10 ** 30, "sampled_at": NOW}, NOW), MISSING)


class ColumnTest(unittest.TestCase):
    ROW = {"gb": 50, "level": None, "stale": None}
    WORST = {"gb": 999_999, "level": "critical", "stale": "01-01"}

    def page(self, battery=80, **rows):
        png = layout.render_page({}, battery, datetime.fromtimestamp(NOW), set(), **rows)
        return Image.open(io.BytesIO(png)).convert("L")

    def box(self, a, b):
        return ImageChops.difference(a, b).getbbox()

    def test_cloud_above_mac_in_their_own_column_below_the_banner(self):
        empty = self.page()
        cloud, mac = self.page(cloud_disk=self.ROW), self.page(mac_disk=self.ROW)
        a, b = self.box(empty, cloud), self.box(empty, mac)
        for box in (a, b):
            self.assertTrue(box[0] >= 1178 and box[1] >= 96 and box[2] <= 1364 and box[3] <= 206, box)
        self.assertLess(a[3], b[1])

    def test_the_longest_rows_stay_inside_and_apart(self):
        empty = self.page()
        a = self.box(empty, self.page(cloud_disk=self.WORST))
        b = self.box(empty, self.page(mac_disk=self.WORST))
        for box in (a, b):
            self.assertTrue(box[0] >= 1178 and box[1] >= 96 and box[2] <= 1364 and box[3] <= 207, box)
        self.assertLess(a[3], b[1])

    def test_a_number_is_never_cut_short(self):
        drawn = []
        with mock.patch.object(layout.Canvas, "text", lambda s, x, y, v, *a, **k: drawn.append(v)):
            self.page(cloud_disk=self.WORST, mac_disk=self.WORST)
        self.assertEqual(drawn.count("999999 GB"), 2)

    def test_each_state_looks_different(self):
        states = [self.ROW, MISSING, {**self.ROW, "level": "low"}, {**self.ROW, "level": "critical"},
                  {**self.ROW, "stale": "11:00"}, {**self.ROW, "level": "low", "stale": "11:00"},
                  {**self.ROW, "gb": 0}]
        self.assertEqual(len({self.page(cloud_disk=s).tobytes() for s in states}), len(states))

    def test_the_charts_end_before_the_column(self):
        cells = {"cells": [{"chart": [50] * 48, "max": 50}] * 3}
        png = layout.render_page({"tokens": cells}, None, datetime.fromtimestamp(NOW), set())
        page = Image.open(io.BytesIO(png)).convert("L")
        self.assertEqual(page.crop((1170, 0, 1404, 207)).getextrema(), (255, 255))


class RenderTest(Files):
    """cloud_render hands layout one row per source, and neither stands in for the other."""

    def setUp(self):
        super().setUp()
        (self.tmp / "home/inbox").mkdir(parents=True)
        self.drawn: dict = {}
        for patch in (
            mock.patch.object(cloud_render, "OUT", self.tmp / "out"),
            mock.patch.object(cloud_render, "BOARD_HOME", self.tmp / "home"),
            mock.patch.object(disks, "CLOUD_FILE", self.latest),
            mock.patch.object(cloud_render, "fetchers", lambda cost_explorer, out: {}),
            mock.patch.object(cloud_render, "refresh", self.refresh),
            mock.patch.object(cloud_render, "check_health", lambda store, names: []),
            mock.patch.object(cloud_render.layout, "render_page", self.render_page),
            mock.patch("builtins.print"),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def refresh(self, *args):
        return mock.Mock(load=lambda name: None, errors={})

    def render_page(self, *args, **kwargs):
        self.drawn = kwargs
        return b""

    def render(self):
        cloud_render.render(False, datetime.now(), {})
        return self.drawn["cloud_disk"]["gb"], self.drawn["mac_disk"]["gb"]

    def test_one_source_never_fills_in_for_the_other(self):
        now = datetime.now().timestamp()
        self.assertEqual(self.render(), (None, None))
        self.latest.write_text(json.dumps({"root_avail_bytes": 50 * GB, "sampled_at": now}))
        self.assertEqual(self.render(), (50, None))
        self.latest.unlink()
        (self.tmp / "home/inbox/mac-disk.json").write_text(json.dumps({"free_bytes": 45 * GB, "sampled_at": now}))
        self.assertEqual(self.render(), (None, 45))

    def test_a_source_that_blows_up_still_draws(self):
        (self.tmp / "home/inbox/mac-disk.json").write_text("[" * 100_000)
        with mock.patch.object(disks, "cloud_row", side_effect=RuntimeError("x")):
            self.assertEqual(self.render(), (None, None))


class MacServerTest(unittest.TestCase):
    def test_the_mac_server_draws_its_own_disk_and_no_cloud_row(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(server, "render_page", return_value=b"") as draw, \
                mock.patch.object(server.shutil, "disk_usage", return_value=mock.Mock(free=8 * GB)):
            server.BoardState(Store(Path(tmp) / "sections"))._render()
        self.assertEqual(draw.call_args.kwargs, {"mac_disk": {"gb": 8, "level": "critical", "stale": None}})


if __name__ == "__main__":
    unittest.main()
