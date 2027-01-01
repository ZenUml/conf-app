#!/usr/bin/env python3
"""Record the scene when the Mac's free space changes suddenly. Runs on the Mac, never on the board host.

The Mac sync starts it after each reading has been sent: `disk_record.py --free BYTES --at EPOCH`.
It writes a light record every hour (the big databases, /private/tmp, /private/var/folders) and a full one
(also caches, agent folders, Application Support, Orca worktrees) every 6 hours. When two readings in a row
differ by 1 GB or more it notes the scene at once (volume free space, swap, local snapshot count, process
names, database sizes), then writes a light record and, unless one was made for a change in the last 30
minutes, the full one. A process that starts and ends between two readings is not seen. It reads only and cleans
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
FULL_SECONDS = 6 * 3600
EVENT_FULL_GAP = 1800  # at most one full record for changes in this time
LIGHT_LIMIT = 60  # cap on the light part; the target is under 30
SMALL = 50_000_000
SCENE_SECONDS = 60  # last resort for noting a change
SLACK = 120  # timer jitter and small clock corrections
SMALL_NAME = "(under 50 MB)"
KEEP_SECONDS = 7 * 86400
TARGET_SECONDS = 120  # one folder
TOTAL_SECONDS = 900  # one record
CACHES_SECONDS = 300  # all of ~/Library/Caches, so the later parts of a record keep their time
TMP = Path("/private/tmp")
VAR_FOLDERS = Path("/private/var/folders")
DIAGNOSTICS = Path("/private/var/db/diagnostics")  # the unified log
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
    """Folders a full record sizes as a whole."""
    return [home / ".codex", home / ".claude", DIAGNOSTICS]


class Walk:
    """Allocated size of a tree. Stays on one volume and follows no symlink."""

    def __init__(self, deadline, links=None):
        self.deadline, self.bytes, self.denied, self.failed, self.timed_out = deadline, 0, 0, 0, False
        self.links = set() if links is None else links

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

    def tree(self, path):
        try:
            top = os.lstat(path)
        except OSError as error:
            self.error(error)
            return
        self.add(top)
        if not stat.S_ISDIR(top.st_mode):
            return
        stack = [str(path)]
        while stack:
            if time.monotonic() >= self.deadline:
                self.timed_out = True
                return
            folder = stack.pop()
            try:
                with os.scandir(folder) as entries:
                    for count, entry in enumerate(entries):
                        if count % 256 == 255 and time.monotonic() >= self.deadline:
                            self.timed_out = True
                            return
                        try:
                            info = entry.stat(follow_symlinks=False)
                        except OSError as error:
                            self.error(error)
                            continue
                        self.add(info)
                        if stat.S_ISDIR(info.st_mode) and info.st_dev == top.st_dev:
                            stack.append(entry.path)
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


def measure(path, end, links=None):
    if time.monotonic() >= end:
        return {"status": "incomplete", "reasons": ["timeout"]}
    try:
        os.lstat(path)
    except FileNotFoundError:
        return {"status": "missing"}
    except PermissionError:
        return {"status": "incomplete", "reasons": ["permission"]}
    except OSError:
        return {"status": "incomplete", "reasons": ["error"]}
    walk = Walk(min(end, time.monotonic() + TARGET_SECONDS), links)
    walk.tree(path)
    return result(walk)


def measure_named(path, end):
    """A folder we name ourselves. A symlink there may lead anywhere, so it is reported and not followed."""
    if os.path.islink(path):
        return {"status": "incomplete", "reasons": ["symlink"]}
    return measure(path, end)


def combine(results):
    """One size for several; incomplete when any of them is."""
    size = sum(found.get("bytes", found.get("at_least_bytes", 0)) for found in results)
    reasons = sorted({reason for found in results for reason in found.get("reasons", ())})
    if not reasons:
        return {"status": "ok", "bytes": size}
    combined = {"status": "incomplete", "reasons": reasons}
    if size:
        combined["at_least_bytes"] = size
    return combined


def merge_small(entries):
    """Put the completely read entries under 50 MB into one. An incomplete one may be large, so it stays."""
    small = [name for name, found in entries.items() if found["status"] == "ok" and found["bytes"] < SMALL]
    kept = {name: found for name, found in entries.items() if name not in small}
    if small:
        kept[SMALL_NAME] = dict(combine([entries[name] for name in small]), entries=len(small))
    return kept


def children(root, end, links):
    """Each first-level child of root on the same volume, or None when root cannot be listed."""
    try:
        device = os.lstat(root).st_dev
        names = sorted(os.listdir(root))
    except FileNotFoundError:
        return {}
    except OSError:
        return None
    found = {}
    for name in names:
        path = root / name
        try:
            if os.lstat(path).st_dev != device:
                continue
        except OSError:
            pass  # measure() reports it
        size = measure(path, end, links=links)
        if size["status"] != "missing":
            found[str(path)] = size
    return found


UNLISTED = {"status": "incomplete", "reasons": ["permission"]}


def temporary(end):
    """(total, first-level children) of /private/tmp."""
    found = children(TMP, end, set())
    if found is None:
        return UNLISTED, {}
    return combine(found.values()), merge_small(found)


def var_folders(end):
    """(total, T C X of each user directory, first-level children of each T) of /private/var/folders."""
    links, users, inside_t, unlisted = set(), {}, {}, []
    try:
        firsts = sorted(os.listdir(VAR_FOLDERS))
    except OSError:
        return UNLISTED, {}, {}
    for first in firsts:
        try:
            seconds = sorted(os.listdir(VAR_FOLDERS / first))
        except NotADirectoryError:
            continue
        except OSError:
            unlisted.append(str(VAR_FOLDERS / first))
            continue
        for second in seconds:
            user = VAR_FOLDERS / first / second
            try:
                parts = sorted(os.listdir(user))
            except OSError:
                unlisted.append(str(user))
                continue
            for part in parts:
                if part == "T":
                    inside = children(user / part, end, links)
                    if inside is None:
                        users[str(user / part)] = UNLISTED
                    else:
                        users[str(user / part)] = combine(inside.values())
                        inside_t.update(merge_small(inside))
                else:
                    users[str(user / part)] = measure(user / part, end, links=links)
    users.update({path: UNLISTED for path in unlisted})
    return combine(users.values()), merge_small(users), inside_t


def named_children(root, end):
    """Each first-level child of a folder in ~/Library. A protected one is named and not opened."""
    if os.path.islink(root) or os.path.islink(root.parent):
        yield str(root), {"status": "incomplete", "reasons": ["symlink"]}
        return
    try:
        names = sorted(os.listdir(root))
    except FileNotFoundError:
        yield str(root), {"status": "missing"}
        return
    except OSError:
        yield str(root), {"status": "incomplete", "reasons": ["permission"]}
        return
    links = set()  # a file hard-linked into two children counts once
    for name in names:
        try:
            if os.lstat(root / name).st_dev != os.lstat(root).st_dev:
                continue  # another volume
        except OSError:
            pass  # measure() reports it
        if protected(name):
            yield str(root / name), {"status": "incomplete", "reasons": ["protected-not-read"]}
        else:
            yield str(root / name), measure(root / name, end, links)


def caches(home, end):
    """(total, first-level children) of ~/Library/Caches, from one walk."""
    root = home / "Library/Caches"
    found = dict(named_children(root, end))
    if str(root) in found:  # the folder itself could not be listed
        return found[str(root)], {}
    return combine(found.values()), merge_small({path: size for path, size in found.items()
                                                 if size["status"] != "missing"})


def worktrees(home, end):
    """Each worktree (orca/workspaces/REPO/WORKTREE) on its own, so a slow run still gives sizes that compare.
    Files that two worktrees share count in both."""
    root = home / "orca/workspaces"
    if os.path.islink(root) or os.path.islink(root.parent):
        yield str(root), {"status": "incomplete", "reasons": ["symlink"]}
        return
    if not os.path.lexists(root):
        yield str(root), {"status": "missing"}
        return
    try:
        repos = sorted(os.listdir(root))
    except OSError:
        yield str(root), {"status": "incomplete", "reasons": ["permission"]}
        return
    for repo in repos:
        if os.path.islink(root / repo):
            yield str(root / repo), {"status": "incomplete", "reasons": ["symlink"]}
            continue
        try:
            names = sorted(os.listdir(root / repo))
        except NotADirectoryError:
            continue
        except OSError:
            yield str(root / repo), {"status": "incomplete", "reasons": ["permission"]}
            continue
        for name in names:
            yield str(root / repo / name), measure_named(root / repo / name, end)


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
        return subprocess.run(command, capture_output=True, text=True, errors="replace", timeout=5,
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
    # ucomm is the kernel's name of the executable. comm can show a process title that holds arguments.
    text = output("/bin/ps", "-A", "-o", "ucomm=")
    if text:
        processes = dict(sorted(collections.Counter(line.strip() for line in text.splitlines() if line.strip()).items()))
    return {"volume_free_bytes": volumes, "swap_bytes": swap, "local_snapshots": snapshots, "processes": processes}


def write(path, document):
    temporary = path.with_name(path.name + ".tmp")
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(document, handle, indent=1, sort_keys=True)
    os.replace(temporary, path)


def scene(home):
    """What was there at the moment of a change. Quick: no folder is walked."""
    started, collected = time.monotonic(), int(time.time())
    found = machine()
    found.update(collected_at=collected, databases=database_sizes(home),
                 seconds=round(time.monotonic() - started, 1))
    return found


def record(out, home, job, written=lambda: None):
    """Write one record. `written` is called once the record first exists on disk; if it fails, the record
    is removed, so a job that will be tried again leaves no partial one behind."""
    started, clock = time.time(), time.monotonic()
    stamp = datetime.datetime.fromtimestamp(started, datetime.timezone.utc).strftime("%Y%m%dT%H%M%S")
    path, number = out / f"diskrec-{stamp}Z-{job['trigger']}.json", 1
    while path.exists():
        number += 1
        path = out / f"diskrec-{stamp}Z-{job['trigger']}-{number}.json"
    document = {"trigger": job["trigger"], "tier": job["tier"], "started_at": int(started), "reading": job["reading"],
                "previous_reading": job.get("previous"), "complete": False, "databases": database_sizes(home),
                "folders": {}}
    if job.get("scene"):
        document["scene"] = job["scene"]
    write(path, document)
    try:
        written()
    except OSError:
        path.unlink(missing_ok=True)
        raise
    # The light part, for both tiers.
    end = clock + LIGHT_LIMIT
    document["folders"][str(TMP)], document["tmp_children"] = temporary(end)
    write(path, document)
    total, document["var_folders"], document["var_temporary"] = var_folders(end)
    document["folders"][str(VAR_FOLDERS)] = total
    document["light_seconds"] = round(time.monotonic() - clock, 1)
    write(path, document)
    if job["tier"] == "full":
        end = clock + TOTAL_SECONDS
        total, document["caches_children"] = caches(home, min(end, time.monotonic() + CACHES_SECONDS))
        document["folders"][str(home / "Library/Caches")] = total
        write(path, document)
        for folder in folders(home):
            document["folders"][str(folder)] = measure_named(folder, end)
            write(path, document)
        document["application_support"] = dict(named_children(home / "Library/Application Support", end))
        write(path, document)
        document["orca_workspaces"] = dict(worktrees(home, end))  # the slowest, so last
    document.update(complete=True, seconds=round(time.monotonic() - clock, 1))
    write(path, document)
    return path


def clean(out, now):
    """Delete this tool's own records older than 7 days. Anything else in the directory is left alone."""
    for entry in os.scandir(out):
        match = RECORD_NAME.match(entry.name)
        if not match or not entry.is_file(follow_symlinks=False):
            continue
        try:
            made = datetime.datetime.strptime(match.group(1), "%Y%m%dT%H%M%S").replace(tzinfo=datetime.timezone.utc)
            if now - made.timestamp() > KEEP_SECONDS:
                os.unlink(entry.path)
        except (ValueError, OSError):
            continue  # one bad file must not stop recording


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


