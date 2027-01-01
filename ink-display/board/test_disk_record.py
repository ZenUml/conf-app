"""The Mac's disk recorder. Only temporary directories are walked; the machine commands are faked."""
import datetime
import errno
import json
import os
import plistlib
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

import disk_record

GB = disk_record.GB
MACHINE = {"volume_free_bytes": {"/": 1}, "swap_bytes": None, "local_snapshots": 0, "processes": {"x": 1}}
FACTS = {"apfs_volumes": [{"device": "disk9s1", "name": "Demo", "roles": ["Data"], "used_bytes": 5}],
         "swap_bytes": {"used": 7}, "local_snapshots": 2}


def reading(gb, at):
    return {"free_bytes": int(gb * GB), "sampled_at": at}


class Recording(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.out, self.home = self.root / "out", self.root / "home"
        (self.home / "Library/Application Support/App").mkdir(parents=True)
        (self.home / "Library/Application Support/App/data").write_bytes(b"x" * 8192)
        (self.home / "Library/Application Support/com.apple.private").mkdir()
        (self.home / ".codex").mkdir()
        (self.home / ".codex/thread_history_1.sqlite").write_bytes(b"x" * 100)
        self.tmp, self.var = self.root / "tmp", self.root / "var"
        self.tmp.mkdir()
        self.var.mkdir()
        self.diagnostics = self.root / "diagnostics"
        self.diagnostics.mkdir()
        (self.diagnostics / "log").write_bytes(b"x" * 8192)
        self.writes = [(1, 10, "demo-writer", 100)]
        patches = (mock.patch.object(disk_record, "baseline_facts", lambda: dict(FACTS)),
                   mock.patch.object(disk_record, "process_writes",
                                     lambda: {"processes": list(self.writes), "unreadable": 3}),
                   mock.patch.object(disk_record, "deleted_open_files",
                                     lambda: {"status": "ok", "unreadable_processes": 3,
                                              "files": [{"process": "demo-holder", "bytes": 60_000_000}]}),
                   mock.patch.object(disk_record, "TMP", self.tmp), mock.patch.object(disk_record, "VAR_FOLDERS", self.var),
                   mock.patch.object(disk_record, "folders", lambda home: [home / ".codex", self.diagnostics]),
                   mock.patch.object(disk_record, "machine", lambda facts=None: MACHINE),
                   mock.patch.object(disk_record, "DIAGNOSTICS", self.diagnostics))
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def run_reading(self, gb, at):
        return [json.loads(path.read_text()) for path in disk_record.run(self.out, self.home, reading(gb, at))]

    def later(self, seconds, gb, at):
        with mock.patch.object(disk_record.time, "time", return_value=self.started + seconds):
            return [(made["trigger"], made["tier"]) for made in self.run_reading(gb, at)]

    def test_first_reading_records_a_full_one_without_a_scene(self):
        (made,) = self.run_reading(80, 1000)
        self.assertEqual((made["trigger"], made["tier"], made["complete"]), ("hourly", "full", True))
        self.assertNotIn("scene", made)
        self.assertEqual(made["databases"][str(self.home / ".codex/thread_history_1.sqlite")],
                         {"status": "ok", "bytes": 100})
        support = self.home / "Library/Application Support"
        self.assertGreaterEqual(made["application_support"][str(support / "App")]["bytes"], 8192)
        self.assertEqual(made["application_support"][str(support / "com.apple.private")],
                         {"status": "incomplete", "reasons": ["protected-not-read"]})

    def test_each_orca_worktree_is_measured_on_its_own(self):
        tree = self.home / "orca/workspaces/repo/tree"
        tree.mkdir(parents=True)
        (tree / "data").write_bytes(b"x" * 8192)
        (self.home / "orca/workspaces/stray-file").write_text("x")
        (made,) = self.run_reading(80, 1000)
        self.assertEqual(list(made["orca_workspaces"]), [str(tree)])
        self.assertGreaterEqual(made["orca_workspaces"][str(tree)]["bytes"], 8192)

    def test_sudden_drop_records_at_once_with_machine_facts(self):
        self.run_reading(80, 1000)
        self.assertEqual(self.run_reading(79.000000001, 1240), [])  # just under 1 GB, hourly not due
        (made,) = self.run_reading(78, 1480)
        self.assertEqual((made["trigger"], made["tier"]), ("drop", "full"))
        self.assertEqual(made["scene"]["processes"], MACHINE["processes"])
        self.assertEqual((made["previous_reading"]["sampled_at"], made["reading"]["sampled_at"]), (1240, 1480))

    def test_rise_of_exactly_one_gigabyte_records(self):
        self.run_reading(80, 1000)
        (made,) = self.run_reading(81, 1240)
        self.assertEqual(made["trigger"], "rise")
        self.assertIn("scene", made)

    def test_an_old_reading_is_ignored(self):
        self.run_reading(80, 1000)
        self.assertEqual(self.run_reading(10, 900), [])

    def test_light_every_hour_and_full_every_six_hours(self):
        self.started = time.time()
        self.assertEqual(self.later(0, 80, 1000), [("hourly", "full")])
        self.assertEqual(self.later(1800, 80, 2000), [])
        self.assertEqual(self.later(3600, 80, 3000), [("hourly", "light")])
        self.assertEqual(self.later(6 * 3600, 80, 4000), [("hourly", "full")])

    def test_a_second_change_within_30_minutes_is_light_only(self):
        self.started = time.time()
        self.later(0, 80, 1000)
        self.assertEqual(self.later(240, 78, 1240), [("drop", "full")])
        self.assertEqual(self.later(480, 80, 1480), [("rise", "light")])
        self.assertEqual(self.later(240 + 1800, 78, 1720), [("drop", "full")])

    def test_a_clock_set_back_does_not_pause_scheduled_records(self):
        self.started = time.time()
        self.later(10 * 86400, 80, 1000)  # the clock was a long way ahead
        self.assertEqual(self.later(0, 80, 2000), [("hourly", "full")])
        self.assertEqual(self.later(1800, 80, 3000), [])
        self.assertEqual(self.later(3600, 80, 4000), [("hourly", "light")])
        self.assertEqual(self.later(3600 - 60, 80, 5000), [])  # a small correction brings nothing forward

    def test_a_clock_set_back_does_not_pause_light_records_alone(self):
        self.started = time.time()
        self.later(0, 80, 1000)
        self.assertEqual(self.later(3600, 80, 2000), [("hourly", "light")])
        self.assertEqual(self.later(1000, 80, 3000), [("hourly", "light")])  # only the light time is ahead

    def test_a_clock_set_back_does_not_hold_back_the_full_record_of_a_change(self):
        self.started = time.time()
        self.later(10 * 86400, 80, 1000)
        self.assertEqual(self.later(10 * 86400 + 240, 78, 1240), [("drop", "full")])
        self.assertEqual(self.later(480, 80, 1480)[0], ("rise", "full"))

    def test_a_clock_set_back_does_not_stop_change_detection(self):
        for back in (240, 300, 360, 600, 1800, 3500, 10 * 86400):
            with self.subTest(back=back):
                self.out = self.root / f"out-{back}"
                self.started = time.time()
                now = int(self.started)
                self.later(0, 80, now)
                # The recorder starts a few seconds after the sample.
                self.assertEqual(self.later(240 - back, 70, now + 240 - back - 3)[0][0], "drop")
                self.assertEqual(self.later(480 - back, 80, now + 480 - back - 3)[0][0], "rise")

    def test_a_delayed_older_reading_is_ignored(self):
        self.started = time.time()
        now = int(self.started)
        self.later(0, 80, now)
        self.assertEqual(self.later(600, 70, now - 600), [])
        self.assertEqual(self.later(120, 70, now - 2), [])  # 122 s old: just late enough

    def test_a_light_record_holds_no_slow_folder(self):
        self.started = time.time()
        self.later(0, 80, 1000)
        with mock.patch.object(disk_record.time, "time", return_value=self.started + 3600):
            (made,) = self.run_reading(80, 4600)
        self.assertEqual(sorted(made["folders"]), sorted([str(self.tmp), str(self.var)]))
        self.assertNotIn("application_support", made)
        self.assertNotIn("orca_workspaces", made)
        self.assertIn(str(self.home / ".codex/thread_history_1.sqlite"), made["databases"])

    def test_tmp_and_var_folders_are_listed_and_small_entries_merged(self):
        user = self.var / "ab/demo-user"
        for folder in (self.tmp / "demo-big", self.tmp / "demo-small", self.tmp / "demo-tiny",
                       user / "T/demo-app", user / "T/demo-cache", user / "C", user / "X"):
            folder.mkdir(parents=True)
        for big in (self.tmp / "demo-big/data", user / "T/demo-app/data", user / "C/data"):
            big.write_bytes(b"x" * 262144)
        # Above what empty directories take (4096 bytes each on ext4, none on APFS).
        with mock.patch.object(disk_record, "SMALL", 65536):
            (made,) = self.run_reading(80, 1000)
        self.assertEqual(sorted(made["tmp_children"]),
                         sorted([disk_record.SMALL_NAME, str(self.tmp / "demo-big")]))
        self.assertEqual(made["tmp_children"][disk_record.SMALL_NAME]["entries"], 2)
        self.assertEqual(sorted(made["var_folders"]),
                         sorted([disk_record.SMALL_NAME, str(user / "C"), str(user / "T")]))  # X is small
        self.assertEqual(sorted(made["var_temporary"]),
                         sorted([disk_record.SMALL_NAME, str(user / "T/demo-app")]))
        self.assertGreaterEqual(made["folders"][str(self.var)]["bytes"], 2 * 262144)

    @unittest.skipIf(os.geteuid() == 0, "root reads everything")
    def test_an_unreadable_entry_is_listed_not_merged(self):
        locked = self.tmp / "demo-locked"
        locked.mkdir()
        locked.chmod(0)
        self.addCleanup(locked.chmod, 0o700)
        (made,) = self.run_reading(80, 1000)
        self.assertEqual(made["tmp_children"][str(locked)]["status"], "incomplete")
        self.assertNotEqual(made["tmp_children"][str(locked)].get("at_least_bytes"), 0)
        self.assertEqual(made["folders"][str(self.tmp)]["status"], "incomplete")

    def test_a_change_during_a_recording_is_queued_not_lost(self):
        self.run_reading(80, 1000)
        with disk_record.Lock(self.out / "record.lock", wait=False) as held:
            self.assertTrue(held)
            self.assertEqual(self.run_reading(70, 1240), [])  # at most one recorder
        self.assertEqual([made["trigger"] for made in self.run_reading(70, 1480)], ["drop"])

    def test_scene_is_collected_at_the_drop_even_while_a_recording_runs(self):
        self.run_reading(80, 1000)
        drop_time = time.time() + 10
        with disk_record.Lock(self.out / "record.lock", wait=False):
            with mock.patch.object(disk_record.time, "time", return_value=drop_time):
                self.assertEqual(self.run_reading(70, 1240), [])
        with mock.patch.object(disk_record.time, "time", return_value=drop_time + 500):
            (made,) = self.run_reading(70, 1480)
        self.assertEqual(made["scene"]["collected_at"], int(drop_time))
        self.assertEqual(made["scene"]["processes"], MACHINE["processes"])
        self.assertEqual(made["scene"]["databases"][str(self.home / ".codex/thread_history_1.sqlite")]["bytes"], 100)

    def test_a_change_is_kept_when_its_record_cannot_be_written(self):
        self.run_reading(80, 1000)
        real = disk_record.write

        def full_disk(path, document):
            if path.name.startswith("diskrec-"):
                raise OSError(errno.ENOSPC, "no space")
            real(path, document)

        with mock.patch.object(disk_record, "write", full_disk):
            self.assertRaises(OSError, self.run_reading, 70, 1240)
        (made,) = self.run_reading(70, 1480)
        self.assertEqual((made["trigger"], made["tier"], made["reading"]["sampled_at"]), ("drop", "full", 1240))
        self.assertEqual(self.run_reading(70, 1720), [])

    def test_a_failing_state_write_leaves_no_partial_records(self):
        self.run_reading(80, 1000)
        before = sorted(self.out.glob("diskrec-*"))
        real, previous = disk_record.write, [""]

        def state_fails_after_a_record(path, document):
            last, previous[0] = previous[0], path.name
            if path.name == "state.json" and last.startswith("diskrec-"):
                raise OSError(errno.ENOSPC, "no space")
            real(path, document)

        with mock.patch.object(disk_record, "write", state_fails_after_a_record):
            for at in (1240, 1480, 1720):
                self.assertRaises(OSError, self.run_reading, 70, at)
        self.assertEqual(sorted(self.out.glob("diskrec-*")), before)
        (made,) = self.run_reading(70, 1960)
        self.assertEqual((made["trigger"], made["reading"]["sampled_at"]), ("drop", 1240))

    def test_noting_a_scene_is_bounded_by_an_alarm(self):
        order = []
        self.run_reading(80, 1000)
        with mock.patch.object(disk_record.signal, "alarm", lambda seconds: order.append(seconds)), \
                mock.patch.object(disk_record, "machine", lambda facts=None: order.append("scene") or dict(MACHINE)):
            self.run_reading(70, 1240)
        self.assertGreater(order[0], 0)
        self.assertLess(order.index(order[0]), order.index("scene"))
        self.assertEqual(order[-1], 0)

    def test_a_reading_from_the_future_does_not_stop_detection(self):
        now = int(time.time())
        self.run_reading(80, 10**10)
        self.run_reading(80, now)
        self.assertEqual([made["trigger"] for made in self.run_reading(70, now + 1)], ["drop"])

    def test_a_bad_record_name_does_not_stop_cleanup(self):
        self.out.mkdir()
        (self.out / "diskrec-20261399T000000Z-drop.json").write_text("x")
        (self.out / "diskrec-20200101T000000Z-drop.json").write_text("x")
        disk_record.clean(self.out, time.time())
        self.assertEqual(os.listdir(self.out), ["diskrec-20261399T000000Z-drop.json"])

    @unittest.skipIf(os.geteuid() == 0, "root reads everything")
    def test_an_entry_that_cannot_be_entered_is_not_missing_or_zero(self):
        closed = self.tmp / "demo-closed"
        closed.mkdir()
        (closed / "data").write_bytes(b"x" * 8192)
        closed.chmod(0o400)  # listable, not searchable
        self.addCleanup(closed.chmod, 0o700)
        found = disk_record.measure(closed / "data", time.monotonic() + 60)
        self.assertEqual((found["status"], found["reasons"]), ("incomplete", ["permission"]))
        self.assertEqual(disk_record.children(closed, time.monotonic() + 60, set())[str(closed / "data")], found)

    def test_a_symlinked_target_is_neither_followed_nor_sized(self):
        outside = self.root / "outside"
        (outside / "tree").mkdir(parents=True)
        (self.home / "orca/workspaces").mkdir(parents=True)
        (self.home / "orca/workspaces/demo-repo").symlink_to(outside)
        (self.home / ".claude").symlink_to(outside)
        with mock.patch.object(disk_record, "folders", lambda home: [home / ".claude"]):
            (made,) = self.run_reading(80, 1000)
        link = {"status": "incomplete", "reasons": ["symlink"]}
        self.assertEqual(made["folders"][str(self.home / ".claude")], link)
        self.assertEqual(made["orca_workspaces"], {str(self.home / "orca/workspaces/demo-repo"): link})

    def test_a_symlinked_worktree_root_is_not_followed(self):
        outside = self.root / "outside"
        (outside / "workspaces/repo/tree").mkdir(parents=True)
        for link, target in (("orca/workspaces", outside / "workspaces"), ("orca", outside)):
            with self.subTest(link=link):
                path = self.home / link
                path.parent.mkdir(exist_ok=True)
                path.symlink_to(target)
                self.assertEqual(dict(disk_record.worktrees(self.home, time.monotonic() + 60)),
                                 {str(self.home / "orca/workspaces"): {"status": "incomplete", "reasons": ["symlink"]}})
                path.unlink()
                if link == "orca/workspaces":
                    path.parent.rmdir()

    def test_a_symlinked_application_support_is_not_followed(self):
        outside = self.root / "outside"
        (outside / "Application Support/App").mkdir(parents=True)
        for link, target in (("Library/Application Support", outside / "Application Support"), ("Library", outside)):
            with self.subTest(link=link):
                home = self.root / f"home-{target.name}"
                path = home / link
                path.parent.mkdir(parents=True)
                path.symlink_to(target)
                self.assertEqual(dict(disk_record.named_children(home / "Library/Application Support", time.monotonic() + 60)),
                                 {str(home / "Library/Application Support"):
                                  {"status": "incomplete", "reasons": ["symlink"]}})

    def test_a_full_record_lists_each_cache(self):
        caches = self.home / "Library/Caches"
        for name in ("demo-big", "demo-small", "demo-tiny", "com.apple.demo", "CloudKit"):
            (caches / name).mkdir(parents=True)
        (caches / "demo-big/data").write_bytes(b"x" * 262144)
        with mock.patch.object(disk_record, "SMALL", 65536):
            (made,) = self.run_reading(80, 1000)
        skipped = {"status": "incomplete", "reasons": ["protected-not-read"]}
        listed = made["caches_children"]
        self.assertEqual(sorted(listed), sorted([disk_record.SMALL_NAME, str(caches / "demo-big"),
                                                 str(caches / "com.apple.demo"), str(caches / "CloudKit")]))
        self.assertEqual((listed[str(caches / "com.apple.demo")], listed[str(caches / "CloudKit")]),
                         (skipped, skipped))
        self.assertEqual(listed[disk_record.SMALL_NAME]["entries"], 2)
        total = made["folders"][str(caches)]
        self.assertEqual((total["status"], total["reasons"]), ("incomplete", ["protected-not-read"]))
        self.assertGreaterEqual(total["at_least_bytes"], 262144)

    def test_slow_caches_leave_time_for_the_rest_of_the_record(self):
        (self.home / "Library/Caches/demo").mkdir(parents=True)
        with mock.patch.object(disk_record, "CACHES_SECONDS", 0, create=True):
            (made,) = self.run_reading(80, 1000)
        self.assertEqual(made["caches_children"][str(self.home / "Library/Caches/demo")],
                         {"status": "incomplete", "reasons": ["timeout"]})
        self.assertEqual(made["folders"][str(self.diagnostics)]["status"], "ok")

    def test_a_protected_cache_is_never_opened(self):
        (self.home / "Library/Caches/com.apple.demo").mkdir(parents=True)
        real, listing, opened = os.scandir, os.listdir, []
        with mock.patch.object(disk_record.os, "scandir", lambda path: opened.append(str(path)) or real(path)), \
                mock.patch.object(disk_record.os, "listdir", lambda path: opened.append(str(path)) or listing(path)):
            self.run_reading(80, 1000)
        self.assertIn(str(self.diagnostics), opened)
        self.assertEqual([path for path in opened if "com.apple." in path], [])

    def test_a_volume_mounted_in_caches_is_not_counted(self):
        caches = self.home / "Library/Caches"
        (caches / "mounted").mkdir(parents=True)
        real = os.lstat

        def other_volume(path):
            info = real(path)
            if str(path) != str(caches / "mounted"):
                return info
            return mock.Mock(st_dev=info.st_dev + 1, st_mode=info.st_mode, st_nlink=1, st_blocks=info.st_blocks)

        with mock.patch.object(disk_record.os, "lstat", other_volume):
            total, found = disk_record.caches(self.home, time.monotonic() + 60)
        self.assertEqual((total, found), ({"status": "ok", "bytes": 0}, {}))

    def test_a_file_linked_into_two_caches_counts_once(self):
        caches = self.home / "Library/Caches"
        (caches / "one").mkdir(parents=True)
        (caches / "two").mkdir()
        (caches / "one/data").write_bytes(b"x" * 262144)
        os.link(caches / "one/data", caches / "two/data")
        total, _ = disk_record.caches(self.home, time.monotonic() + 60)
        self.assertGreaterEqual(total["bytes"], 262144)
        self.assertLess(total["bytes"], 2 * 262144)

    def test_missing_or_symlinked_caches_are_not_sized_as_zero(self):
        caches = self.home / "Library/Caches"
        (made,) = self.run_reading(80, 1000)
        self.assertEqual((made["folders"][str(caches)], made["caches_children"]), ({"status": "missing"}, {}))
        outside = self.root / "outside"
        (outside / "demo").mkdir(parents=True)
        caches.symlink_to(outside)
        self.out = self.root / "out-linked"
        (made,) = self.run_reading(80, 1000)
        self.assertEqual((made["folders"][str(caches)], made["caches_children"]),
                         ({"status": "incomplete", "reasons": ["symlink"]}, {}))

    def test_a_full_record_holds_the_size_of_the_diagnostics_logs(self):
        (made,) = self.run_reading(80, 1000)
        found = made["folders"][str(self.diagnostics)]
        self.assertEqual(found["status"], "ok")
        self.assertGreaterEqual(found["bytes"], 8192)

    @unittest.skipIf(os.geteuid() == 0, "root reads everything")
    def test_unreadable_diagnostics_logs_are_incomplete_never_zero(self):
        self.diagnostics.chmod(0)
        self.addCleanup(self.diagnostics.chmod, 0o700)
        (made,) = self.run_reading(80, 1000)
        found = made["folders"][str(self.diagnostics)]
        self.assertEqual((found["status"], found["reasons"]), ("incomplete", ["permission"]))
        self.assertNotIn("bytes", found)
        self.assertNotEqual(found.get("at_least_bytes"), 0)

    def test_timeout_is_incomplete_never_zero(self):
        walk = disk_record.Walk(time.monotonic() - 1)
        walk.tree(self.home)
        found = disk_record.result(walk)
        self.assertEqual((found["status"], found["reasons"]), ("incomplete", ["timeout"]))
        self.assertNotIn("bytes", found)
        self.assertNotEqual(found.get("at_least_bytes"), 0)
        self.assertEqual(disk_record.measure(self.home, time.monotonic() - 1),
                         {"status": "incomplete", "reasons": ["timeout"]})

    @unittest.skipIf(os.geteuid() == 0, "root reads everything")
    def test_no_permission_is_incomplete_never_zero(self):
        locked = self.home / ".codex/locked"
        locked.mkdir()
        (locked / "hidden").write_bytes(b"x" * 4096)
        locked.chmod(0)
        self.addCleanup(locked.chmod, 0o700)
        for path in (self.home / ".codex", locked):
            found = disk_record.measure(path, time.monotonic() + 60)
            self.assertEqual((found["status"], found["reasons"]), ("incomplete", ["permission"]), path)
            self.assertNotIn("bytes", found)
            self.assertNotEqual(found.get("at_least_bytes"), 0)

    def test_symlinks_are_not_followed(self):
        outside = self.root / "outside"
        outside.write_bytes(b"x" * 1_000_000)
        before = disk_record.measure(self.home / ".codex", time.monotonic() + 60)["bytes"]
        (self.home / ".codex/link").symlink_to(outside)
        self.assertLess(disk_record.measure(self.home / ".codex", time.monotonic() + 60)["bytes"], before + 100_000)

    def test_cleanup_removes_only_its_own_records_older_than_seven_days(self):
        self.out.mkdir()
        now = time.time()

        def name(days, suffix=".json"):
            made = datetime.datetime.fromtimestamp(now - days * 86400, datetime.timezone.utc)
            return f"diskrec-{made:%Y%m%dT%H%M%S}Z-drop{suffix}"

        gone = [name(8), name(30, ".json.tmp")]
        kept = [name(6), "notes.json", "diskrec-mine.json", "state.json", name(9, ".txt")]
        for file in gone + kept:
            (self.out / file).write_text("x")
        (self.out / name(10)).mkdir()
        disk_record.clean(self.out, now)
        self.assertEqual(sorted(os.listdir(self.out)), sorted(kept + [name(10)]))


    def lines(self):
        return [json.loads(line) for path in sorted(self.out.glob("readings-*.jsonl"))
                for line in path.read_text().splitlines()]

    def test_every_reading_stores_volumes_swap_and_snapshots(self):
        self.run_reading(80, 1000)
        self.assertEqual(self.run_reading(80, 1240), [])  # no record is due
        self.assertEqual([line["sampled_at"] for line in self.lines()], [1000, 1240])
        self.assertEqual(self.lines()[1], dict(FACTS, sampled_at=1240, free_bytes=80 * GB))

    def test_an_event_lists_who_wrote_since_the_reading_before(self):
        self.writes = [(1, 10, "demo-writer", 100), (2, 20, "demo-idle", 50), (3, 30, "demo-reused", 900)]
        self.run_reading(80, 1000)
        self.writes = [(1, 10, "demo-writer", 700), (2, 20, "demo-idle", 50), (3, 99, "demo-new", 40)]
        (made,) = self.run_reading(70, 1240)
        writers = made["scene"]["writers"]
        self.assertEqual((writers["status"], writers["unreadable_processes"]), ("ok", 3))
        self.assertEqual(writers["top"], [{"process": "demo-writer", "bytes": 600}, {"process": "demo-new", "bytes": 40}])
        self.assertLessEqual(writers["since"], writers["until"])

    def test_only_the_top_20_writers_and_only_one_baseline_are_kept(self):
        self.run_reading(80, 1000)
        self.writes = [(pid, 1, f"demo-{pid}", pid * 10) for pid in range(1, 31)]
        (made,) = self.run_reading(70, 1240)
        top = made["scene"]["writers"]["top"]
        self.assertEqual((len(top), top[0]), (20, {"process": "demo-30", "bytes": 300}))
        baseline = json.loads((self.out / "writers.json").read_text())
        self.assertEqual(len(baseline["processes"]), 30)
        self.assertNotIn("demo", json.dumps(baseline))  # numbers only

    def test_an_event_records_deleted_open_files(self):
        self.run_reading(80, 1000)
        (made,) = self.run_reading(70, 1240)
        self.assertEqual(made["scene"]["deleted_open_files"]["files"],
                         [{"process": "demo-holder", "bytes": 60_000_000}])

    def test_a_failing_item_marks_only_itself(self):
        def broken():
            raise OSError("demo")

        self.run_reading(80, 1000)
        with mock.patch.object(disk_record, "process_writes", broken), \
                mock.patch.object(disk_record, "deleted_open_files", broken):
            (made,) = self.run_reading(70, 1240)
        self.assertEqual(made["scene"]["writers"], {"status": "failed"})
        self.assertEqual(made["scene"]["deleted_open_files"], {"status": "failed"})
        self.assertEqual(self.lines()[-1]["local_snapshots"], 2)

    def test_a_hanging_item_is_given_up(self):
        release = threading.Event()
        self.addCleanup(release.set)
        self.run_reading(80, 1000)
        with mock.patch.object(disk_record, "deleted_open_files", release.wait), \
                mock.patch.object(disk_record, "ITEM_SECONDS", 0.2):
            (made,) = self.run_reading(70, 1240)
        self.assertEqual(made["scene"]["deleted_open_files"], {"status": "failed"})
        self.assertEqual(made["scene"]["writers"]["status"], "ok")

    def test_a_readings_log_that_cannot_be_written_does_not_stop_detection(self):
        self.run_reading(80, 1000)
        for path in self.out.glob("readings-*"):
            path.unlink()
            path.mkdir()
        self.assertEqual([made["trigger"] for made in self.run_reading(70, 1240)], ["drop"])

    def test_cleanup_removes_reading_logs_older_than_seven_days(self):
        self.out.mkdir()
        now = time.time()
        names = {days: f"readings-{datetime.datetime.fromtimestamp(now - days * 86400, datetime.timezone.utc):%Y%m%d}.jsonl"
                 for days in (0, 6, 8)}
        for name in names.values():
            (self.out / name).write_text("{}")
        disk_record.clean(self.out, now)
        self.assertEqual(sorted(os.listdir(self.out)), sorted([names[0], names[6]]))

    def test_recently_changed_worktrees_are_measured_first(self):
        root = self.home / "orca/workspaces/repo"
        for name in ("a-old", "b-deep", "c-top"):
            (root / name / "folder").mkdir(parents=True)
            (root / name / "folder/data").write_text("x")
        for path in sorted(root.rglob("*"), reverse=True):
            os.utime(path, (1000, 1000))
        os.utime(root / "b-deep/folder/data", (3000, 3000))  # a change two levels down
        os.utime(root / "c-top/folder", (2000, 2000))
        self.assertEqual([Path(path).name for path, _ in disk_record.worktrees(self.home, time.monotonic() + 60)],
                         ["b-deep", "c-top", "a-old"])
        late = dict(disk_record.worktrees(self.home, time.monotonic() - 1))
        self.assertEqual({found["status"] for found in late.values()}, {"incomplete"})
        self.assertEqual(len(late), 3)


class Items(unittest.TestCase):
    """The real collectors. Only this test's own process and files are asserted on."""

    def test_volumes_come_from_the_diskutil_plist(self):
        plist = plistlib.dumps({"Containers": [{"Volumes": [
            {"DeviceIdentifier": "disk9s1", "Name": "Demo", "Roles": ["Data"], "CapacityInUse": 5}]}]}).decode()
        with mock.patch.object(disk_record, "output", lambda *command: plist):
            self.assertEqual(disk_record.apfs_volumes(), FACTS["apfs_volumes"])
        for text in (None, "not a plist"):
            with mock.patch.object(disk_record, "output", lambda *command: text):
                self.assertIsNone(disk_record.apfs_volumes())

    def test_a_capacity_that_fails_or_hangs_is_null_and_nothing_else(self):
        release = threading.Event()
        self.addCleanup(release.set)

        def capacity(constant):
            if "Important" in constant:
                raise OSError("demo")
            release.wait()

        with mock.patch.object(disk_record, "volume_capacity", capacity), \
                mock.patch.object(disk_record, "CAPACITY_SECONDS", 0.2), \
                mock.patch.object(disk_record, "output", lambda *command: "total = 1.00M"):
            started = time.monotonic()
            facts = disk_record.baseline_facts()
        self.assertLess(time.monotonic() - started, 2)
        self.assertIsNone(facts["data_available_important_bytes"])
        self.assertIsNone(facts["data_available_opportunistic_bytes"])
        self.assertEqual(facts["swap_bytes"], {"total": 1048576})

    def test_both_capacities_of_the_data_volume_are_stored(self):
        with mock.patch.object(disk_record, "volume_capacity", lambda constant: 7 if "Important" in constant else 3), \
                mock.patch.object(disk_record, "output", lambda *command: None):
            facts = disk_record.baseline_facts()
        self.assertEqual((facts["data_available_important_bytes"], facts["data_available_opportunistic_bytes"]), (7, 3))

    @unittest.skipUnless(sys.platform == "darwin", "CoreFoundation")
    def test_core_foundation_gives_both_capacities(self):
        for constant in disk_record.CAPACITY_KEYS.values():
            self.assertIsInstance(disk_record.volume_capacity(constant, "/"), int)

    def test_mds_cpu_time_is_summed_by_name(self):
        text = ("  17:42.32 mds             \n  54:52.03 mds_stores      \n   0:02.39 mds_stores      \n"
                "   9:00.00 mdsync          \n 120:00.00 demo-tool       \n")
        with mock.patch.object(disk_record, "output", lambda *command: text):
            self.assertEqual(disk_record.mds_cpu_seconds(), {"mds": 1062.32, "mds_stores": 3294.42})

    def test_mds_cpu_time_that_cannot_be_read_is_null_not_zero(self):
        for text in (None, "", "   1:00.00 demo-tool\n", "  oops mds_stores\n"):
            with self.subTest(text=text), mock.patch.object(disk_record, "output", lambda *command: text), \
                    mock.patch.object(disk_record, "volume_capacity", lambda constant: 7):
                facts = disk_record.baseline_facts()
            self.assertIsNone(facts["mds_cpu_seconds"])
            self.assertIsNone(facts["mds_stores_cpu_seconds"])
            self.assertEqual(facts["data_available_important_bytes"], 7)

    def test_a_hanging_process_list_does_not_hold_the_reading(self):
        release = threading.Event()
        self.addCleanup(release.set)
        with mock.patch.object(disk_record, "mds_cpu_seconds", release.wait), \
                mock.patch.object(disk_record, "ITEM_SECONDS", 0.2), \
                mock.patch.object(disk_record, "volume_capacity", lambda constant: 7), \
                mock.patch.object(disk_record, "output", lambda *command: None):
            facts = disk_record.baseline_facts()
        self.assertIsNone(facts["mds_stores_cpu_seconds"])

    @unittest.skipUnless(sys.platform == "darwin", "the Mac's ps")
    def test_the_real_process_list_gives_the_mds_cpu_time(self):
        found = disk_record.mds_cpu_seconds()
        self.assertTrue(found)
        self.assertTrue(all(seconds >= 0 for seconds in found.values()))

    @unittest.skipUnless(sys.platform == "darwin", "libproc")
    def test_own_writes_are_counted_under_the_kernel_name(self):
        with tempfile.TemporaryDirectory() as folder:
            def mine():
                return next(entry for entry in disk_record.process_writes()["processes"] if entry[0] == os.getpid())

            before = mine()
            with open(Path(folder) / "data", "wb") as handle:
                handle.write(os.urandom(4_000_000))
                handle.flush()
                os.fsync(handle.fileno())
            after = mine()
        self.assertGreaterEqual(after[3] - before[3], 4_000_000)
        self.assertNotIn("/", after[2])

    @unittest.skipUnless(sys.platform == "darwin", "libproc")
    def test_a_process_title_with_an_argument_is_not_a_writer_name(self):
        child = subprocess.Popen(["/bin/bash", "-c", 'exec -a "demo tool --token=FAKEVALUE" /bin/sleep 30'])
        self.addCleanup(child.wait)
        self.addCleanup(child.kill)
        time.sleep(1)
        found = disk_record.process_writes()["processes"]
        self.assertEqual([entry[2] for entry in found if entry[0] == child.pid], ["sleep"])

    @unittest.skipUnless(sys.platform == "darwin", "libproc")
    def test_a_deleted_open_file_is_listed_by_process_and_size_only(self):
        size = 23_456_000  # unlike the other deleted files the Mac may hold open
        name = disk_record.process_name(disk_record.libproc(), os.getpid())

        def mine():
            return [file for file in disk_record.deleted_open_files()["files"]
                    if file["process"] == name and size <= file["bytes"] < size + 100_000]

        with tempfile.TemporaryDirectory() as folder, mock.patch.object(disk_record, "OPEN_MIN", 20_000_000):
            path = Path(folder) / "demo-held"
            with open(path, "wb") as handle:
                handle.write(os.urandom(size))
                handle.flush()
                os.fsync(handle.fileno())
                present = mine()
                path.unlink()
                gone = mine()
        self.assertEqual(present, [])
        self.assertEqual([sorted(file) for file in gone], [["bytes", "process"]])


class Folders(unittest.TestCase):
    def test_the_diagnostics_logs_are_among_the_folders_of_a_full_record(self):
        self.assertIn(Path("/private/var/db/diagnostics"), disk_record.folders(Path("/nonexistent")))


class Machine(unittest.TestCase):
    @unittest.skipUnless(sys.platform == "darwin", "the Mac's ps and df")
    def test_a_process_title_with_an_argument_is_not_recorded(self):
        child = subprocess.Popen(["/bin/bash", "-c", 'exec -a "demo tool --token=FAKEVALUE" /bin/sleep 30'])
        self.addCleanup(child.wait)
        self.addCleanup(child.kill)
        time.sleep(1)
        processes = disk_record.machine()["processes"]
        self.assertIn("sleep", processes)
        self.assertNotIn("FAKEVALUE", json.dumps(processes))

    def test_only_names_are_asked_for_and_failures_are_null_not_zero(self):
        commands = []

        def fake(*command):
            commands.append(command)
            return None

        def unavailable(constant):
            raise OSError("demo")

        with mock.patch.object(disk_record, "output", fake), \
                mock.patch.object(disk_record, "volume_capacity", unavailable):
            found = disk_record.machine()
        self.assertEqual(set(found.values()), {None})
        self.assertIn(("/bin/ps", "-A", "-o", "ucomm="), commands)


if __name__ == "__main__":
    unittest.main()
