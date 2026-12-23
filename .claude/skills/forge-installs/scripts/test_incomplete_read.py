#!/usr/bin/env python3
"""An install list that misses rows without repeating any must not turn an installed site into a removed one.

Offline and synthetic. The real check.py and risk.py run as subprocesses. Only two things are replaced: the Forge CLI
(FORGE_CMD prints a fixture list) and urllib's urlopen (answers every request with the API's totalCount; no request
leaves the machine). HOME, the state file and the licence database are temporary.

Expected: an incomplete read is unknown. It reports no removal, saves no snapshot, and leaves the uninstall-risk
state as the last confirmed read left it.

    python3 .claude/skills/forge-installs/scripts/test_incomplete_read.py -v
"""
import datetime as dt
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
CHECK = HERE / "check.py"
RISK = HERE.parents[1] / "uninstall-risk/scripts/risk.py"
sys.path.insert(0, str(HERE))
import check  # noqa: E402

LITE = next(p for p in json.loads(check.REGISTRY.read_text())["products"] if p["key"] == "lite")
PAGE = 100  # the Forge CLI's page size
AT_RISK = "example-a.atlassian.net"     # installed, Lite licence inactive
ACTIVE = "example-b.atlassian.net"      # installed, Lite licence active

FAKE_FORGE = "import os, sys; sys.stdout.write(open(os.environ['FAKE_LIST']).read())\n"
FAKE_API = """import io, json, os, urllib.request
def urlopen(request, *args, **kwargs):
    body = {"data": {"ecosystem": {"appInstallationsByApp": {"totalCount": int(os.environ["FAKE_TOTAL"])}}}}
    return io.BytesIO(json.dumps(body).encode())
urllib.request.urlopen = urlopen
"""


def full_list():
    """250 installs on 3 pages; both named sites are on page 2."""
    sites = [f"example-{n:03d}.atlassian.net" for n in range(250)]
    sites[120], sites[121] = AT_RISK, ACTIVE
    return [{"id": f"install-{n:03d}", "environment": "production", "site": s} for n, s in enumerate(sites)]


def without(rows, *sites):
    return [r for r in rows if r["site"] not in sites]


FULL = full_list()
# name: (rows the CLI prints, installations that really exist)
CASES = {
    "missing_page": (FULL[:PAGE] + FULL[2 * PAGE:], 250),
    "missing_row": (without(FULL, AT_RISK), 250),
    "complete": (FULL, 250),
    "duplicate_row": (without(FULL, AT_RISK) + [FULL[0]], 250),
    "really_removed": (without(FULL, AT_RISK), 249),
}


class Sandbox:
    def __init__(self, root):
        self.root = Path(root)
        self.cache = self.root / "home/.claude/cache/forge-installs"
        self.state = self.root / "ops/uninstall-risk/state.json"
        self.state.parent.mkdir(parents=True)
        (self.root / "stub").mkdir()
        (self.root / "stub/sitecustomize.py").write_text(FAKE_API)
        (self.root / "forge.py").write_text(FAKE_FORGE)
        self.db = self.root / "m.db"
        con = sqlite3.connect(self.db)
        con.execute("CREATE TABLE licenses(addonKey TEXT, raw TEXT)")
        con.execute("CREATE TABLE sync_meta(synced_at TEXT)")
        con.execute("INSERT INTO sync_meta VALUES('2026-12-01T00:00:00+00:00')")
        for row in FULL:
            lic = {"addonKey": LITE["marketplace_key"], "cloudSiteHostname": row["site"], "tier": "10 Users",
                   "cloudId": "cid-" + row["id"], "status": "active"}
            if row["site"] == AT_RISK:
                lic.update(status="inactive", maintenanceEndDate="2026-10-20")
            con.execute("INSERT INTO licenses VALUES(?,?)", (lic["addonKey"], json.dumps(lic)))
        con.commit()
        con.close()
        # the last confirmed read, old enough to be the 1-day and 7-day baseline
        check.snapshot_report(LITE, FULL, self.cache, dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=8))

    def _run(self, script, args, rows, total):
        (self.root / "list.json").write_text(json.dumps(rows))
        env = {"PATH": os.environ["PATH"], "HOME": str(self.root / "home"), "PYTHONPATH": str(self.root / "stub"),
               "PYTHONDONTWRITEBYTECODE": "1", "FORGE_CMD": f"{sys.executable} {self.root}/forge.py",
               "FAKE_LIST": str(self.root / "list.json"), "FAKE_TOTAL": str(total),
               "FORGE_EMAIL": "bot@example.com", "FORGE_API_TOKEN": "fake"}
        return subprocess.run([sys.executable, str(script), *args], env=env, capture_output=True, text=True,
                              timeout=120)

    def check(self, rows, total):
        """(exit code, Lite result, snapshots added)"""
        before = set(self.cache.glob("*.json"))
        done = self._run(CHECK, ["lite"], rows, total)
        return done.returncode, json.loads(done.stdout)["results"][0], len(set(self.cache.glob("*.json")) - before)

    def risk(self, rows, total, today):
        """(exit code, report or None, stderr)"""
        done = self._run(RISK, ["--json", "--no-usage", "--db", str(self.db), "--state", str(self.state),
                                "--today", today], rows, total)
        return done.returncode, json.loads(done.stdout) if done.stdout else None, done.stderr

    def state_sites(self):
        return json.loads(self.state.read_text())["sites"]


