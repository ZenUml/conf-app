#!/usr/bin/env python3
"""An install list that misses rows without repeating any must not turn an installed site into a removed one.

Offline and synthetic. The real check.py and risk.py run as subprocesses. Only two things are replaced: the Forge CLI
(FORGE_CMD prints a fixture list per attempt) and urllib's urlopen (answers every request with the API's totalCount and
a page of installations, or fails; no request leaves the machine). HOME, the state file and the licence database are temporary.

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
from unittest import mock

HERE = Path(__file__).resolve().parent
CHECK = HERE / "check.py"
RISK = HERE.parents[1] / "uninstall-risk/scripts/risk.py"
sys.path.insert(0, str(HERE))
import check  # noqa: E402

LITE = next(p for p in json.loads(check.REGISTRY.read_text())["products"] if p["key"] == "lite")
PAGE = 100  # the Forge CLI's page size
AT_RISK = "example-a.atlassian.net"     # installed, Lite licence inactive
ACTIVE = "example-b.atlassian.net"      # installed, Lite licence active

# prints the next of the lists in FAKE_LISTS on each call, the last one again when they run out
FAKE_FORGE = """import json, os
from pathlib import Path
calls = Path(os.environ["FAKE_CALLS"])
n = len(calls.read_text()) if calls.exists() else 0
calls.write_text("x" * (n + 1))
lists = json.loads(Path(os.environ["FAKE_LISTS"]).read_text())
print(json.dumps(lists[min(n, len(lists) - 1)]))
"""
FAKE_API = """import io, json, os, urllib.error, urllib.request
def urlopen(request, *args, **kwargs):
    if os.environ["FAKE_TOTAL"] == "unreachable":
        raise urllib.error.URLError("fake outage")
    nodes = json.loads(open(os.environ["FAKE_NODES"]).read())
    start = int(json.loads(request.data)["variables"].get("after") or 0)
    page = {"hasNextPage": start + 100 < len(nodes), "endCursor": str(start + 100)}
    body = {"data": {"ecosystem": {"appInstallationsByApp": {
        "totalCount": int(os.environ["FAKE_TOTAL"]), "nodes": nodes[start:start + 100], "pageInfo": page}}}}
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


def cloud_id(row):
    return f"00000000-0000-4000-8000-{int(row['id'].removeprefix('install-')):012d}"


def api_nodes(rows):
    return [{"id": r["id"], "installationContext": f"ari:cloud:confluence::site/{cloud_id(r)}"} for r in rows]


