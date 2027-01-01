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
                     mock.patch.object(fi, "CHECK", WORKTREE / ".claude/skills/forge-installs/scripts/check.py"),
                     mock.patch.object(fi, "SNAPSHOT_DIR", Path("/nonexistent/forge-installs-cache"))])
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
    run.count = lambda product: 0 if isinstance(by_app.get(product["key"]), BaseException) else len(
        {r["id"] for r in by_app.get(product["key"], [])})
    return run


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "forge-installs.json"

    def observe(self, run, now):
        return fi.observe(run=run, now=now, path=self.path, count=run.count)


class Products(unittest.TestCase):
    def test_the_four_product_apps_come_from_the_shared_registry(self):
        products = fi.products()
        self.assertEqual([p["key"] for p in products], ["lite", "full", "diagramly", "asyncapi"])
        self.assertTrue(all(p["forge_app_id"] for p in products))
        self.assertEqual({p["key"]: fi.BOARD_PRODUCT[p["key"]] for p in products},
                         {"lite": "LITE", "full": "FULL", "diagramly": "DIAGRAMLY", "asyncapi": "ASYNCAPI"})

    def test_the_board_cli_is_called_by_absolute_path_from_the_app_root(self):
        command, cwd = fi.command()
        self.assertEqual(command[0], str(fi.TOOL_DIR / "node"))  # launchd's PATH has no node and no volta
        self.assertEqual(command[1], str(fi.TOOL_DIR / "node_modules/@forge/cli/out/bin/cli.js"))
        self.assertTrue(all(Path(part).is_absolute() for part in command[:2]))
        self.assertNotIn(".volta", " ".join(command))  # the volta shim resolves forge from conf-app's node_modules
        self.assertEqual(command[2:], ["install", "list", "--json"])
        self.assertEqual(cwd, fi.marketplace.CONF_APP)  # forge refuses to run without manifest.yml in cwd


class PinnedCliLockfile(unittest.TestCase):
    """What install.sh installs is what the lockfile says, including the versions package.json overrides."""

    def setUp(self):
        folder = Path(__file__).resolve().parent / "forge-cli"
        self.package = json.loads((folder / "package.json").read_text())
        self.locked = json.loads((folder / "package-lock.json").read_text())["packages"]

    def test_the_lockfile_holds_the_pinned_cli(self):
        cli = self.locked["node_modules/@forge/cli"]
        self.assertEqual(cli["version"], self.package["dependencies"]["@forge/cli"])
        # with this flag npm installs the CLI's own shrinkwrap and silently ignores the overrides
        self.assertNotIn("hasShrinkwrap", cli)

    def test_every_exact_override_is_the_only_locked_version(self):
        for name, want in self.package["overrides"].items():
            found = {entry["version"] for path, entry in self.locked.items() if path.endswith(f"node_modules/{name}")}
            self.assertTrue(found, name)
            if want[0].isdigit():
                self.assertEqual(found, {want}, name)


