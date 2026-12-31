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
        patches = (mock.patch.object(disk_record, "folders", lambda home: [(home / ".codex", False)]),
                   mock.patch.object(disk_record, "machine", lambda: MACHINE))
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def run_reading(self, gb, at):
        return [json.loads(path.read_text()) for path in disk_record.run(self.out, self.home, reading(gb, at))]

    def test_first_reading_records_hourly_without_machine_facts(self):
        (made,) = self.run_reading(80, 1000)
        self.assertEqual((made["trigger"], made["complete"]), ("hourly", True))
        self.assertNotIn("machine", made)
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
        self.assertEqual(made["trigger"], "drop")
        self.assertEqual(made["machine"], MACHINE)
        self.assertEqual((made["previous_reading"]["sampled_at"], made["reading"]["sampled_at"]), (1240, 1480))

    def test_rise_of_exactly_one_gigabyte_records(self):
        self.run_reading(80, 1000)
        (made,) = self.run_reading(81, 1240)
        self.assertEqual(made["trigger"], "rise")
        self.assertIn("machine", made)

    def test_an_old_reading_is_ignored(self):
        self.run_reading(80, 1000)
        self.assertEqual(self.run_reading(10, 900), [])

    def test_hourly_again_after_an_hour(self):
        self.run_reading(80, 1000)
        with mock.patch.object(disk_record.time, "time", return_value=time.time() + 3600):
            self.assertEqual([made["trigger"] for made in self.run_reading(80, 4600)], ["hourly"])

    def test_a_change_during_a_recording_is_queued_not_lost(self):
        self.run_reading(80, 1000)
        with disk_record.Lock(self.out / "record.lock", wait=False) as held:
            self.assertTrue(held)
            self.assertEqual(self.run_reading(70, 1240), [])  # at most one recorder
        self.assertEqual([made["trigger"] for made in self.run_reading(70, 1480)], ["drop"])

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
