#!/usr/bin/env python3
"""Offline tests for lite_licence_inactive_kv.py. No network, no wrangler.

Run from the repo root:
    python3 -m unittest discover -s .claude/skills/uninstall-risk/scripts -p 'test_*.py'
"""
import io
import subprocess
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lite_licence_inactive_kv as kv  # noqa: E402

PROD = "fe9042cb20994651b0a2ef9e68f9037c"
STG = "fd87eed34f864190880a4b44d25c0e91"


class Recorder:
    def __init__(self, stdout=""):
        self.calls = []
        self.stdout = stdout

    def __call__(self, cmd):
        self.calls.append(list(cmd))
        return subprocess.CompletedProcess(cmd, 0, stdout=self.stdout, stderr="")


def run(argv, runner=None):
    runner = runner or Recorder()
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        try:
            code = kv.main(argv, runner=runner)
        except SystemExit as e:  # argparse errors
            code = e.code
    return code, out.getvalue(), err.getvalue(), runner


class KeyAndValue(unittest.TestCase):
    def test_key_is_lowercase_subdomain_from_any_form(self):
        for site in ["example-tenant", "Example-Tenant", "example-tenant.atlassian.net",
                     "https://example-tenant.atlassian.net/wiki"]:
            self.assertEqual(kv.site_key(site), "lite-licence-inactive:example-tenant", site)

    def test_rejects_garbage_site(self):
        for site in ["", "a b", "../x", "-x"]:
            with self.assertRaises(ValueError, msg=site):
                kv.site_key(site)

    def test_value_matches_backend_shape(self):
        self.assertEqual(kv.value_for("2026-12-13"), '{"predictedUninstall":"2026-12-13"}')

    def test_rejects_bad_dates(self):
        for date in ["2026-02-30", "13 December", "2026-1-3", ""]:
            with self.assertRaises(ValueError, msg=date):
                kv.value_for(date)


class Commands(unittest.TestCase):
    def test_env_is_required(self):
        code, _, _, runner = run(["put", "--site", "example-tenant", "--date", "2026-12-13"])
        self.assertEqual(code, 2)
        self.assertEqual(runner.calls, [])

    def test_put_is_a_dry_run_by_default(self):
        code, out, _, runner = run(["put", "--env", "production", "--site", "example-tenant", "--date", "2026-12-13"])
        self.assertEqual(code, 0)
        self.assertEqual(runner.calls, [])
        self.assertIn("dry run", out)
        self.assertIn(PROD, out)

    def test_put_apply_writes_remote_to_the_named_namespace(self):
        code, _, _, runner = run(["put", "--env", "staging", "--site", "example-tenant.atlassian.net",
                                  "--date", "2026-12-13", "--apply"])
        self.assertEqual(code, 0)
        self.assertEqual(runner.calls, [[
            "npx", "wrangler", "kv", "key", "put", "--namespace-id", STG, "--remote",
            "lite-licence-inactive:example-tenant", '{"predictedUninstall":"2026-12-13"}',
        ]])

    def test_put_needs_a_valid_date(self):
        for extra in [[], ["--date", "2026-02-30"]]:
            code, _, err, runner = run(["put", "--env", "staging", "--site", "example-tenant", "--apply", *extra])
            self.assertEqual(code, 2, extra)
            self.assertEqual(runner.calls, [])
            self.assertIn("error", err)

    def test_delete_apply(self):
        code, _, _, runner = run(["delete", "--env", "production", "--site", "example-tenant", "--apply"])
        self.assertEqual(code, 0)
        self.assertEqual(runner.calls, [[
            "npx", "wrangler", "kv", "key", "delete", "--namespace-id", PROD, "--remote",
            "lite-licence-inactive:example-tenant",
        ]])

    def test_delete_dry_run(self):
        code, out, _, runner = run(["delete", "--env", "production", "--site", "example-tenant"])
        self.assertEqual(code, 0)
        self.assertEqual(runner.calls, [])
        self.assertIn("dry run", out)

    def test_get_reads(self):
        code, out, _, runner = run(["get", "--env", "staging", "--site", "example-tenant"],
                                   Recorder(stdout='{"predictedUninstall":"2026-12-13"}\n'))
        self.assertEqual(code, 0)
        self.assertEqual(runner.calls[0][4], "get")
        self.assertIn("2026-12-13", out)


if __name__ == "__main__":
    unittest.main()
