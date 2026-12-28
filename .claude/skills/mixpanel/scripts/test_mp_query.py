import base64
import io
import json
import os
import re
import sys
import tempfile
import unittest
import urllib.error
import urllib.parse
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import mp_query  # noqa: E402

SA_ENV = {"MIXPANEL_SA_USER": "board.abc123.mp-service-account", "MIXPANEL_SA_SECRET": "sa-secret"}


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def decoded(header):
    return base64.b64decode(header.split(" ", 1)[1]).decode()


class MpQueryAuthTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.env_file = os.path.join(self.dir.name, ".env.mixpanel")
        patcher = mock.patch.object(mp_query, "env_file_paths", lambda: [self.env_file])
        patcher.start()
        self.addCleanup(patcher.stop)
        self.requests = []

    def write_env_file(self, *lines):
        with open(self.env_file, "w") as f:
            f.write("\n".join(lines) + "\n")

    def run_jql(self, environ, urlopen=None):
        def ok(req, timeout=None):
            self.requests.append(req)
            return FakeResponse(json.dumps([{"key": [], "value": 1}]).encode())

        with mock.patch.dict(os.environ, environ, clear=True), \
                mock.patch.object(mp_query.urllib.request, "urlopen", urlopen or ok):
            return mp_query.run_jql("function main(){}", pace=0)

    def sent(self):
        req = self.requests[-1]
        return decoded(req.get_header("Authorization")), urllib.parse.parse_qs(req.data.decode())

    def test_service_account_from_the_environment_is_sent_with_the_project_id(self):
        self.run_jql(SA_ENV)
        token, body = self.sent()
        self.assertEqual(token, "board.abc123.mp-service-account:sa-secret")
        self.assertEqual(body["project_id"], ["3373228"])
        self.assertEqual(body["script"], ["function main(){}"])

    def test_service_account_from_the_env_file(self):
        self.write_env_file("Token=t", "API_Secret=legacy-secret",
                            "MIXPANEL_SA_USER=file-user", 'MIXPANEL_SA_SECRET="file-secret"')
        self.run_jql({})
        token, body = self.sent()
        self.assertEqual(token, "file-user:file-secret")
        self.assertEqual(body["project_id"], ["3373228"])

    def test_half_a_service_account_names_the_missing_half(self):
        with self.assertRaises(RuntimeError) as ctx:
            self.run_jql({"MIXPANEL_SA_SECRET": "x"})
        self.assertIn("MIXPANEL_SA_USER is not set", str(ctx.exception))
        self.assertEqual(self.requests, [])

    def test_a_project_secret_alone_is_never_sent(self):
        self.write_env_file("Token=t", "API_Secret=legacy-secret")
        with self.assertRaises(FileNotFoundError) as ctx:
            self.run_jql({"MIXPANEL_API_SECRET": "legacy-secret"})
        self.assertIn("MIXPANEL_SA_USER", str(ctx.exception))
        self.assertNotIn("legacy-secret", str(ctx.exception))
        self.assertEqual(self.requests, [])

    def test_a_401_shows_the_reason_mixpanel_gave(self):
        body = json.dumps({"error_code": "query_api.request.invalid_credentials"}).encode()

        def refuse(req, timeout=None):
            raise urllib.error.HTTPError(req.full_url, 401, "Unauthorized", {}, io.BytesIO(body))

        with self.assertRaises(RuntimeError) as ctx:
            self.run_jql(SA_ENV, urlopen=refuse)
        self.assertIn("invalid_credentials", str(ctx.exception))
        self.assertNotIn("sa-secret", str(ctx.exception))

    def refused(self, code, body):
        def refuse(req, timeout=None):
            raise urllib.error.HTTPError(req.full_url, code, "Forbidden", {}, io.BytesIO(body))

        with self.assertRaises(RuntimeError) as ctx:
            self.run_jql(SA_ENV, urlopen=refuse)
        return str(ctx.exception)

    def test_a_refused_jql_call_says_why_and_what_to_use_instead(self):
        body = json.dumps({"error": "JQL is not enabled for this user or credential",
                           "error_code": "query_api.request.jql_identity_not_allowed"}, indent=2).encode()
        message = self.refused(403, body)
        self.assertIn("HTTP 403", message)
        self.assertIn("jql_identity_not_allowed", message)
        self.assertIn("mp_query.py count", message)
        self.assertIn("mp_query.py raw", message)
        # timeline.py reports only the first 200 characters of the last line of stderr.
        self.assertIn("mp_query.py raw", f"RuntimeError: {message}"[:200])
        self.assertNotIn("\n", message)
        self.assertNotIn("sa-secret", message)

    def test_another_403_keeps_its_reason_without_blaming_jql(self):
        message = self.refused(403, b'{"error": "project access denied"}')
        self.assertIn("project access denied", message)
        self.assertNotIn("mp_query.py raw", message)

class NoProjectSecretTest(unittest.TestCase):
    """Mixpanel retires the Project Secret on 2027-03-03 and already refuses it on the query API."""

    def test_no_skill_or_runbook_uses_the_project_secret(self):
        root = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../../.."))
        banned = re.compile(r"load_api_secret|API_Secret|MIXPANEL_API_SECRET")
        hits = []
        for top in (".claude/skills", "docs/ops", "docs/reference", "docs/analytics", "operations"):
            for folder, _, names in os.walk(os.path.join(root, top)):
                for name in names:
                    if not name.endswith((".py", ".md", ".sh")) or name.startswith("test_"):
                        continue
                    path = os.path.join(folder, name)
                    with open(path, errors="replace") as f:
                        hits += [f"{os.path.relpath(path, root)}:{n}" for n, line in enumerate(f, 1)
                                 if banned.search(line)]
        self.assertEqual(hits, [])

if __name__ == "__main__":
    unittest.main()