def removed(result, days):
    return [r["site"] for r in result.get("deltas", {}).get(days, {}).get("removed", [])]


class Base(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.box = Sandbox(temp.name)


class ForgeInstalls(Base):
    def assert_unknown(self, case):
        code, result, saved = self.box.check(*CASES[case])
        with self.subTest("no installed site is reported as removed"):
            self.assertEqual({d: len(removed(result, d)) for d in ("1", "7")}, {"1": 0, "7": 0})
        with self.subTest("the read is reported as failed"):
            self.assertEqual((code, result["read_status"]), (1, "failed"))
        with self.subTest("the incomplete list is not saved as a snapshot"):
            self.assertEqual(saved, 0)

    def test_missing_page(self):
        self.assert_unknown("missing_page")

    def test_missing_row(self):
        self.assert_unknown("missing_row")

    def test_control_duplicate_row(self):
        self.assert_unknown("duplicate_row")

    def test_control_complete(self):
        code, result, saved = self.box.check(*CASES["complete"])
        self.assertEqual((code, result["read_status"], removed(result, "1"), saved), (0, "ok", [], 1))

    def test_control_really_removed(self):
        code, result, saved = self.box.check(*CASES["really_removed"])
        self.assertEqual((code, result["read_status"], removed(result, "1"), saved), (0, "ok", [AT_RISK], 1))


class UninstallRisk(Base):
    def setUp(self):
        super().setUp()
        code, report, err = self.box.risk(*CASES["complete"], "2026-12-01")
        self.assertEqual((code, [s["site"] for s in report["at_risk"]]), (0, [AT_RISK]), err)
        self.confirmed = self.box.state.read_text()

    def assert_unknown(self, case):
        _, report, _ = self.box.risk(*CASES[case], "2026-12-02")
        with self.subTest("no installed site is reported as uninstalled (the patrol deletes its notice key)"):
            self.assertEqual([x["site"] for x in (report or {"changes": {"removed": []}})["changes"]["removed"]], [])
        with self.subTest("the state keeps the last confirmed result"):
            self.assertEqual(self.box.state_sites(), json.loads(self.confirmed)["sites"])
        code, report, err = self.box.risk(*CASES["complete"], "2026-12-03")
        self.assertEqual(code, 0, err)
        with self.subTest("the next complete read does not call the site newly at risk (the patrol drafts a reminder)"):
            self.assertEqual([x["site"] for x in report["changes"]["newly_at_risk"]], [])

    def test_missing_page(self):
        self.assert_unknown("missing_page")

    def test_missing_row(self):
        self.assert_unknown("missing_row")

    def test_control_duplicate_row(self):
        self.assert_unknown("duplicate_row")

    def test_control_complete(self):
        code, report, err = self.box.risk(*CASES["complete"], "2026-12-02")
        self.assertEqual((code, report["changes"]["removed"]), (0, []), err)
        self.assertIn(AT_RISK, self.box.state_sites())

    def test_control_really_removed(self):
        code, report, err = self.box.risk(*CASES["really_removed"], "2026-12-02")
        self.assertEqual((code, [x["site"] for x in report["changes"]["removed"]]), (0, [AT_RISK]), err)
        self.assertNotIn(AT_RISK, self.box.state_sites())


if __name__ == "__main__":
    unittest.main()
