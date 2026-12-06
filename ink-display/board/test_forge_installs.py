"""sources/forge_installs.py: production installs from `forge install list --json`, and when each (site, app) pair
was first seen. The CLI list has no install date, so a pair is NEW when it is absent from every earlier successful
read of that app; the first successful read is a baseline, not a wave of new sites. All CLI output here is fake.
"""
import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path

from sources import forge_installs as fi

UTC = dt.timezone.utc
WORKTREE = Path(__file__).resolve().parents[2]  # this checkout's registry and parser, not the main checkout's
_patches = []


def setUpModule():
    from unittest import mock
    _patches.extend([mock.patch.object(fi, "REGISTRY", WORKTREE / ".claude/skills/customer-data/products.json"),
                     mock.patch.object(fi, "CHECK", WORKTREE / ".claude/skills/forge-installs/scripts/check.py")])
    for patch in _patches:
        patch.start()


def tearDownModule():
    for patch in _patches:
        patch.stop()
T0 = dt.datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
T1 = T0 + dt.timedelta(days=1)
T2 = T0 + dt.timedelta(days=2)


def row(site, env="production", n=None):
    """One record as the Forge CLI prints it (fields checked against a live read on 2026-12-06)."""
    return {"id": n or f"id-{env}-{site}", "environment": env, "site": site, "product": "Confluence",
            "majorVersion": "8 (Latest)", "appVersion": "8.1.0", "status": "Up-to-date"}


def cli(**by_app):
    """A fake runner: by_app = {"lite": [rows] or an exception}; apps not given return []."""
    calls = []

    def run(product):
        calls.append(product["key"])
        out = by_app.get(product["key"], [])
        if isinstance(out, BaseException):
            raise out
        return json.dumps(out)
    run.calls = calls
    return run


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "forge-installs.json"

    def observe(self, run, now):
        return fi.observe(run=run, now=now, path=self.path)


class Products(unittest.TestCase):
    def test_the_four_product_apps_come_from_the_shared_registry(self):
        products = fi.products()
        self.assertEqual([p["key"] for p in products], ["lite", "full", "diagramly", "asyncapi"])
        self.assertTrue(all(p["forge_app_id"] for p in products))
        self.assertEqual({p["key"]: fi.BOARD_PRODUCT[p["key"]] for p in products},
                         {"lite": "LITE", "full": "FULL", "diagramly": "DIAGRAMLY", "asyncapi": "ASYNCAPI"})

    def test_the_cli_is_called_by_absolute_path_from_the_app_root(self):
        command, cwd = fi.command()
        self.assertTrue(Path(command[0]).is_absolute())  # launchd's PATH has no volta
        self.assertEqual(command[1:], ["install", "list", "--json"])
        self.assertEqual(cwd, fi.marketplace.CONF_APP)  # forge refuses to run without manifest.yml in cwd


class Timeout(unittest.TestCase):
    def test_one_read_cannot_hold_the_refresh_loop_for_long(self):
        from unittest import mock
        with mock.patch("subprocess.run") as run:
            run.return_value = mock.Mock(returncode=0, stdout="[]")
            fi.run_forge({"key": "lite", "forge_app_id": "fake-app"})
        self.assertLessEqual(run.call_args.kwargs["timeout"], 60)  # Lite, the largest, took 19 s on 2026-12-06
        self.assertEqual(run.call_args.kwargs["env"]["APP_ID"], "fake-app")