class BoardOwnedCli(unittest.TestCase):
    """The board runs its own pinned Forge CLI, so conf-app's node_modules being deleted (by a disk clean) does not
    stop the new-sites section. A fake `node` stands in for the real one: it records its arguments and environment."""

    def setUp(self):
        from unittest import mock
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.app = root / "conf-app"  # an app checkout whose dependencies are NOT installed
        self.app.mkdir()
        (self.app / "manifest.yml").write_text("app:\n  id: ari:cloud:ecosystem::app/${APP_ID}\n")
        (self.app / "package.json").write_text('{"devDependencies": {"@forge/cli": "^13.5.0"}}')
        (self.app / ".env.forge.local").write_text("FORGE_EMAIL=bot@example.com\nFORGE_API_TOKEN='fake-token'\nOTHER=x\n")
        self.tool = root / "forge-cli"
        cli_js = self.tool / "node_modules/@forge/cli/out/bin/cli.js"
        cli_js.parent.mkdir(parents=True)
        cli_js.write_text("// fake\n")
        self.seen = root / "seen.json"
        node = root / "bin/node"
        node.parent.mkdir()
        node.write_text("#!/usr/bin/env python3\nimport json, os, sys\n"
                        f"json.dump({{'argv': sys.argv[1:], 'cwd': os.getcwd(), 'env': dict(os.environ)}}, open({str(self.seen)!r}, 'w'))\n"
                        "print('[]')\n")
        node.chmod(0o755)
        (self.tool / "node").symlink_to(node)
        for patch in (mock.patch.object(fi, "TOOL_DIR", self.tool), mock.patch.object(fi.marketplace, "CONF_APP", str(self.app)),
                      mock.patch.object(fi.marketplace, "ENV_FILE", str(self.app / ".env.forge.local"))):
            patch.start()
            self.addCleanup(patch.stop)

    def test_a_read_succeeds_when_the_app_checkout_has_no_node_modules(self):
        self.assertFalse((self.app / "node_modules").exists())
        self.assertEqual(fi.run_forge({"key": "lite", "forge_app_id": "fake-app"}), "[]\n")
        seen = json.loads(self.seen.read_text())
        self.assertEqual(seen["argv"], [str(self.tool / "node_modules/@forge/cli/out/bin/cli.js"), "install", "list", "--json"])
        self.assertEqual(Path(seen["cwd"]).resolve(), self.app.resolve())
        self.assertEqual(seen["env"]["APP_ID"], "fake-app")
        # credentials come from the env file, not from a keychain login that launchd cannot reach
        self.assertEqual((seen["env"]["FORGE_EMAIL"], seen["env"]["FORGE_API_TOKEN"]), ("bot@example.com", "fake-token"))
        self.assertNotIn("OTHER", seen["env"])
        # the CLI starts worker processes by the name `node`, so the pinned node's folder leads PATH
        self.assertEqual(seen["env"]["PATH"].split(":")[0], str((self.tool / "node").resolve().parent))

    def test_one_read_cannot_hold_the_refresh_loop_for_long(self):
        from unittest import mock
        with mock.patch("subprocess.run") as run:
            run.return_value = mock.Mock(returncode=0, stdout="[]")
            fi.run_forge({"key": "lite", "forge_app_id": "fake-app"})
        self.assertLessEqual(run.call_args.kwargs["timeout"], 60)  # Lite, the largest, took 19 s on 2026-12-06
        self.assertEqual(run.call_args.kwargs["env"]["APP_ID"], "fake-app")

    def test_a_missing_board_cli_says_where_it_should_be_and_how_to_install_it(self):
        from unittest import mock
        (self.tool / "node_modules/@forge/cli/out/bin/cli.js").unlink()
        with mock.patch("subprocess.run") as run, self.assertRaises(RuntimeError) as caught:
            fi.run_forge({"key": "lite", "forge_app_id": "fake-app"})
        run.assert_not_called()
        self.assertIn(str(self.tool), str(caught.exception))
        self.assertIn("forge-cli/install.sh", str(caught.exception))

    def test_missing_credentials_are_named_without_running_the_cli(self):
        from unittest import mock
        (self.app / ".env.forge.local").write_text("FORGE_EMAIL=bot@example.com\n")
        with mock.patch("subprocess.run") as run, self.assertRaises(RuntimeError) as caught:
            fi.run_forge({"key": "lite", "forge_app_id": "fake-app"})
        run.assert_not_called()
        self.assertIn("FORGE_API_TOKEN", str(caught.exception))

    def test_a_cli_failure_never_echoes_the_token(self):
        node = (self.tool / "node").resolve()
        node.write_text("#!/bin/sh\necho \"bad token $FORGE_API_TOKEN\" >&2\nexit 1\n")
        with self.assertRaises(RuntimeError) as caught:
            fi.run_forge({"key": "lite", "forge_app_id": "fake-app"})
        self.assertNotIn("fake-token", str(caught.exception))
        self.assertIn("exited 1", str(caught.exception))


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

    def test_confirmed_sites_are_the_last_complete_production_read(self):
        self.observe(cli(lite=[row("gone.atlassian.net"), row("example-dual.atlassian.net")]), T0)
        out = self.observe(cli(lite=[row("example-dual.atlassian.net"), row("example-dev.atlassian.net", "development")],
                               full=RuntimeError("forge exited 1")), T1)
        self.assertEqual(out["confirmed"]["LITE"], {"at": T1, "sites": {"example-dual"}, "fresh": True})
        self.assertEqual(out["confirmed"]["FULL"], {"at": T0, "sites": set(), "fresh": False})

    def test_an_app_never_read_completely_has_no_confirmed_sites(self):
        # also a ledger written before "confirmed" existed: its pairs may be uninstalled, so they do not count
        self.observe(cli(lite=[row("example-dual.atlassian.net")]), T0)
        ledger = json.loads(self.path.read_text())
        del ledger["apps"]["lite"]["confirmed"]
        self.path.write_text(json.dumps(ledger))
        out = self.observe(cli(lite=RuntimeError("forge exited 1")), T1)
        self.assertNotIn("LITE", out["confirmed"])

    def test_one_id_with_different_fields_is_rejected(self):
        out = self.observe(cli(lite=[row("example-a.atlassian.net", n="1"), row("example-b.atlassian.net", n="1")]), T0)
        self.assertIn("Duplicate", out["errors"]["lite"])

    def test_a_missing_cli_is_not_retried(self):
        fake = cli(lite=fi.SetupError("board Forge CLI not installed"))
        self.observe(fake, T0)
        self.assertEqual(fake.calls.count("lite"), 1)

    def test_the_count_reads_one_app_and_an_answer_without_a_count_fails(self):
        import io
        from unittest import mock
        good = {"data": {"ecosystem": {"appInstallationsByApp": {"totalCount": 7}}}}
        with mock.patch.object(fi, "credentials", return_value={"FORGE_EMAIL": "bot@example.com", "FORGE_API_TOKEN": "t"}), \
                mock.patch.object(fi.urllib.request, "urlopen") as urlopen:
            urlopen.return_value.__enter__.side_effect = lambda: io.BytesIO(json.dumps(good).encode())
            self.assertEqual(fi.total_installs({"forge_app_id": "fake-app"}), 7)
            self.assertIn("app/fake-app", json.dumps(json.loads(urlopen.call_args.args[0].data)["variables"]))
            for bad in ({"errors": [{"message": "x"}]}, {"data": {"ecosystem": None}}):
                urlopen.return_value.__enter__.side_effect = lambda: io.BytesIO(json.dumps(bad).encode())
                with self.assertRaises(ValueError):
                    fi.total_installs({"forge_app_id": "fake-app"})

    def test_an_app_with_no_successful_read_yet_leaves_tracking_open(self):
        out = self.observe(cli(lite=[], full=[], diagramly=[], asyncapi=ValueError("bad json")), T0)
        self.assertIsNone(out["tracked_since"])
        out = self.observe(cli(), T1)  # asyncapi's first good read is its baseline
        self.assertEqual(out["tracked_since"], T1)

    def test_the_four_apps_are_read_at_the_same_time(self):
        # hourly reads on the single refresh loop: one pass waits for the slowest app, not the sum of all four
        import threading
        barrier = threading.Barrier(4, timeout=5)  # breaks unless all four reads are in flight together
        fake = cli(lite=[row("a.atlassian.net")], full=[row("b.atlassian.net")])

        def run(product):
            barrier.wait()
            return fake(product)
        run.count = fake.count
        out = self.observe(run, T0)
        self.assertEqual(out["errors"], {})
        self.assertEqual(sorted(fake.calls), ["asyncapi", "diagramly", "full", "lite"])
        out = self.observe(cli(lite=[row("a.atlassian.net"), row("new.atlassian.net")],
                               full=[row("b.atlassian.net")]), T1)
        self.assertEqual([(i["site"], i["product"]) for i in out["installs"]], [("new", "LITE")])

    def test_one_slow_or_failing_app_does_not_stop_the_others(self):
        out = self.observe(cli(lite=fi.subprocess.TimeoutExpired("forge", 60), full=[row("a.atlassian.net")]), T0)
        self.assertEqual(list(out["errors"]), ["lite"])
        self.assertIn("TimeoutExpired", out["errors"]["lite"])
        self.assertIsNone(out["tracked_since"])

    def test_every_read_failing_raises(self):
        with self.assertRaises(RuntimeError):
            self.observe(cli(lite=OSError("no forge"), full=OSError("no forge"), diagramly=OSError("no forge"),
                             asyncapi=OSError("no forge")), T0)

    def test_one_cause_for_every_app_is_reported_once(self):
        cause = RuntimeError("board Forge CLI is not installed")
        with self.assertRaises(RuntimeError) as caught:
            self.observe(cli(lite=cause, full=cause, diagramly=cause, asyncapi=cause), T0)
        self.assertEqual(str(caught.exception).count("not installed"), 1)
        self.assertIn("lite, full, diagramly, asyncapi", str(caught.exception))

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


