import base64
import io
import os
import re
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import mp_query  # noqa: E402

SA_ENV = {"MIXPANEL_SA_USER": "board.abc123.mp-service-account", "MIXPANEL_SA_SECRET": "sa-secret"}


def decoded(header):
    return base64.b64decode(header.split(" ", 1)[1]).decode()


class RequestAuthTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.env_file = os.path.join(self.dir.name, ".env.mixpanel")
        patcher = mock.patch.object(mp_query, "env_file_paths", lambda: [self.env_file])
        patcher.start()
        self.addCleanup(patcher.stop)

    def write_env_file(self, *lines):
        with open(self.env_file, "w") as f:
            f.write("\n".join(lines) + "\n")

    def auth(self, environ):
        with mock.patch.dict(os.environ, environ, clear=True):
            header, params = mp_query.request_auth()
        self.assertEqual(params, {"project_id": "3373228"})
        return decoded(header)

    def test_service_account_from_the_environment(self):
        self.assertEqual(self.auth(SA_ENV), "board.abc123.mp-service-account:sa-secret")

    def test_service_account_from_the_env_file(self):
        self.write_env_file("Token=t", "API_Secret=legacy-secret",
                            "MIXPANEL_SA_USER=file-user", 'MIXPANEL_SA_SECRET="file-secret"')
        self.assertEqual(self.auth({}), "file-user:file-secret")

    def test_half_a_service_account_names_the_missing_half(self):
        with self.assertRaises(RuntimeError) as ctx:
            self.auth({"MIXPANEL_SA_SECRET": "x"})
        self.assertIn("MIXPANEL_SA_USER is not set", str(ctx.exception))

    def test_a_project_secret_alone_is_never_used(self):
        self.write_env_file("Token=t", "API_Secret=legacy-secret")
        with self.assertRaises(FileNotFoundError) as ctx:
            self.auth({"MIXPANEL_API_SECRET": "legacy-secret"})
        self.assertIn("MIXPANEL_SA_USER", str(ctx.exception))
        self.assertNotIn("legacy-secret", str(ctx.exception))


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