class Parse(unittest.TestCase):
    def test_only_production_sites_count_and_hosts_become_site_keys(self):
        raw = json.dumps([row("Alpha.atlassian.net"), row("beta.atlassian.net", "staging"),
                          row("gamma.atlassian.net", "pr-12"), row("example-dev.atlassian.net", "development")])
        self.assertEqual(fi.production_sites(raw), {"alpha"})

    def test_incomplete_or_duplicate_records_reject_the_whole_read(self):
        for bad in ([{"id": "x", "environment": "production"}], [row("a.atlassian.net", n="1"), row("b.atlassian.net", n="1")],
                    {"rows": []}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                fi.production_sites(json.dumps(bad))


class Ledger(Base):
    def test_the_first_read_is_a_baseline_with_no_new_sites(self):
        out = self.observe(cli(lite=[row("a.atlassian.net"), row("b.atlassian.net")]), T0)
        self.assertEqual(out["installs"], [])
        self.assertEqual(out["tracked_since"], T0)
        self.assertEqual(out["errors"], {})

    def test_a_pair_absent_from_earlier_reads_is_new_with_the_read_interval(self):
        self.observe(cli(lite=[row("a.atlassian.net")]), T0)
        out = self.observe(cli(lite=[row("a.atlassian.net"), row("new.atlassian.net")], full=[row("a.atlassian.net")]), T1)
        self.assertEqual(sorted((i["site"], i["product"]) for i in out["installs"]), [("a", "FULL"), ("new", "LITE")])
        new = next(i for i in out["installs"] if i["site"] == "new")
        self.assertEqual((new["first_seen"], new["after"]), (T1, T0))
        self.assertEqual(out["tracked_since"], T0)

    def test_a_new_pair_keeps_its_first_seen_time_on_later_reads(self):
        self.observe(cli(lite=[]), T0)
        self.observe(cli(lite=[row("new.atlassian.net")]), T1)
        out = self.observe(cli(lite=[row("new.atlassian.net")]), T2)
        self.assertEqual([(i["site"], i["first_seen"]) for i in out["installs"]], [("new", T1)])

    def test_an_uninstall_and_reinstall_of_the_same_app_is_not_new_again(self):
        self.observe(cli(lite=[row("a.atlassian.net")]), T0)
        self.observe(cli(lite=[]), T1)
        out = self.observe(cli(lite=[row("a.atlassian.net")]), T2)
        self.assertEqual(out["installs"], [])

    def test_a_failed_read_is_never_a_removal_and_reports_the_app(self):
        self.observe(cli(lite=[row("a.atlassian.net")]), T0)
        self.observe(cli(lite=[row("a.atlassian.net"), row("new.atlassian.net")]), T1)
        out = self.observe(cli(lite=RuntimeError("forge exited 1"), full=[]), T2)
        self.assertEqual([i["site"] for i in out["installs"]], ["new"])
        self.assertEqual(list(out["errors"]), ["lite"])
        self.assertIn("RuntimeError", out["errors"]["lite"])

    def test_an_app_with_no_successful_read_yet_leaves_tracking_open(self):
        out = self.observe(cli(lite=[], full=[], diagramly=[], asyncapi=ValueError("bad json")), T0)
        self.assertIsNone(out["tracked_since"])
        out = self.observe(cli(), T1)  # asyncapi's first good read is its baseline
        self.assertEqual(out["tracked_since"], T1)

    def test_every_read_failing_raises(self):
        with self.assertRaises(RuntimeError):
            self.observe(cli(lite=OSError("no forge"), full=OSError("no forge"), diagramly=OSError("no forge"),
                             asyncapi=OSError("no forge")), T0)

    def test_the_ledger_is_private_and_holds_no_cli_rows(self):
        self.observe(cli(lite=[row("a.atlassian.net")]), T0)
        saved = json.loads(self.path.read_text())
        self.assertEqual(saved["apps"]["lite"]["sites"], {"a": None})  # None = in the baseline
        self.assertEqual(self.path.stat().st_mode & 0o077, 0)
        self.assertTrue(str(fi.LEDGER_PATH).startswith(str(Path.home() / ".local/share/remarkable-board")))

    def test_a_corrupt_ledger_is_a_new_baseline_not_a_crash(self):
        self.path.write_text("{not json")
        out = self.observe(cli(lite=[row("a.atlassian.net")]), T0)
        self.assertEqual(out["installs"], [])
        self.assertEqual(out["tracked_since"], T0)


if __name__ == "__main__":
    unittest.main()