def snapshot(directory, key, at, sites, **override):
    """A forge-installs skill snapshot (check.py snapshot_report format) with fake sites."""
    app_id = next(p["forge_app_id"] for p in fi.products() if p["key"] == key)
    body = {"schema_version": 1, "app_id": app_id, "product": key, "queried_at": at.isoformat(),
            "scope": "all environments", "read_status": "ok", "rows": [row(s) for s in sites]}
    body.update(override)
    directory.mkdir(parents=True, exist_ok=True)
    (directory / f"{key}-{at:%Y%m%dT%H%M%S%f}Z.json").write_text(json.dumps(body))


class Seed(Base):
    """With no ledger yet, the earlier successful reads in the forge-installs skill's cache seed it, oldest first,
    so the first board pass is not a 7 to 14 day blank."""
    S0, S1, S2 = dt.datetime(2026, 9, 12, tzinfo=UTC), dt.datetime(2026, 11, 18, tzinfo=UTC), dt.datetime(2026, 11, 27, tzinfo=UTC)
    LIVE = dt.datetime(2026, 12, 6, tzinfo=UTC)

    def setUp(self):
        super().setUp()
        self.cache = self.path.parent / "cache"

    def observe(self, run, now):
        return fi.observe(run=run, now=now, path=self.path, snapshots=self.cache, count=run.count)

    def test_snapshots_seed_the_ledger_then_the_live_read_adds(self):
        for key in fi.BOARD_PRODUCT:
            snapshot(self.cache, key, self.S0, ["a.atlassian.net"])
        snapshot(self.cache, "lite", self.S2, ["a.atlassian.net", "b.atlassian.net"])  # out of order on purpose
        snapshot(self.cache, "lite", self.S1, ["a.atlassian.net"])
        out = self.observe(cli(lite=[row("a.atlassian.net"), row("b.atlassian.net"), row("c.atlassian.net")],
                               full=[row("a.atlassian.net")], diagramly=[row("a.atlassian.net")],
                               asyncapi=[row("a.atlassian.net")]), self.LIVE)
        got = {i["site"]: (i["first_seen"], i["after"]) for i in out["installs"]}
        self.assertEqual(got, {"b": (self.S2, self.S1), "c": (self.LIVE, self.S2)})
        self.assertEqual(out["tracked_since"], self.S0)
        self.assertEqual(out["seeded_from"], {k: [self.S0.date().isoformat(), (self.S2 if k == "lite" else self.S0).date().isoformat()]
                                              for k in fi.BOARD_PRODUCT})

    def test_invalid_or_foreign_snapshots_are_ignored(self):
        snapshot(self.cache, "lite", self.S0, ["a.atlassian.net"])
        snapshot(self.cache, "lite", self.S1, ["example-failed.atlassian.net"], read_status="failed")
        snapshot(self.cache, "lite", self.S1 + dt.timedelta(hours=1), ["example-other-schema.atlassian.net"], schema_version=2)
        snapshot(self.cache, "lite", self.S1 + dt.timedelta(hours=2), ["example-other-app.atlassian.net"], app_id="another-app")
        snapshot(self.cache, "lite", self.S1 + dt.timedelta(hours=3), [], rows=[{"id": "1"}])
        (self.cache / "lite-2026-05-16T19-19-09.tsv").write_text("old format")
        (self.cache / "lite-20261119T000000000000Z.json").write_text("{broken")
        out = self.observe(cli(lite=[row("a.atlassian.net")]), self.LIVE)
        self.assertEqual(out["installs"], [])
        self.assertEqual(out["seeded_from"]["lite"], [self.S0.date().isoformat()] * 2)

    def test_a_missing_or_empty_cache_falls_back_to_a_live_baseline(self):
        for make in (False, True):
            with self.subTest(empty_dir=make):
                if self.path.exists():
                    self.path.unlink()
                if make:
                    self.cache.mkdir(exist_ok=True)
                out = self.observe(cli(lite=[row("a.atlassian.net")]), self.LIVE)
                self.assertEqual((out["installs"], out["tracked_since"], out["seeded_from"]), ([], self.LIVE, {}))

    def test_an_existing_ledger_is_never_reseeded(self):
        self.observe(cli(lite=[row("a.atlassian.net")]), self.LIVE)
        snapshot(self.cache, "lite", self.S0, [])
        out = self.observe(cli(lite=[row("a.atlassian.net")]), self.LIVE + dt.timedelta(days=1))
        self.assertEqual((out["installs"], out["tracked_since"]), ([], self.LIVE))


