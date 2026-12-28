"""No script may use JQL: Mixpanel refuses it for our service accounts.

The refusal (403 jql_identity_not_allowed) was found one consumer at a time, as each
script failed. All of them now read through Raw Export or the Query API.
"""

import os
import re
import subprocess
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../.."))

CODE = (".py", ".sh", ".js", ".mjs", ".ts", ".yml", ".yaml")
TEST_FILE = re.compile(r"(^|/)test_|_test\.|\.(spec|test|node-test)\.")


def uses_jql(text):
    """True when the source calls JQL: a run_jql runner, the endpoint, or the old mp_query.py JQL flags."""
    if re.search(r"\brun_jql\s*\(|api/2\.0/jql", text):
        return True
    return "mp_query" in text and bool(re.search(r"""["'\s]--(script|file)\b""", text))


def jql_dependents():
    tracked = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, text=True, check=True)
    found = set()
    for path in tracked.stdout.split("\0"):
        if not path.endswith(CODE) or TEST_FILE.search(path):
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

    def test_no_script_depends_on_jql(self):
        self.assertEqual(sorted(jql_dependents()), [], "Mixpanel refuses JQL for our service accounts; "
                                                       "read through `mp_query.py count` or `raw` instead.")


if __name__ == "__main__":
    unittest.main()
