#!/usr/bin/env python3
"""Record the scene when the Mac's free space changes suddenly. Runs on the Mac, never on the board host.

The Mac sync starts it after each reading has been sent: `disk_record.py --free BYTES --at EPOCH`.
It writes a record of folder sizes every hour, and at once (with volume free space, swap, local snapshot
count and process names) when two readings in a row differ by 1 GB or more. It reads only and cleans
nothing but its own records older than 7 days. A record holds paths, sizes, times and process names:
never arguments, file contents or environment values. Records stay on the Mac.

A size that could not be read completely is "incomplete" with a lower bound where there is one, never 0.
Sizes are allocated blocks, so APFS clones count more than once: they are not what deleting would free.
Standard library only, so it can be copied next to sync.py and run with /usr/bin/python3.
"""
import argparse
import collections
import datetime
import fcntl
import json
import os
import re
import signal
import stat
import subprocess
import sys
import time
from pathlib import Path

GB = 1_000_000_000
HOURLY_SECONDS = 3600
KEEP_SECONDS = 7 * 86400
TARGET_SECONDS = 120  # one folder
TOTAL_SECONDS = 900  # one record
OUT = Path.home() / ".local/share/remarkable-board/disk-records"
RECORD_NAME = re.compile(r"^diskrec-(\d{8}T\d{6})Z-(hourly|drop|rise)(-\d+)?\.json(\.tmp)?$")

# Reading these can raise a macOS permission prompt or is refused anyway, so they are never opened.
PROTECTED = {"AddressBook", "CallHistoryDB", "CallHistoryTransactions", "CloudDocs", "CloudKit",
             "FamilyCircle", "FileProvider", "Knowledge", "MobileSync"}


def protected(name):
    return name.startswith("com.apple.") or name in PROTECTED


def databases(home):
    return [home / ".codex/thread_history_1.sqlite",
            home / "Library/Application Support/Cursor/User/globalStorage/state.vscdb",
            home / "Library/Application Support/orca/agent-session-domain.db"]


def folders(home):
    """(path, skip protected first-level names)"""
    return [(Path("/private/tmp"), False), (Path("/private/var/folders"), False),
            (home / "Library/Caches", True), (home / ".codex", False), (home / ".claude", False)]


class Walk:
    """Allocated size of a tree. Stays on one volume and follows no symlink."""

    def __init__(self, deadline):
        self.deadline, self.bytes, self.denied, self.failed, self.timed_out = deadline, 0, 0, 0, False
        self.links = set()

    def add(self, info):
        if info.st_nlink > 1 and not stat.S_ISDIR(info.st_mode):
            if (info.st_dev, info.st_ino) in self.links:
                return
            self.links.add((info.st_dev, info.st_ino))
        self.bytes += info.st_blocks * 512

    def error(self, error):
        if isinstance(error, PermissionError):
            self.denied += 1
        elif not isinstance(error, FileNotFoundError):  # a file removed while walking is not a gap
            self.failed += 1

    def tree(self, path, skip_protected=False):
        try:
            top = os.lstat(path)
        except OSError as error:
            self.error(error)
            return
        self.add(top)
        if not stat.S_ISDIR(top.st_mode):
            return
        stack = [(str(path), skip_protected)]
        while stack:
            if time.monotonic() >= self.deadline:
                self.timed_out = True
                return
            folder, skip = stack.pop()
            try:
                with os.scandir(folder) as entries:
                    for count, entry in enumerate(entries):
                        if count % 256 == 255 and time.monotonic() >= self.deadline:
                            self.timed_out = True
                            return
                        if skip and protected(entry.name):
                            self.denied += 1
                            continue
                        try:
                            info = entry.stat(follow_symlinks=False)
                        except OSError as error:
                            self.error(error)
                            continue
                        self.add(info)
                        if stat.S_ISDIR(info.st_mode) and info.st_dev == top.st_dev:
                            stack.append((entry.path, False))
            except OSError as error:
                self.error(error)


def result(walk):
    reasons = [name for name, hit in (("timeout", walk.timed_out), ("permission", walk.denied),
                                      ("error", walk.failed)) if hit]
    if not reasons:
        return {"status": "ok", "bytes": walk.bytes}
    found = {"status": "incomplete", "reasons": reasons}
    if walk.bytes:
        found["at_least_bytes"] = walk.bytes
    return found