def note_reading(out, home, reading):
    """Compare with the reading before it. On a change, note the scene now and queue it, even while another
    process is recording."""
    with Lock(out / "state.lock", wait=True):
        state = load_state(out)
        last = state.get("last")
        # An older reading that arrived late is ignored. One just sampled is not late: the clock was set
        # back, and waiting for it to catch up would miss changes.
        if last and reading["sampled_at"] <= last["sampled_at"] and time.time() - reading["sampled_at"] > SLACK:
            return
        if last:
            change = reading["free_bytes"] - last["free_bytes"]
            if abs(change) >= GB:
                state.setdefault("pending", []).append(
                    {"trigger": "drop" if change < 0 else "rise", "reading": reading, "previous": last,
                     "scene": scene(home)})
                state["pending"] = state["pending"][-10:]
        state["last"] = reading
        write(out / "state.json", state)


def since(stamp, now):
    """Seconds since a stored time. One the clock has since been set back past counts as long ago."""
    return now - stamp if stamp - now <= SLACK else float("inf")


def take_job(out, now):
    """The next record to make: a queued change first, else the full or light one that is due.
    Nothing is changed until commit_job(), so a record that cannot be written is tried again."""
    with Lock(out / "state.lock", wait=True):
        state = load_state(out)
    if state.get("pending"):
        job = dict(state["pending"][0], queued=True)
        job["tier"] = "full" if since(state.get("event_full_at", 0), now) >= EVENT_FULL_GAP else "light"
    elif not state.get("last"):
        return None
    elif since(state.get("full_at", 0), now) >= FULL_SECONDS - SLACK:
        job = {"trigger": "hourly", "tier": "full", "reading": state["last"]}
    elif since(state.get("recorded_at", 0), now) >= HOURLY_SECONDS - SLACK:
        job = {"trigger": "hourly", "tier": "light", "reading": state["last"]}
    else:
        return None
    return job


def commit_job(out, job, now):
    with Lock(out / "state.lock", wait=True):
        state = load_state(out)
        if job.get("queued"):
            state["pending"] = [other for other in state.get("pending", []) if other["reading"] != job["reading"]]
            if job["tier"] == "full":
                state["event_full_at"] = now
        state["recorded_at"] = now  # every record holds the light part
        if job["tier"] == "full":
            state["full_at"] = now
        write(out / "state.json", state)


def run(out, home, reading):
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        signal.alarm(SCENE_SECONDS)
        note_reading(out, home, reading)
        with Lock(out / "record.lock", wait=False) as free:
            if not free:
                return []  # the running recorder takes what was queued
            clean(out, time.time())
            made = []
            while len(made) < 3:
                now = time.time()
                job = take_job(out, now)
                if not job:
                    break
                signal.alarm(TOTAL_SECONDS + 120)  # last resort for a call that never returns
                made.append(record(out, home, job, lambda: commit_job(out, job, now)))
            return made
    finally:
        signal.alarm(0)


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