class Rename(Base):
    """A Forge installation keeps its id when the site is renamed: the pair is known under its new name, not new."""
    def sites(self):
        return json.loads(self.path.read_text())["apps"]["lite"]["sites"]

    def test_a_renamed_site_is_not_new_and_is_stored_under_its_new_name(self):
        self.observe(cli(lite=[row("example-old.atlassian.net", n="inst-1")]), T0)
        out = self.observe(cli(lite=[row("example-renamed.atlassian.net", n="inst-1")]), T1)
        self.assertEqual(out["installs"], [])
        self.assertEqual(self.sites(), {"example-renamed": None})

    def test_a_new_pair_renamed_later_keeps_its_first_seen_under_the_new_name(self):
        self.observe(cli(lite=[]), T0)
        self.observe(cli(lite=[row("example-a.atlassian.net", n="inst-1")]), T1)
        out = self.observe(cli(lite=[row("example-b.atlassian.net", n="inst-1")]), T2)
        self.assertEqual([(i["site"], i["first_seen"], i["after"]) for i in out["installs"]], [("example-b", T1, T0)])

    def test_a_reinstall_with_a_new_id_on_a_known_site_is_not_new(self):
        self.observe(cli(lite=[row("example-a.atlassian.net", n="inst-1")]), T0)
        out = self.observe(cli(lite=[row("example-a.atlassian.net", n="inst-2")]), T1)
        self.assertEqual(out["installs"], [])

    def test_a_different_installation_on_a_new_site_is_still_new(self):
        self.observe(cli(lite=[row("example-a.atlassian.net", n="inst-1")]), T0)
        out = self.observe(cli(lite=[row("example-a.atlassian.net", n="inst-1"), row("example-b.atlassian.net", n="inst-2")]), T1)
        self.assertEqual([i["site"] for i in out["installs"]], ["example-b"])


