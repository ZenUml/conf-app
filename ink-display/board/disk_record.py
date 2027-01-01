#!/usr/bin/env python3
"""Record the scene when the Mac's free space changes suddenly. Runs on the Mac, never on the board host.

The Mac sync starts it after each reading has been sent: `disk_record.py --free BYTES --at EPOCH`.
It writes a light record every hour (the big databases, /private/tmp, /private/var/folders) and a full one
(also caches, agent folders, Application Support, Orca worktrees, recently changed ones first) every 6 hours.
Every reading also adds one line to readings-DAY.jsonl (used bytes of each APFS volume, swap, local snapshot
count, the bytes of the data volume macOS says are available for important and for opportunistic use, and
the CPU time the mds and mds_stores processes have used so far) and replaces writers.json (bytes each
readable process has written so far, numbers only). When two readings in a row differ by 1 GB or more it notes the scene at once (the same figures, volume free space, process names, the
20 processes that wrote most since the reading before, deleted files still held open, database sizes), then
writes a light record and, unless one was made for a change in the last 30 minutes, the full one. The writers
are ranked from the processes still running at the reading, so one that exited before it is not seen, however
long before the change it started. Processes of other users are only counted. It reads only and cleans nothing
but its own files older than 7 days. A record holds paths, sizes, times, volume names and process names: never
arguments, file contents or environment values. Records stay on the Mac.

A size that could not be read completely is "incomplete" with a lower bound where there is one, never 0.
Sizes are allocated blocks, so APFS clones count more than once: they are not what deleting would free.
Standard library only, so it can be copied next to sync.py and run with /usr/bin/python3.
"""
import argparse
import collections
import ctypes
import datetime
import fcntl
import json
import os
import plistlib
import re
import signal
import stat
import struct
import subprocess
import sys
import threading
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
ITEM_SECONDS = 6  # one item of a reading or a scene; a subprocess inside it has 5
COLLECT_SECONDS = 4  # one pass over all processes
CAPACITY_SECONDS = 1  # one capacity of the data volume; 5 to 16 ms when measured
DATA_VOLUME = "/System/Volumes/Data"
CAPACITY_KEYS = {"data_available_important_bytes": "kCFURLVolumeAvailableCapacityForImportantUsageKey",
                 "data_available_opportunistic_bytes": "kCFURLVolumeAvailableCapacityForOpportunisticUsageKey"}
RANK_SECONDS = 30  # finding which worktrees changed last
TOP_WRITERS = 20
OPEN_MIN = 50_000_000  # a deleted file still open is listed from this size
CACHES_SECONDS = 300  # all of ~/Library/Caches, so the later parts of a record keep their time
TMP = Path("/private/tmp")
VAR_FOLDERS = Path("/private/var/folders")
DIAGNOSTICS = Path("/private/var/db/diagnostics")  # the unified log
OUT = Path.home() / ".local/share/remarkable-board/disk-records"
RECORD_NAME = re.compile(r"^diskrec-(\d{8}T\d{6})Z-(hourly|drop|rise)(-\d+)?\.json(\.tmp)?$")
READINGS_NAME = re.compile(r"^readings-(\d{8})\.jsonl$")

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


def changed_at(path, deadline):
    """The newest modification time in the first two levels of a folder; 0 when unknown. Follows no symlink."""
    newest, folders = 0, [path]
    try:
        top = os.lstat(path)
    except OSError:
        return 0
    if not stat.S_ISDIR(top.st_mode):
        return 0
    newest = top.st_mtime
    for _ in range(2):
        below = []
        for folder in folders:
            if time.monotonic() >= deadline:
                return newest
            try:
                with os.scandir(folder) as entries:
                    for entry in entries:
                        info = entry.stat(follow_symlinks=False)
                        newest = max(newest, info.st_mtime)
                        if stat.S_ISDIR(info.st_mode) and info.st_dev == top.st_dev:
                            below.append(entry.path)
            except OSError:
                continue  # measure() reports it
        folders = below
    return newest