FULL = full_list()
# name: (rows the CLI prints, installations that really exist)
CASES = {
    "missing_page": (FULL[:PAGE] + FULL[2 * PAGE:], 250),
    "missing_row": (without(FULL, AT_RISK), 250),
    "complete": (FULL, 250),
    "repeated_row": (FULL + [FULL[0]], 250),
    "duplicate_row": (without(FULL, AT_RISK) + [FULL[0]], 250),
    "really_removed": (without(FULL, AT_RISK), 249),
    "no_total": (FULL, "unreachable"),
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
        self.baseline_at = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=8)
        self.baseline = Path(check.snapshot_report(LITE, FULL, self.cache, self.baseline_at)["source_ref"])

    def forget_baseline_total(self):
        """Make the baseline one saved before totalCount was recorded."""
        snapshot = json.loads(self.baseline.read_text())
        del snapshot["total_count"]
        self.baseline.write_text(json.dumps(snapshot))

    def _run(self, script, args, rows, total, first=(), nodes=None):
        """first: lists printed by the attempts before the one that prints rows; nodes: the API's own list"""
        (self.root / "lists.json").write_text(json.dumps([*first, rows]))
        nodes = nodes or api_nodes(without(FULL, AT_RISK) if total == 249 else FULL)
        (self.root / "nodes.json").write_text(json.dumps(nodes))
        (self.root / "calls").unlink(missing_ok=True)
        env = {"PATH": os.environ["PATH"], "HOME": str(self.root / "home"), "PYTHONPATH": str(self.root / "stub"),
               "PYTHONDONTWRITEBYTECODE": "1", "FORGE_CMD": f"{sys.executable} {self.root}/forge.py",
               "FAKE_LISTS": str(self.root / "lists.json"), "FAKE_CALLS": str(self.root / "calls"),
               "FAKE_TOTAL": str(total), "FAKE_NODES": str(self.root / "nodes.json"),
               "FORGE_EMAIL": "bot@example.com", "FORGE_API_TOKEN": "fake"}
        return subprocess.run([sys.executable, str(script), *args], env=env, capture_output=True, text=True,
                              timeout=120)

    def attempts(self):
        calls = self.root / "calls"
        return len(calls.read_text()) if calls.exists() else 0

    def check(self, rows, total, first=(), nodes=None):
        """(exit code, Lite result, snapshots added)"""
        before = set(self.cache.glob("*.json"))
        done = self._run(CHECK, ["lite"], rows, total, first, nodes)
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
        with self.subTest("it says the status is unknown and names the last snapshot"):
            self.assertEqual(result["installation_status"], "unknown")
            self.assertIn("installation status is unknown", result["reason"])
            self.assertEqual((result["last_snapshot"]["queried_at"], result["last_snapshot"]["count_checked"]),
                             (self.box.baseline_at.isoformat(), True))
        return result

    def test_missing_page(self):
        self.assert_unknown("missing_page")

    def test_missing_row(self):
        self.assert_unknown("missing_row")

    def test_control_duplicate_row(self):
        self.assert_unknown("duplicate_row")

    def test_retry_succeeds(self):
        rows, total = CASES["complete"]
        code, result, saved = self.box.check(rows, total, first=[CASES["missing_row"][0], CASES["missing_page"][0]])
        self.assertEqual((code, result["read_status"], removed(result, "1"), saved), (0, "ok", [], 1))
        self.assertEqual(self.box.attempts(), 3)

    def test_retries_run_out(self):
        result = self.assert_unknown("missing_row")
        self.assertEqual(self.box.attempts(), check.READ_ATTEMPTS)
        self.assertIn("249 installations listed, totalCount 250 before and 250 after (attempt 3 of 3)", result["reason"])

    def test_no_total(self):
        self.assertIn("no totalCount: <urlopen error fake outage>", self.assert_unknown("no_total")["reason"])

    def test_no_credentials(self):
        with mock.patch.object(check, "ROOT", self.box.root), mock.patch.dict(os.environ, clear=True), \
                mock.patch.object(check.subprocess, "run") as run:
            with self.assertRaisesRegex(check.CredentialsMissing, "FORGE_EMAIL and FORGE_API_TOKEN not set"):
                check.read_complete(LITE["forge_app_id"])
            run.assert_not_called()
            (self.box.root / ".env.forge.local").write_text("FORGE_EMAIL='bot@example.com'\nFORGE_API_TOKEN=a=b\n")
            self.assertEqual(check.credentials(), {"FORGE_EMAIL": "bot@example.com", "FORGE_API_TOKEN": "a=b"})

    def test_count_changes_during_the_read(self):
        done = mock.Mock(returncode=0, stdout=json.dumps(FULL))
        with mock.patch.object(check, "total_count", return_value=250), \
                mock.patch.object(check, "cloud_ids", return_value=(251, {})), \
                mock.patch.object(check.subprocess, "run", return_value=done):
            with self.assertRaisesRegex(RuntimeError, "totalCount 250 before and 251 after"):
                check.read_once(LITE["forge_app_id"], {})

    def test_each_saved_row_has_its_cloud_id(self):
        _, result, _ = self.box.check(*CASES["complete"])
        saved = json.loads(Path(result["source_ref"]).read_text())["rows"]
        self.assertEqual([r["cloudId"] for r in saved], [cloud_id(r) for r in FULL])

    def test_a_row_without_a_cloud_id_makes_the_list_incomplete(self):
        nodes = api_nodes(FULL)
        other = {"id": "install-999", "installationContext": nodes[7]["installationContext"]}
        for name, node in {"no context": {**nodes[7], "installationContext": None},
                           "not a Confluence site": {**nodes[7], "installationContext": "ari:cloud:jira::site/x"},
                           "another installation": other}.items():
            with self.subTest(name):
                code, result, saved = self.box.check(*CASES["complete"], nodes=[*nodes[:7], node, *nodes[8:]])
                self.assertEqual((code, result["read_status"], saved), (1, "failed", 0))
                self.assertIn("1 of 250 installations have no cloudId", result["reason"])

    def test_baseline_without_a_total_is_marked(self):
        def marks():
            deltas = self.box.check(*CASES["complete"])[1]["deltas"]
            return {deltas[d]["baseline_count_checked"] for d in ("1", "7")}
        self.assertEqual(marks(), {True})
        self.box.forget_baseline_total()
        self.assertEqual(marks(), {False})

    def test_control_repeated_row_with_none_missing(self):
        code, result, saved = self.box.check(*CASES["repeated_row"])
        self.assertEqual((code, result["installations"], removed(result, "1"), saved), (0, 250, [], 1))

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
        code, report, err = self.box.risk(*CASES[case], "2026-12-02")
        with self.subTest("it exits 2 with the reason and the last snapshot"):
            self.assertEqual(code, 2)
            self.assertIn("installation status is unknown", err)
            self.assertIn("Last snapshot: ", err)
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

    def test_no_total(self):
        self.assert_unknown("no_total")

    def test_given_snapshot_without_a_total_is_marked(self):
        def header():
            done = self.box._run(RISK, ["--no-usage", "--no-save", "--db", str(self.box.db), "--today", "2026-12-02",
                                        "--state", str(self.box.root / "none/x/state.json"),
                                        "--snapshot", str(self.box.baseline)], FULL, 250)
            self.assertEqual(done.returncode, 0, done.stderr)
            return done.stdout.splitlines()[1]
        self.assertNotIn("not count-checked", header())
        self.box.forget_baseline_total()
        self.assertIn("(not count-checked: it may miss installed sites)", header())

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