class IdBackfill(Base):
    """A ledger written before installation ids were kept: the first successful read of an app backfills ids from
    the skill's saved reads, and a pair whose id was seen before under another name is a rename, not new."""
    S0, S1 = dt.datetime(2026, 11, 1, tzinfo=UTC), dt.datetime(2026, 12, 7, 22, tzinfo=UTC)
    LIVE = dt.datetime(2026, 12, 9, tzinfo=UTC)

    def setUp(self):
        super().setUp()
        self.cache = self.path.parent / "cache"
        snapshot(self.cache, "lite", self.S0, [], rows=[row("example-old.atlassian.net", n="inst-1"), row("example-kept.atlassian.net", n="inst-2")])
        snapshot(self.cache, "lite", self.S1, [], rows=[row("example-renamed.atlassian.net", n="inst-1"), row("example-kept.atlassian.net", n="inst-2"),
                                                       row("example-new.atlassian.net", n="inst-3")])
        new = lambda first_seen, after: {"first_seen": first_seen.isoformat(), "after": after.isoformat()}  # noqa: E731
        app = {"baseline_at": self.S0.isoformat(), "last_ok_at": self.S1.isoformat(),
               "sites": {"example-old": None, "example-kept": None, "example-renamed": new(self.S1, self.S0),
                         "example-new": new(self.S1, self.S0)}}
        self.v1 = {"schema_version": 1, "apps": {"lite": app}}
        self.path.write_text(json.dumps(self.v1))

    def observe(self, run, now):
        return fi.observe(run=run, now=now, path=self.path, snapshots=self.cache, count=run.count)

    def live(self):
        return cli(lite=[row("example-renamed.atlassian.net", n="inst-1"), row("example-kept.atlassian.net", n="inst-2"),
                         row("example-new.atlassian.net", n="inst-3")])

    def test_a_false_new_rename_in_an_old_ledger_becomes_known(self):
        out = self.observe(self.live(), self.LIVE)
        self.assertEqual([(i["site"], i["first_seen"]) for i in out["installs"]], [("example-new", self.S1)])
        saved = json.loads(self.path.read_text())
        self.assertEqual(saved["schema_version"], 1)  # an older board can still read it
        self.assertEqual(saved["apps"]["lite"]["sites"]["example-renamed"], None)
        self.assertNotIn("example-old", saved["apps"]["lite"]["sites"])

    def test_the_old_ledger_is_kept_before_its_first_migration(self):
        self.observe(self.live(), self.LIVE)
        backup = self.path.with_name(self.path.name + ".pre-ids")
        self.assertEqual(json.loads(backup.read_text()), self.v1)
        self.assertEqual(backup.stat().st_mode & 0o077, 0)

    def test_a_failed_read_leaves_that_app_unmigrated(self):
        self.observe(cli(lite=RuntimeError("forge exited 1")), self.LIVE)
        self.assertEqual(json.loads(self.path.read_text())["apps"]["lite"], self.v1["apps"]["lite"])