def worktrees(home, end):
    """Each worktree (orca/workspaces/REPO/WORKTREE) on its own, so a slow run still gives sizes that compare.
    The recently changed ones come first, so those left over when time runs out are the quiet ones.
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
    found = []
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
        found.extend(root / repo / name for name in names)
    deadline = min(end, time.monotonic() + RANK_SECONDS)
    for path in sorted(found, key=lambda path: (-changed_at(path, deadline), str(path))):
        yield str(path), measure_named(path, end)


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


def apfs_volumes():
    """Used bytes of every APFS volume, or None. Needs no sudo."""
    text = output("/usr/sbin/diskutil", "apfs", "list", "-plist")
    if not text:
        return None
    try:
        return [{"device": volume["DeviceIdentifier"], "name": volume.get("Name"), "roles": volume.get("Roles", []),
                 "used_bytes": volume["CapacityInUse"]}
                for container in plistlib.loads(text.encode())["Containers"] for volume in container["Volumes"]]
    except Exception:
        return None


def swap_usage():
    text = output("/usr/sbin/sysctl", "-n", "vm.swapusage")
    return {key: int(float(value) * 1024 * 1024)
            for key, value in re.findall(r"(total|used|free) = ([\d.]+)M", text or "")} or None


def snapshot_count():
    text = output("/usr/bin/tmutil", "listlocalsnapshots", "/System/Volumes/Data")
    return None if text is None else sum(line.startswith("com.apple.") for line in text.splitlines())


def volume_capacity(constant, volume=DATA_VOLUME):
    """Bytes macOS says it could make available on the volume for the use the CoreFoundation key names, or None.
    Asks for a property of the volume only: no sudo and no permission prompt."""
    core = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    pointer = ctypes.c_void_p
    core.CFURLCreateFromFileSystemRepresentation.restype = pointer
    core.CFURLCreateFromFileSystemRepresentation.argtypes = (pointer, ctypes.c_char_p, ctypes.c_long, ctypes.c_ubyte)
    core.CFURLCopyResourcePropertyForKey.restype = ctypes.c_ubyte
    core.CFURLCopyResourcePropertyForKey.argtypes = (pointer, pointer, ctypes.POINTER(pointer), pointer)
    core.CFNumberGetValue.restype = ctypes.c_ubyte
    core.CFNumberGetValue.argtypes = (pointer, ctypes.c_long, ctypes.POINTER(ctypes.c_int64))
    core.CFRelease.restype = None
    core.CFRelease.argtypes = (pointer,)
    path = os.fsencode(volume)
    url = core.CFURLCreateFromFileSystemRepresentation(None, path, len(path), 1)
    if not url:
        return None
    value, number = pointer(), ctypes.c_int64()
    try:
        key = pointer.in_dll(core, constant)
        if not core.CFURLCopyResourcePropertyForKey(url, key, ctypes.byref(value), None) or not value:
            return None
        # 4 is kCFNumberSInt64Type
        return number.value if core.CFNumberGetValue(value, 4, ctypes.byref(number)) else None
    finally:
        if value:
            core.CFRelease(value)
        core.CFRelease(url)


def mds_cpu_seconds():
    """CPU time used so far by the Spotlight processes, summed by name, or None. /bin/ps also shows it for
    processes of root; no argument is asked for."""
    text = output("/bin/ps", "-A", "-o", "time=,ucomm=")
    if text is None:
        return None
    found = {}
    for line in text.splitlines():
        fields = line.split(None, 1)
        if len(fields) == 2 and fields[1].strip() in ("mds", "mds_stores"):
            seconds = 0.0
            for part in fields[0].split(":"):  # minutes:seconds
                seconds = seconds * 60 + float(part)
            found[fields[1].strip()] = round(found.get(fields[1].strip(), 0) + seconds, 2)
    return found


def bounded(function, seconds=None):
    """function(), or None when it fails or does not return in time. A call that hangs is left behind on its
    thread, which ends with the process."""
    found = []

    def call():
        try:
            found.append(function())
        except Exception:
            pass

    thread = threading.Thread(target=call, daemon=True)
    thread.start()
    thread.join(ITEM_SECONDS if seconds is None else seconds)
    return found[0] if found else None


def baseline_facts():
    """What is kept for every reading, so that a later change has something to be compared with."""
    capacities = {name: bounded(lambda constant=constant: volume_capacity(constant), CAPACITY_SECONDS)
                  for name, constant in CAPACITY_KEYS.items()}
    spotlight = bounded(mds_cpu_seconds) or {}
    return dict(capacities, mds_cpu_seconds=spotlight.get("mds"), mds_stores_cpu_seconds=spotlight.get("mds_stores"), apfs_volumes=bounded(apfs_volumes), swap_bytes=bounded(swap_usage),
                local_snapshots=bounded(snapshot_count))


def libproc():
    return ctypes.CDLL("/usr/lib/libproc.dylib", use_errno=True)


def process_ids(library):
    count = library.proc_listallpids(None, 0)
    if count <= 0:
        raise OSError("no process list")
    ids = (ctypes.c_int * (count + 200))()
    count = library.proc_listallpids(ids, ctypes.sizeof(ids))
    if count <= 0:
        raise OSError("no process list")
    return [pid for pid in ids[:count] if pid > 0]


def process_name(library, pid):
    """The kernel's name of the executable, never the command line."""
    name = ctypes.create_string_buffer(64)
    length = library.proc_name(pid, name, len(name))
    return name.raw[:length].decode(errors="replace") if length > 0 else "?"


