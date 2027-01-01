"""The Mac's free space on the cloud board: reading, drawing, trend and notifications. Nothing is really sent."""
import io
import json
import subprocess
import tempfile
import time
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

from PIL import Image, ImageChops, ImageDraw

import cloud_render
import section_runner
import layout
import mac_disk

GB = 1_000_000_000
MELBOURNE = ZoneInfo("Australia/Melbourne")


def at(hour: int, minute: int = 0, day: int = 28) -> float:
    return datetime(2026, 12, day, hour, minute, tzinfo=MELBOURNE).timestamp()


def reading(gb: float, when: float) -> dict:
    return {"free_bytes": int(gb * GB), "sampled_at": when}


class ReadingTest(unittest.TestCase):
    def test_only_a_complete_reading_is_read(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "mac-disk.json"
            self.assertIsNone(mac_disk.read(path, at(12)))
            path.write_text(json.dumps(reading(45, at(12))))
            self.assertEqual(mac_disk.read(path, at(12)), reading(45, at(12)))
            for bad in ("", "[]", "{}", '{"free_bytes": "1", "sampled_at": 1}', '{"free_bytes": -1, "sampled_at": 1}',
                        '{"free_bytes": 1, "sampled_at": NaN}', '{"free_bytes": true, "sampled_at": 1}'):
                path.write_text(bad)
                self.assertIsNone(mac_disk.read(path, at(12)), bad)

    def test_a_sample_time_ahead_of_the_clock_is_not_read(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "mac-disk.json"
            path.write_text(json.dumps(reading(45, at(12, 5))))  # the Mac's clock a little ahead
            self.assertEqual(mac_disk.read(path, at(12)), reading(45, at(12, 5)))
            for ahead in (at(12, 6), at(12, day=29), at(12) * 1000):  # the last one is in milliseconds
                path.write_text(json.dumps(reading(45, ahead)))
                self.assertIsNone(mac_disk.read(path, at(12)), ahead)

    def test_decimal_gigabytes_round_half_up(self):
        self.assertEqual([mac_disk.gigabytes(n) for n in (0, 499_999_999, 500_000_000, 44_500_000_000)],
                         [0, 0, 1, 45])

    def test_over_30_minutes_is_stale(self):
        self.assertFalse(mac_disk.is_stale(reading(1, at(12)), at(12, 30)))
        self.assertTrue(mac_disk.is_stale(reading(1, at(12)), at(12, 31)))


class CheckTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        self.sent: list = []
        self.down: set = set()

    def run_command(self, argv, text, timeout=None):
        if argv[0] in self.down:
            raise subprocess.CalledProcessError(1, argv)
        self.sent.append((argv[0], text))

    def check(self, value, now):
        return mac_disk.check(value, self.out, now, {"capacity": ["capacity"], "office": ["office"]}, self.run_command)

    def told(self) -> list:
        """(recipient, rules) of what was sent since the last call."""
        words = {"low10": "低于 10 GB", "low30": "低于 30 GB", "drop": "3 小时内减少", "slow": "24 小时内", "gap": "断更"}
        result = [(to, [rule for rule, word in words.items() if word in text]) for to, text in self.sent]
        self.sent.clear()
        return result

    def feed(self, gb, hour, minute=0, day=28):
        now = at(hour, minute, day)
        self.check(reading(gb, now), now)
        return self.told()

    def test_below_30_tells_capacity_once_until_it_recovers(self):
        self.assertEqual(self.feed(30, 12), [])
        self.assertEqual(self.feed(29.9, 12, 15), [("capacity", ["low30"])])
        self.assertEqual(self.feed(25, 12, 30), [])
        self.assertEqual(self.feed(25, 12, 30, day=30), [])  # no daily repeat
        self.assertEqual(self.feed(35, 13, day=30), [])
        self.assertEqual(self.feed(29, 17, day=30), [("capacity", ["low30"])])

    def test_below_10_also_tells_the_office(self):
        self.assertEqual(self.feed(15, 12), [("capacity", ["low30"])])
        self.assertEqual(self.feed(9, 16), [("capacity", ["low10"]), ("office", ["low10"])])
        self.assertEqual(self.feed(8, 16, 15), [])
        self.assertEqual(self.feed(12, 20), [])
        self.assertEqual(self.feed(9, 20, 15), [("capacity", ["low10"]), ("office", ["low10"])])

    def test_moving_around_a_threshold_does_not_repeat(self):
        self.assertEqual(self.feed(29.9, 8), [("capacity", ["low30"])])
        for hour, gb in ((9, 30.1), (10, 29.9), (11, 34.9), (12, 29)):
            self.assertEqual(self.feed(gb, hour), [], gb)
        self.assertEqual(self.feed(9.9, 16), [("capacity", ["low10", "slow"]), ("office", ["low10"])])
        for hour, gb in ((17, 10.1), (18, 9.9), (19, 11.9), (20, 9)):
            self.assertEqual(self.feed(gb, hour), [], gb)
        self.assertEqual(self.feed(12, 21), [])  # low10 has recovered, low30 has not
        self.assertEqual(self.feed(9, 8, day=30), [("capacity", ["low10"]), ("office", ["low10"])])

    def test_each_recipient_is_told_what_to_do_with_the_reading_time(self):
        now = at(12, 34)
        self.check(reading(9, now), now)
        (_, capacity), (_, office) = self.sent
        for text in (capacity, office):
            self.assertIn("低于 10 GB", text)
            self.assertIn("读数时间 12-28 12:34 墨尔本", text)
        self.assertIn("请查明原因", capacity)
        self.assertNotIn("协调处理", capacity)
        self.assertIn("请协调处理", office)
        self.assertNotIn("查明原因", office)

    def test_the_office_hears_nothing_above_10(self):
        self.assertEqual([to for to, _ in self.feed(20, 12)], ["capacity"])

    def test_losing_10_gb_within_3_hours(self):
        self.assertEqual(self.feed(100, 9), [])
        self.assertEqual(self.feed(91, 10), [])
        self.assertEqual(self.feed(90, 12), [("capacity", ["drop", "slow"])])  # one message for the one fall
        self.assertEqual(self.feed(80, 12, 15), [])  # the same fall
        self.assertEqual(self.feed(80, 15, 30), [])  # recovered: nothing above it in the last 3 h
        self.assertEqual(self.feed(70, 15, 45), [("capacity", ["drop"])])

    def test_moving_around_the_drop_threshold_does_not_repeat(self):
        self.assertEqual(self.feed(100, 9), [])
        self.assertEqual(self.feed(90, 9, 15), [("capacity", ["drop", "slow"])])
        for minute, gb in ((20, 90.1), (25, 90), (30, 90.1), (35, 90), (40, 92), (45, 90)):
            self.assertEqual(self.feed(gb, 9, minute), [], gb)
        self.assertEqual(self.feed(92.1, 9, 50), [])  # under 8 GB lost: cleared
        self.assertEqual(self.feed(90, 9, 55), [("capacity", ["drop"])])

    def test_a_slow_fall_is_not_a_drop(self):
        for hour, gb in ((9, 100), (11, 95), (13, 90), (15, 85)):
            self.assertNotIn("drop", [rule for _, rules in self.feed(gb, hour) for rule in rules])

    def test_a_slow_fall_of_10_gb_within_24_hours_tells_capacity_only(self):
        for hour, gb in ((0, 100), (4, 97.5), (8, 95), (12, 92.5)):
            self.assertEqual(self.feed(gb, hour), [], gb)
        self.assertEqual(self.feed(90, 16), [("capacity", ["slow"])])  # nothing to the office

    def test_9_point_9_gb_within_24_hours_is_not_a_slow_fall(self):
        self.assertEqual(self.feed(100, 0), [])
        self.assertEqual(self.feed(95, 8), [])
        self.assertEqual(self.feed(90.1, 16), [])

    def test_a_slow_fall_is_told_once_and_again_after_it_has_cleared(self):
        self.assertEqual(self.feed(100, 0), [])
        self.assertEqual(self.feed(90, 8), [("capacity", ["slow"])])
        for hour, gb in ((9, 89), (12, 92.9), (16, 90), (20, 85)):  # never back within 7 GB
            self.assertEqual(self.feed(gb, hour), [], gb)
        self.assertEqual(self.feed(93, 21), [])  # 7 GB below the highest: cleared
        self.assertEqual(self.feed(90, 22), [("capacity", ["slow"])])

    def test_only_the_last_24_hours_count(self):
        self.assertEqual(self.feed(100, 9), [])
        self.assertEqual(self.feed(95, 21), [])
        self.assertEqual(self.feed(90, 9, 1, day=29), [])  # 100 GB was 24 h and 1 min ago
        self.assertEqual(self.feed(85, 21, day=29), [("capacity", ["slow"])])  # exactly 24 h after 95 GB

    def test_a_13_hour_gap_in_the_readings(self):
        self.assertEqual(self.feed(100, 20), [])
        now = at(9, day=29)
        self.check(reading(89, now), now)
        (_, text), = self.sent
        self.assertIn("24 小时内", text)
        self.assertIn("下降发生在超过 1 小时的读数空档里", text)

    def test_the_slow_message_names_the_highest_the_current_and_the_fastest_hour(self):
        for gb, hour, minute in ((99, 1, 0), (100, 2, 0), (99, 6, 0), (98, 9, 0), (95, 9, 30), (94, 10, 0),
                                 (93, 10, 15), (91, 14, 0)):
            self.assertEqual(self.feed(gb, hour, minute), [], (hour, minute))
        now = at(18, 5)
        self.check(reading(89.5, now), now)
        (_, text), = self.sent
        self.assertIn("Mac 可用空间 90 GB", text)
        self.assertIn("最高读数 100 GB（12-28 02:00）", text)
        self.assertIn("减少 11 GB", text)
        self.assertIn("读数时间 12-28 18:05 墨尔本", text)
        self.assertIn("下降最快的一小时：12-28 09:00 至 10:00，减少 4 GB", text)
        self.assertIn("请查明原因", text)

    def test_a_missing_or_damaged_trend_file_still_checks_what_is_there(self):
        self.assertEqual(self.feed(100, 9), [])
        trend = self.out / "mac-disk-trend.jsonl"
        trend.unlink()
        self.assertEqual(self.feed(95, 10), [])
        with trend.open("ab") as file:
            file.write(b'\n{"free_bytes": 1\nnot json\n[]\n\xff\xfe\n{"free_bytes": "x", "sampled_at": 1}\n'
                       b'{"free_bytes": 1, "sampled_at": 1' + b"0" * 400 + b"}\n")
        self.assertEqual(self.feed(85, 14), [("capacity", ["slow"])])  # 100 GB is gone, 95 GB is in the file

    def test_an_unreadable_trend_file_falls_back_to_the_state(self):
        (self.out / "mac-disk-state.json").write_text(json.dumps(
            {"recent": [reading(100, at(9)), reading(90, at(10))], "sent": {}}))
        (self.out / "mac-disk-trend.jsonl").mkdir()
        self.check(None, at(10))  # no new reading, so nothing is appended
        self.assertEqual(self.told(), [("capacity", ["drop", "slow"])])

    def test_a_failed_slow_fall_message_is_tried_again(self):
        self.assertEqual(self.feed(100, 0), [])
        self.down = {"capacity"}
        now = at(8)
        self.assertEqual(self.check(reading(90, now), now), ["send_failed:capacity"])
        self.down = set()
        self.assertEqual(self.check(reading(90, now), now + 300), ["sent:capacity"])
        self.assertEqual(self.told(), [("capacity", ["slow"])])
        self.assertEqual(self.check(reading(90, now), now + 600), [])

    def test_two_hours_without_a_reading_in_the_day(self):
        last = reading(50, at(12))
        self.check(last, at(12))
        self.check(last, at(13, 59))
        self.assertEqual(self.told(), [])
        self.check(None, at(14))  # a missing file keeps the last known sample time
        self.assertEqual(self.told(), [("capacity", ["gap"])])
        self.check(last, at(18))
        self.check(last, at(12, day=29))  # still the same silence
        self.assertEqual(self.told(), [])
        self.assertEqual(self.feed(50, 13, day=29), [])
        self.check(reading(50, at(13, day=29)), at(15, day=29))
        self.assertEqual(self.told(), [("capacity", ["gap"])])

    def test_the_night_is_not_counted(self):
        last = reading(50, at(21))
        for now in (at(21), at(23, 30), at(3, day=29), at(8, day=29), at(9, 59, day=29)):
            self.check(last, now)
        self.assertEqual(self.told(), [])
        self.check(last, at(10, day=29))
        self.assertEqual(self.told(), [("capacity", ["gap"])])

    def test_a_stored_sample_ahead_of_the_clock_is_dropped_without_repeating_what_was_told(self):
        for ahead in (at(12, day=29), at(12) * 1000):
            (self.out / "mac-disk-state.json").write_text(json.dumps(
                {"recent": [reading(15, ahead)], "sent": {"capacity": ["low30"]}}))
            self.assertEqual(self.feed(15, 12), [], ahead)  # low30 was already told
            self.assertEqual(self.feed(9, 12, 15), [("capacity", ["low10"]), ("office", ["low10"])], ahead)

    def test_no_reading_ever_is_silent(self):
        self.assertEqual(self.check(None, at(14)), [])
        self.assertEqual(self.told(), [])

    def test_a_failed_send_is_retried_for_that_recipient_only(self):
        self.down = {"office"}
        now = at(12)
        result = self.check(reading(5, now), now)
        self.assertIn("send_failed:office", result)
        self.assertEqual([to for to, _ in self.sent], ["capacity"])
        self.sent.clear()
        self.down = set()
        self.check(reading(5, now), now + 300)
        self.assertEqual([to for to, _ in self.sent], ["office"])

    def test_each_new_reading_is_one_trend_line(self):
        for gb, minute in ((50, 0), (50, 0), (49, 15), (60, 5)):  # the last one is older than what is known
            self.check(reading(gb, at(12, minute)), at(12, 20))
        lines = [json.loads(line) for line in (self.out / "mac-disk-trend.jsonl").read_text().splitlines()]
        self.assertEqual(lines, [reading(50, at(12)), reading(49, at(12, 15))])


class DrawTest(unittest.TestCase):
    NOW = datetime(2026, 12, 28, 12, 0)

    def page(self, **disk):
        return Image.open(io.BytesIO(layout.render_page({}, None, self.NOW, set(), **disk))).convert("L")

    def changed(self, a, b):
        return ImageChops.difference(a, b).getbbox()

    def test_the_value_and_its_stale_mark_sit_under_the_battery(self):
        empty, fresh, stale = self.page(), self.page(disk_free_gb=45), self.page(disk_free_gb=45, disk_stale=True)
        for box in (self.changed(empty, fresh), self.changed(fresh, stale)):
            self.assertIsNotNone(box)
            self.assertTrue(box[0] >= 1281 and box[1] >= 60 and box[3] <= 120, box)

    def test_the_publishers_battery_overlay_keeps_the_value(self):
        before = self.page(disk_free_gb=45, disk_stale=True)
        canvas = layout.Canvas()
        canvas.image = before.copy()
        canvas.d = ImageDraw.Draw(canvas.image)
        layout.draw_header(canvas, None, 80, self.NOW)
        box = self.changed(before, canvas.image)
        self.assertLessEqual(box[3], 60, box)


class CloudRenderTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        (self.out / "home/inbox").mkdir(parents=True)
        self.drawn: dict = {}

        def render_page(*args, **kwargs):
            self.drawn = kwargs
            return b""

        for patch in (
            mock.patch.object(cloud_render, "OUT", self.out),
            mock.patch.object(cloud_render, "BOARD_HOME", self.out / "home"),
            mock.patch.object(cloud_render, "fetchers", lambda cost_explorer, out: {}),
            mock.patch.object(section_runner, "use_mixpanel_account"),
            mock.patch.object(section_runner.atlassian_cloud, "configure"),
            mock.patch.object(cloud_render.layout, "render_page", render_page),
            mock.patch.object(section_runner.mpapi, "_spend", section_runner.mpapi._spend),
            mock.patch("shutil.disk_usage", side_effect=AssertionError("the host disk is not the Mac's")),
            mock.patch("builtins.print"),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def render(self):
        return cloud_render.render(False, datetime.now().replace(second=0, microsecond=0), {})

    def test_no_reading_draws_nothing(self):
        self.render()
        self.assertIsNone(self.drawn["disk_free_gb"])

    def test_a_reading_is_drawn_checked_and_reported_through_the_configured_command(self):
        sent = self.out / "sent"
        (self.out / "home/config.json").write_text(json.dumps(
            {"mac_disk_notify": {"capacity": ["/bin/sh", "-c", 'cat >> "$0"', str(sent)]}}))
        (self.out / "home/inbox/mac-disk.json").write_text(json.dumps(reading(20, 1_700_000_000)))
        findings = self.render()
        self.assertEqual((self.drawn["disk_free_gb"], self.drawn["disk_stale"]), (20, True))
        self.assertIn("低于 30 GB", sent.read_text())
        self.assertIn("mac-disk:sent:capacity", findings)
        self.assertTrue((self.out / "mac-disk-trend.jsonl").exists())

    def test_a_damaged_trend_file_does_not_stop_the_drawing(self):
        (self.out / "mac-disk-trend.jsonl").write_bytes(b"\xff\xfe\nnot json\n")
        (self.out / "home/inbox/mac-disk.json").write_text(json.dumps(reading(45, time.time())))
        findings = self.render()
        self.assertEqual(self.drawn["disk_free_gb"], 45)
        self.assertEqual([f for f in findings if f.startswith("mac-disk:")], [])

    def test_a_sample_time_ahead_of_the_clock_neither_draws_nor_blocks_the_next_reading(self):
        inbox = self.out / "home/inbox/mac-disk.json"
        for ahead in (time.time() + 86_400, time.time() * 1000):
            inbox.write_text(json.dumps(reading(20, ahead)))
            findings = self.render()
            self.assertIsNone(self.drawn["disk_free_gb"], ahead)
            self.assertEqual([f for f in findings if f.startswith("mac-disk:")], [], ahead)
        inbox.write_text(json.dumps(reading(20, time.time())))
        self.render()
        self.assertEqual((self.drawn["disk_free_gb"], self.drawn["disk_stale"]), (20, False))
        self.assertTrue((self.out / "mac-disk-trend.jsonl").exists())


if __name__ == "__main__":
    unittest.main()
