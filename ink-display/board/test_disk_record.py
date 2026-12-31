"""The Mac's disk recorder. Only temporary directories are walked; the machine commands are faked."""
import datetime
import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import disk_record

GB = disk_record.GB
MACHINE = {"volume_free_bytes": {"/": 1}, "swap_bytes": None, "local_snapshots": 0, "processes": {"x": 1}}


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
        patches = (mock.patch.object(disk_record, "TMP", self.tmp), mock.patch.object(disk_record, "VAR_FOLDERS", self.var),
                   mock.patch.object(disk_record, "folders", lambda home: [(home / ".codex", False)]),
                   mock.patch.object(disk_record, "machine", lambda: MACHINE))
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


class Machine(unittest.TestCase):
    def test_only_names_are_asked_for_and_failures_are_null_not_zero(self):
        commands = []

        def fake(*command):
            commands.append(command)
            return None

        with mock.patch.object(disk_record, "output", fake):
            found = disk_record.machine()
        self.assertEqual(set(found.values()), {None})
        self.assertIn(("/bin/ps", "-A", "-c", "-o", "comm="), commands)


if __name__ == "__main__":
    unittest.main()
