"""Which scripts still depend on JQL, which Mixpanel refuses for our service accounts.

The refusal (403 jql_identity_not_allowed) was found one consumer at a time, as each
script failed. This list is every consumer that is left, so a new one fails CI and a
ported one has to be taken off.
"""

import os
import re
import subprocess
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../.."))

# Do not add to this list: use `mp_query.py count` / `raw` (references/read-only-cli.md).
STILL_ON_JQL = {
    ".claude/skills/client-health/scripts/health_score.py",
    ".claude/skills/customer-timeline/scripts/timeline.py",
    ".claude/skills/detect-bypassers/scripts/detect_bypassers.py",
    ".claude/skills/macro-count/scripts/macro_count.py",
    ".claude/skills/mixpanel/scripts/graph_compressed_swr_cases.py",
    ".claude/skills/mixpanel/scripts/mp_quota.py",
    ".claude/skills/mixpanel/scripts/mp_schema.py",
    ".claude/skills/mixpanel/scripts/team_share_outcome.py",
    ".claude/skills/paywall/scripts/paywall_queries.py",
}

# The shared runner itself.
RUNNER = ".claude/skills/mixpanel/scripts/mp_query.py"

CODE = (".py", ".sh", ".js", ".mjs", ".ts", ".yml", ".yaml")
TEST_FILE = re.compile(r"(^|/)test_|_test\.|\.(spec|test|node-test)\.")


def uses_jql(text):
    """True when the source calls JQL: the shared runner, the endpoint, or mp_query.py's JQL flags."""
    if re.search(r"\brun_jql\s*\(|api/2\.0/jql", text):
        return True
    return "mp_query" in text and bool(re.search(r"""["'\s]--(script|file)\b""", text))


def jql_dependents():
    tracked = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, text=True, check=True)
    found = set()
    for path in tracked.stdout.split("\0"):
        if not path.endswith(CODE) or path == RUNNER or TEST_FILE.search(path):
            continue
        full = os.path.join(ROOT, path)
        if not os.path.isfile(full):
            continue
        with open(full, encoding="utf-8", errors="replace") as f:
            if uses_jql(f.read()):
                found.add(path)
    return found


class JqlDependentsTest(unittest.TestCase):
    def test_every_way_of_calling_jql_is_recognised(self):
        for source in ("rows = mp_query.run_jql(script, secret)",
                       'URL = "https://mixpanel.com/api/2.0/jql"',
                       'subprocess.run([sys.executable, mp_query, "--file", tmp])',
                       "python3 mp_query.py --script 'function main(){}'"):
            self.assertTrue(uses_jql(source), source)

    def test_using_only_the_shared_credentials_or_raw_export_is_not_jql(self):
        for source in ("header, extra = mp_query.request_auth()",
                       "python3 mp_query.py count --event macro_viewed",
                       'parser.add_argument("--file")'):
            self.assertFalse(uses_jql(source), source)

    def test_no_new_script_depends_on_jql(self):
        new = sorted(jql_dependents() - STILL_ON_JQL)
        self.assertEqual(new, [], "Mixpanel refuses JQL for our service accounts; read through "
                                  "`mp_query.py count` or `raw` instead.")

    def test_a_ported_script_is_taken_off_the_list(self):
        stale = sorted(STILL_ON_JQL - jql_dependents())
        self.assertEqual(stale, [], "These no longer call JQL; remove them from STILL_ON_JQL.")


if __name__ == "__main__":
    unittest.main()