def measure(path, end, skip_protected=False):
    if time.monotonic() >= end:
        return {"status": "incomplete", "reasons": ["timeout"]}
    if not os.path.lexists(path):
        return {"status": "missing"}
    walk = Walk(min(end, time.monotonic() + TARGET_SECONDS))
    walk.tree(path, skip_protected)
    return result(walk)


def application_support(home, end):
    """Each first-level child of ~/Library/Application Support."""
    root = home / "Library/Application Support"
    try:
        names = sorted(os.listdir(root))
    except OSError:
        yield str(root), {"status": "incomplete", "reasons": ["permission"]}
        return
    for name in names:
        if protected(name):
            yield str(root / name), {"status": "incomplete", "reasons": ["protected-not-read"]}
        else:
            yield str(root / name), measure(root / name, end)


def worktrees(home, end):
    """Each worktree (orca/workspaces/REPO/WORKTREE) on its own, so a slow run still gives sizes that compare.
    Files that two worktrees share count in both."""
    root = home / "orca/workspaces"
    if not os.path.lexists(root):
        yield str(root), {"status": "missing"}
        return
    try:
        repos = sorted(os.listdir(root))
    except OSError:
        yield str(root), {"status": "incomplete", "reasons": ["permission"]}
        return
    for repo in repos:
        try:
            names = sorted(os.listdir(root / repo))
        except NotADirectoryError:
            continue
        except OSError:
            yield str(root / repo), {"status": "incomplete", "reasons": ["permission"]}
            continue
        for name in names:
            yield str(root / repo / name), measure(root / repo / name, end)


def database_sizes(home):
    found = {}
    for database in databases(home):
        for path in (str(database), str(database) + "-wal"):
            try:
                found[path] = {"status": "ok", "bytes": os.stat(path).st_size}
            except FileNotFoundError:
                found[path] = {"status": "missing"}
            except OSError:
                found[path] = {"status": "incomplete", "reasons": ["permission"]}
    return found


def output(*command):
    try:
        return subprocess.run(command, capture_output=True, text=True, errors="replace", timeout=20,
                              check=True).stdout
    except Exception:
        return None


def machine():
    """Volume free space, swap, local snapshot count and process names. None where the command failed."""
    volumes = swap = snapshots = processes = None
    text = output("/bin/df", "-k", "-l")
    if text:
        volumes = {}
        for line in text.splitlines()[1:]:
            fields = line.split(None, 8)
            if len(fields) == 9 and fields[3].isdigit():
                volumes[fields[8]] = int(fields[3]) * 1024
    text = output("/usr/sbin/sysctl", "-n", "vm.swapusage")
    if text:
        swap = {key: int(float(value) * 1024 * 1024)
                for key, value in re.findall(r"(total|used|free) = ([\d.]+)M", text)} or None
    text = output("/usr/bin/tmutil", "listlocalsnapshots", "/System/Volumes/Data")
    if text is not None:
        snapshots = sum(line.startswith("com.apple.") for line in text.splitlines())
    # -c prints the executable name only; -o comm= asks for no arguments.
    text = output("/bin/ps", "-A", "-c", "-o", "comm=")
    if text:
        processes = dict(sorted(collections.Counter(line.strip() for line in text.splitlines() if line.strip()).items()))
    return {"volume_free_bytes": volumes, "swap_bytes": swap, "local_snapshots": snapshots, "processes": processes}


def write(path, document):
    temporary = path.with_name(path.name + ".tmp")
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(document, handle, indent=1, sort_keys=True)
    os.replace(temporary, path)