class SeededFirstPass(Base):
    def test_the_first_board_pass_shows_both_weeks_and_the_latest_sites(self):
        from sources import sites
        cache = self.path.parent / "cache"
        sydney = sites.SYDNEY
        reads = [(dt.datetime(2026, 9, 1, 12, tzinfo=sydney), ["a"]),  # older than the 60-day list
                 (dt.datetime(2026, 10, 20, 12, tzinfo=sydney), ["a", "f"]),
                 (dt.datetime(2026, 10, 27, 12, tzinfo=sydney), ["a", "f", "b"]),
                 (dt.datetime(2026, 11, 3, 12, tzinfo=sydney), ["a", "f", "b", "c", "d"])]
        for key in fi.BOARD_PRODUCT:
            for at, names in reads:
                snapshot(cache, key, at, [f"{n}.atlassian.net" for n in names] if key == "lite" else [])
        live = cli(lite=[row(f"{n}.atlassian.net") for n in "afbcde"])
        now = dt.datetime(2026, 11, 6, 20, 0, tzinfo=sydney)  # this week 31 Oct..6 Nov, before 24..30 Oct
        out = sites.fetch(forge=lambda: fi.observe(run=live, now=now, path=self.path, snapshots=cache, count=live.count),
                          licenses=lambda: [], now=now)
        self.assertEqual(out["funnel"],
                         {"now": [3, None, None, None, 0], "before": [1, None, None, None, 0]})
        self.assertEqual([r["name"] for r in out["rows"]], ["e", "d", "c", "b", "f"])
        self.assertNotIn("tracked_since", out)


if __name__ == "__main__":
    unittest.main()
