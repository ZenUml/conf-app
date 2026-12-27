import base64
import io
import json
import os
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

    def run_jql(self, environ, api_secret=None, urlopen=None):
        def ok(req, timeout=None):
            self.requests.append(req)
            return FakeResponse(json.dumps([{"key": [], "value": 1}]).encode())

        with mock.patch.dict(os.environ, environ, clear=True), \
                mock.patch.object(mp_query.urllib.request, "urlopen", urlopen or ok):
            return mp_query.run_jql("function main(){}", api_secret, pace=0)

    def sent(self):
        req = self.requests[-1]
        return decoded(req.get_header("Authorization")), urllib.parse.parse_qs(req.data.decode())

    def test_service_account_from_the_environment_is_sent_with_the_project_id(self):
        self.run_jql(SA_ENV, api_secret="legacy-secret")
        token, body = self.sent()
        self.assertEqual(token, "board.abc123.mp-service-account:sa-secret")
        self.assertEqual(body["project_id"], ["3373228"])
        self.assertEqual(body["script"], ["function main(){}"])

    def test_service_account_from_the_env_file(self):
        self.write_env_file("Token=t", "API_Secret=legacy-secret",
                            "MIXPANEL_SA_USER=file-user", 'MIXPANEL_SA_SECRET="file-secret"')
        self.run_jql({}, api_secret="legacy-secret")
        token, body = self.sent()
        self.assertEqual(token, "file-user:file-secret")
        self.assertEqual(body["project_id"], ["3373228"])

    def test_half_a_service_account_names_the_missing_half(self):
        with self.assertRaises(RuntimeError) as ctx:
            self.run_jql({"MIXPANEL_SA_SECRET": "x"}, api_secret="legacy-secret")
        self.assertIn("MIXPANEL_SA_USER is not set", str(ctx.exception))
        self.assertEqual(self.requests, [])

    def test_api_secret_is_the_fallback_and_sends_no_project_id(self):
        self.run_jql({}, api_secret="legacy-secret")
        token, body = self.sent()
        self.assertEqual(token, "legacy-secret:")
        self.assertNotIn("project_id", body)

    def test_a_blocked_api_secret_says_to_configure_a_service_account(self):
        blocked = json.dumps({"error": "API secret authentication is disabled.",
                              "error_code": "query_api.request.api_secret_auth_blocked"}).encode()

        def refuse(req, timeout=None):
            raise urllib.error.HTTPError(req.full_url, 401, "Unauthorized", {}, io.BytesIO(blocked))

        with self.assertRaises(RuntimeError) as ctx:
            self.run_jql({}, api_secret="legacy-secret", urlopen=refuse)
        message = str(ctx.exception)
        self.assertIn("api_secret_auth_blocked", message)
        self.assertIn("MIXPANEL_SA_USER", message)
        self.assertNotIn("legacy-secret", message)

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

    def test_load_api_secret_is_empty_when_only_a_service_account_exists(self):
        with mock.patch.dict(os.environ, SA_ENV, clear=True):
            self.assertEqual(mp_query.load_api_secret(), "")

    def test_load_api_secret_still_reads_the_env_file(self):
        self.write_env_file("Token=t", "API_Secret=legacy-secret")
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(mp_query.load_api_secret(), "legacy-secret")

    def test_no_credentials_at_all_names_the_service_account_variables(self):
        with mock.patch.dict(os.environ, {}, clear=True), self.assertRaises(FileNotFoundError) as ctx:
            mp_query.load_api_secret()
        self.assertIn("MIXPANEL_SA_USER", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