def process_writes():
    """(pid, start, name, bytes written so far) of each process this user may read; the rest are counted.
    Raises rather than return part of the list, which would be a wrong baseline."""
    library, deadline = libproc(), time.monotonic() + COLLECT_SECONDS
    found, unreadable = [], 0
    usage = (ctypes.c_uint64 * 20)()  # struct rusage_info_v2: a 16 byte uuid, then 18 counters
    for pid in process_ids(library):
        if time.monotonic() >= deadline:
            raise TimeoutError
        if library.proc_pid_rusage(pid, 2, usage) != 0:
            unreadable += 1
            continue
        # [10] ri_proc_start_abstime, [19] ri_diskio_byteswritten
        found.append((pid, usage[10], process_name(library, pid), usage[19]))
    return {"processes": found, "unreadable": unreadable}


def deleted_open_files():
    """Deleted files of OPEN_MIN or more that a process of this user still holds open: their space is not free
    yet. Only process name and size; no path is asked for. A file mapped but not open is not seen."""
    library, deadline = libproc(), time.monotonic() + COLLECT_SECONDS
    files, seen, unreadable, status = [], set(), 0, "ok"
    info = ctypes.create_string_buffer(176)  # struct vnode_fdinfo
    for pid in process_ids(library):
        if time.monotonic() >= deadline:
            status = "incomplete"
            break
        size = library.proc_pidinfo(pid, 1, ctypes.c_uint64(0), None, 0)  # PROC_PIDLISTFDS
        if size <= 0:
            unreadable += 1
            continue
        descriptors = (ctypes.c_int32 * (size // 4 + 64))()  # pairs of (descriptor, type)
        size = library.proc_pidinfo(pid, 1, ctypes.c_uint64(0), descriptors, ctypes.sizeof(descriptors))
        for index in range(max(size, 0) // 8):
            if index % 256 == 255 and time.monotonic() >= deadline:
                status = "incomplete"
                break
            descriptor, kind = descriptors[2 * index], descriptors[2 * index + 1]
            # type 1 is a file; flavour 1 (PROC_PIDFDVNODEINFO) gives its stat without its path
            if kind != 1 or library.proc_pidfdinfo(pid, descriptor, 1, info, len(info)) != len(info):
                continue
            device, mode, links, inode = struct.unpack_from("=IHHQ", info, 24)
            held = struct.unpack_from("=q", info, 120)[0] * 512  # allocated blocks
            if links == 0 and stat.S_ISREG(mode) and held >= OPEN_MIN and (device, inode) not in seen:
                seen.add((device, inode))
                files.append({"process": process_name(library, pid), "bytes": held})
    files.sort(key=lambda found: -found["bytes"])
    return {"status": status, "files": files, "unreadable_processes": unreadable}


def writes_since(out):
    """The processes that wrote most since the baseline, which is then replaced by the present counts."""
    path = out / "writers.json"
    try:
        stored = json.loads(path.read_text())
        since_at, before = stored["at"], {(pid, start): written for pid, start, written in stored["processes"]}
    except (OSError, ValueError, KeyError, TypeError):
        before = None
    current = bounded(process_writes)
    if current is None:
        return {"status": "failed"}
    until = int(time.time())
    try:
        write(path, {"at": until, "processes": [[pid, start, written]
                                                for pid, start, _, written in current["processes"]]})
    except OSError:
        pass
    if before is None:
        return {"status": "no-baseline"}
    # A process that is not in the baseline started after it, so all it wrote falls in the interval.
    wrote = [{"process": name, "bytes": written - before.get((pid, start), 0)}
             for pid, start, name, written in current["processes"]]
    top = sorted((entry for entry in wrote if entry["bytes"] > 0), key=lambda entry: -entry["bytes"])[:TOP_WRITERS]
    return {"status": "ok", "since": since_at, "until": until, "top": top,
            "unreadable_processes": current["unreadable"]}


def log_reading(out, reading, facts):
    day = datetime.datetime.fromtimestamp(time.time(), datetime.timezone.utc).strftime("%Y%m%d")
    try:
        with open(out / f"readings-{day}.jsonl", "a", encoding="utf-8") as handle:
            handle.write(json.dumps(dict(facts, **reading), sort_keys=True) + "\n")
    except OSError:
        pass  # a full disk must not stop change detection


def machine(facts=None):
    """The baseline facts with volume free space and process names. None where the command failed."""
    facts = facts or baseline_facts()
    volumes = processes = None
    text = output("/bin/df", "-k", "-l")
    if text:
        volumes = {}
        for line in text.splitlines()[1:]:
            fields = line.split(None, 8)
            if len(fields) == 9 and fields[3].isdigit():
                volumes[fields[8]] = int(fields[3]) * 1024
    # ucomm is the kernel's name of the executable. comm can show a process title that holds arguments.
    text = output("/bin/ps", "-A", "-o", "ucomm=")
    if text:
        processes = dict(sorted(collections.Counter(line.strip() for line in text.splitlines() if line.strip()).items()))
    return dict(facts, volume_free_bytes=volumes, processes=processes)


def write(path, document):
    temporary = path.with_name(path.name + ".tmp")
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(document, handle, indent=1, sort_keys=True)
    os.replace(temporary, path)


def scene(home, facts, writers):
    """What was there at the moment of a change. Quick: no folder is walked."""
    started, collected = time.monotonic(), int(time.time())
    found = machine(facts)
    found.update(collected_at=collected, databases=database_sizes(home), writers=writers,
                 deleted_open_files=bounded(deleted_open_files) or {"status": "failed"},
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
    """Delete this tool's own records and reading logs older than 7 days. Anything else is left alone."""
    for entry in os.scandir(out):
        match, form = RECORD_NAME.match(entry.name), "%Y%m%dT%H%M%S"
        if not match:
            match, form = READINGS_NAME.match(entry.name), "%Y%m%d"
        if not match or not entry.is_file(follow_symlinks=False):
            continue
        try:
            made = datetime.datetime.strptime(match.group(1), form).replace(tzinfo=datetime.timezone.utc)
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
    """Keep this reading's facts and compare it with the one before. On a change, note the scene now and queue it,
    even while another process is recording."""
    with Lock(out / "state.lock", wait=True):
        state = load_state(out)
        last = state.get("last")
        # An older reading that arrived late is ignored. One just sampled is not late: the clock was set
        # back, and waiting for it to catch up would miss changes.
        if last and reading["sampled_at"] <= last["sampled_at"] and time.time() - reading["sampled_at"] > SLACK:
            return
        facts = baseline_facts()
        log_reading(out, reading, facts)
        writers = writes_since(out)
        if last:
            change = reading["free_bytes"] - last["free_bytes"]
            if abs(change) >= GB:
                state.setdefault("pending", []).append(
                    {"trigger": "drop" if change < 0 else "rise", "reading": reading, "previous": last,
                     "scene": scene(home, facts, writers)})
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
