#!/usr/bin/env python3
"""Offline checks for last-hours-watch. Synthetic fixtures only: no network, no credentials, no real tenant.

Run from the repo root:
    python3 -m unittest discover -s .claude/skills/last-hours-watch/scripts -p 'test_*.py'

testdata/expected.json is the output of the previous copy of check.py (the Orca bot home) on
testdata/rows.json + testdata/catalog.json with the same arguments as OFFLINE_ARGS. The moved copy
must produce identical output.
"""
import datetime as dt
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "testdata")
OFFLINE_ARGS = ["--input", os.path.join(DATA, "rows.json"), "--now", "2026-12-04T12:00:00Z", "--hours", "24", "--all"]
ENV_KEY = "LAST_HOURS_WATCH_DATA"


def run(script, args, cwd, env_data=None):
    env = {k: v for k, v in os.environ.items() if k != ENV_KEY}
    if env_data:
        env[ENV_KEY] = env_data
    return subprocess.run([sys.executable, script, *args], cwd=cwd, env=env, capture_output=True, text=True)


class FakeRepo:
    """A temp tree shaped like a checkout: <root>/.claude/skills/last-hours-watch/scripts (real copies, no symlinks)."""

    def __init__(self, with_data):
        self.root = tempfile.mkdtemp(prefix="lhw-repo-")
        self.scripts = os.path.join(self.root, ".claude", "skills", "last-hours-watch", "scripts")
        os.makedirs(self.scripts)
        for name in ("check.py", "watch.py", "paid_prompts.py"):
            shutil.copy(os.path.join(HERE, name), self.scripts)
        self.data = os.path.join(self.root, "private", "operations", "last-hours-watch")
        os.makedirs(os.path.join(self.root, "private"))  # an uninitialised submodule is an empty dir
        if with_data:
            os.makedirs(self.data)
            shutil.copy(os.path.join(DATA, "catalog.json"), os.path.join(self.data, "known_errors.json"))

    def script(self, name):
        return os.path.join(self.scripts, name)

    def cleanup(self):
        shutil.rmtree(self.root, ignore_errors=True)


class TestOutputUnchanged(unittest.TestCase):
    def test_output_matches_previous_copy(self):
        with open(os.path.join(DATA, "expected.json")) as f:
            expected = json.load(f)
        res = run(os.path.join(HERE, "check.py"), [*OFFLINE_ARGS, "--catalog", os.path.join(DATA, "catalog.json")],
                  cwd=tempfile.gettempdir())
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout), expected)

    def test_fixture_covers_each_list(self):
        with open(os.path.join(DATA, "expected.json")) as f:
            t = json.load(f)["totals"]
        self.assertGreater(t["new_unknown"], 0)
        self.assertGreater(t["known_spiking"], 0)
        self.assertGreater(t["known_ok"], 0)


class TestDataDirResolution(unittest.TestCase):
    def setUp(self):
        self.other_cwd = tempfile.mkdtemp(prefix="lhw-cwd-")

    def tearDown(self):
        shutil.rmtree(self.other_cwd, ignore_errors=True)

    def test_default_catalog_from_repo_private_any_cwd(self):
        repo = FakeRepo(with_data=True)
        try:
            with open(os.path.join(DATA, "expected.json")) as f:
                expected = json.load(f)
            res = run(repo.script("check.py"), OFFLINE_ARGS, cwd=self.other_cwd)
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertEqual(json.loads(res.stdout), expected)
        finally:
            repo.cleanup()

    def test_env_override(self):
        repo = FakeRepo(with_data=False)
        alt = tempfile.mkdtemp(prefix="lhw-data-")
        try:
            shutil.copy(os.path.join(DATA, "catalog.json"), os.path.join(alt, "known_errors.json"))
            res = run(repo.script("check.py"), OFFLINE_ARGS, cwd=self.other_cwd, env_data=alt)
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertEqual(json.loads(res.stdout)["totals"]["signatures"], 5)
        finally:
            repo.cleanup()
            shutil.rmtree(alt, ignore_errors=True)

    def test_missing_private_fails_clearly(self):
        repo = FakeRepo(with_data=False)
        try:
            for name, args in (("check.py", OFFLINE_ARGS), ("watch.py", [])):
                res = run(repo.script(name), args, cwd=self.other_cwd)
                self.assertNotEqual(res.returncode, 0, name)
                self.assertIn("last-hours-watch data not found", res.stderr, name)
                self.assertIn(os.path.join(repo.data, "known_errors.json"), res.stderr, name)
                self.assertIn(ENV_KEY, res.stderr, name)
        finally:
            repo.cleanup()

    def test_watch_reads_state_from_data_dir(self):
        repo = FakeRepo(with_data=True)
        try:
            now = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            with open(os.path.join(repo.data, "state.json"), "w") as f:
                json.dump({"interval_h": 16, "last_check": now, "last_spiking": []}, f)
            res = run(repo.script("watch.py"), [], cwd=self.other_cwd)  # not due: no network
            self.assertEqual(res.returncode, 0, res.stderr)
            out = json.loads(res.stdout)
            self.assertEqual(out["status"], "skip")
            self.assertEqual(out["interval_h"], 16)
            self.assertEqual(out["last_check"], now)
        finally:
            repo.cleanup()


class ViewerFailureKind(unittest.TestCase):
    """Mermaid module failures keep one kind across the old raw text and the fixed text that replaced it."""

    def test_mermaid_module_failures(self):
        sys.path.insert(0, HERE)
        from check import viewer_failure_kind
        url = "https://cdn.example.test/_ctx_x/vendor/mermaid/"
        cases = [
            ("chunk_load_failed", f"The requested module '{url}" + "x" * 200),
            ("chunk_load_failed", "Mermaid requested module lacks an export: chunk-N6HA57SN.mjs"),
            ("chunk_load_failed", f"error loading dynamically imported module: {url}dagre-HYZIYJDO.mjs"),
            ("chunk_load_failed", "Mermaid dynamically imported module failed to load: dagre-HYZIYJDO.mjs"),
            ("mermaid_no_initialize", "r.initialize is not a function"),
            ("mermaid_no_initialize", f"mermaid module at {url}mermaid.esm.min.mjs has no initialize()"),
            ("mermaid_no_initialize", "Mermaid module has no initialize(): mermaid.esm.min.mjs"),
            ("mermaid_layout_no_render", "O.render is not a function"),
            ("mermaid_layout_no_render", "x.render is not a function"),
            ("mermaid_layout_no_render", "Mermaid layout module has no render(): dagre-HYZIYJDO.mjs"),
            ("mermaid_layout_no_render", "Mermaid layout module has no render(): unidentified"),
        ]
        for kind, reason in cases:
            self.assertEqual(viewer_failure_kind(reason), kind, reason)
        self.assertEqual(viewer_failure_kind("svg element not in render tree"), "svg element not in render tree")


if __name__ == "__main__":
    unittest.main()