def record(out, home, trigger, reading, previous=None):
    started, clock = time.time(), time.monotonic()
    stamp = datetime.datetime.fromtimestamp(started, datetime.timezone.utc).strftime("%Y%m%dT%H%M%S")
    path, number = out / f"diskrec-{stamp}Z-{trigger}.json", 1
    while path.exists():
        number += 1
        path = out / f"diskrec-{stamp}Z-{trigger}-{number}.json"
    document = {"trigger": trigger, "started_at": int(started), "reading": reading, "previous_reading": previous,
                "complete": False, "databases": database_sizes(home), "folders": {}, "application_support": {},
                "orca_workspaces": {}}
    if trigger != "hourly":
        document["machine"] = machine()  # first: process names should be from the moment of the change
    write(path, document)
    end = clock + TOTAL_SECONDS
    for folder, skip in folders(home):
        document["folders"][str(folder)] = measure(folder, end, skip)
        write(path, document)
    for child, size in application_support(home, end):
        document["application_support"][child] = size
    write(path, document)
    for tree, size in worktrees(home, end):  # the slowest, so last
        document["orca_workspaces"][tree] = size
    document.update(complete=True, seconds=round(time.monotonic() - clock, 1))
    write(path, document)
    return path


def clean(out, now):
    """Delete this tool's own records older than 7 days. Anything else in the directory is left alone."""
    for entry in os.scandir(out):
        match = RECORD_NAME.match(entry.name)
        if not match or not entry.is_file(follow_symlinks=False):
            continue
        made = datetime.datetime.strptime(match.group(1), "%Y%m%dT%H%M%S").replace(tzinfo=datetime.timezone.utc)
        if now - made.timestamp() > KEEP_SECONDS:
            os.unlink(entry.path)


class Lock:
    def __init__(self, path, wait):
        self.path, self.wait = path, wait

    def __enter__(self):
        self.handle = open(self.path, "a")
        try:
            fcntl.flock(self.handle, fcntl.LOCK_EX | (0 if self.wait else fcntl.LOCK_NB))
        except BlockingIOError:
            self.handle.close()
            return False
        return True

    def __exit__(self, *exc):
        self.handle.close()


def load_state(out):
    try:
        state = json.loads((out / "state.json").read_text())
        return state if isinstance(state, dict) else {}
    except (OSError, ValueError):
        return {}


def note_reading(out, reading):
    """Compare with the reading before it and queue a change, even while another process is recording."""
    with Lock(out / "state.lock", wait=True):
        state = load_state(out)
        last = state.get("last")
        if last and reading["sampled_at"] <= last["sampled_at"]:
            return
        if last:
            change = reading["free_bytes"] - last["free_bytes"]
            if abs(change) >= GB:
                state.setdefault("pending", []).append(
                    {"trigger": "drop" if change < 0 else "rise", "reading": reading, "previous": last})
                state["pending"] = state["pending"][-10:]
        state["last"] = reading
        write(out / "state.json", state)


def take_job(out, now):
    """The next record to make: a queued change first, else the hourly one when it is due."""
    with Lock(out / "state.lock", wait=True):
        state = load_state(out)
        if state.get("pending"):
            job = state["pending"].pop(0)
        elif state.get("last") and now - state.get("recorded_at", 0) >= HOURLY_SECONDS - 120:
            job = {"trigger": "hourly", "reading": state["last"], "previous": None}
        else:
            return None
        state["recorded_at"] = now  # every record holds the sizes, so it also counts as the hourly one
        write(out / "state.json", state)
        return job


def run(out, home, reading):
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    note_reading(out, reading)
    with Lock(out / "record.lock", wait=False) as free:
        if not free:
            return []  # the running recorder takes what was queued
        clean(out, time.time())
        made = []
        while len(made) < 3:
            job = take_job(out, time.time())
            if not job:
                break
            signal.alarm(TOTAL_SECONDS + 120)  # last resort for a call that never returns
            made.append(record(out, home, job["trigger"], job["reading"], job["previous"]))
            signal.alarm(0)
        return made


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--free", type=int, required=True, help="free bytes of the reading just sent")
    parser.add_argument("--at", type=int, required=True, help="when it was sampled, epoch seconds")
    parser.add_argument("--out", type=Path, default=OUT, help="directory of the records")
    args = parser.parse_args(argv)
    os.umask(0o077)
    try:
        os.nice(19)
    except OSError:
        pass
    run(args.out, Path.home(), {"free_bytes": args.free, "sampled_at": args.at})
    return 0


if __name__ == "__main__":
    sys.exit(main())
