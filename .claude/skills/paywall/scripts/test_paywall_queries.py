"""Run directly: python3 .claude/skills/paywall/scripts/test_paywall_queries.py
(`python3 -m unittest <path>` fails under .claude/ with "Empty module name".)"""
import base64, os, sys, unittest, urllib.parse
from unittest import mock
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import paywall_queries as pq


class SegmentationLimitTest(unittest.TestCase):
    def _capture_url(self, **kwargs):
        seen = {}
        def fake_open(req, timeout=60):
            seen["url"] = req.full_url
            return b'{"data":{"values":{}}}'
        original = pq._open_with_retry
        auth = mock.patch.object(pq.mp_query, "request_auth", lambda: ("Basic x", {}))
        auth.start()
        self.addCleanup(auth.stop)
        pq._open_with_retry = fake_open
        try:
            pq.call_segmentation("macro_viewed", "2026-08-07", "2026-09-06", **kwargs)
        finally:
            pq._open_with_retry = original
        return urllib.parse.parse_qs(urllib.parse.urlparse(seen["url"]).query)

    def test_breakdown_query_carries_a_limit_above_mixpanels_default_60(self):
        # 2026-09-06: without `limit`, Mixpanel returns only its default top-60
        # buckets and every other domain silently reads as zero (SKILL.md Guard #3).
        q = self._capture_url(on='properties["client_domain"]')
        self.assertIn("limit", q, "breakdown query sent no limit -> truncated to top 60")
        self.assertGreaterEqual(int(q["limit"][0]), 1000)

    def test_where_scoped_breakdown_also_carries_the_limit(self):
        q = self._capture_url(on='properties["confluence_space"]',
                              where='properties["client_domain"] == "example-tenant"')
        self.assertIn("limit", q)


SA_ENV = {"MIXPANEL_SA_USER": "sa-user", "MIXPANEL_SA_SECRET": "sa-secret"}


class ServiceAccountAuthTest(unittest.TestCase):
    """Mixpanel refuses the project API secret since 2026-12-02 (api_secret_auth_blocked)."""

    def _capture(self, call, environ):
        seen = []
        def fake_open(req, timeout=60, delays=None):
            seen.append(req)
            return b'{"data":{"values":{}}}' if req.data is None else b"[]"
        with mock.patch.dict(os.environ, environ, clear=True), \
                mock.patch.object(pq.mp_query, "env_file_paths", lambda: []), \
                mock.patch.object(pq, "_open_with_retry", fake_open):
            call()
        req = seen[-1]
        token = base64.b64decode(req.get_header("Authorization").split(" ", 1)[1]).decode()
        sent = req.data.decode() if req.data else urllib.parse.urlparse(req.full_url).query
        return token, urllib.parse.parse_qs(sent)

    def test_segmentation_uses_the_service_account_and_project_id(self):
        token, q = self._capture(
            lambda: pq.call_segmentation("macro_viewed", "2026-08-07", "2026-09-06"), SA_ENV)
        self.assertEqual(token, "sa-user:sa-secret")
        self.assertEqual(q["project_id"], ["3373228"])

    def test_every_jql_call_uses_the_service_account_and_project_id(self):
        calls = [
            lambda: pq.call_jql_unique("macro_viewed", "2026-08-07", "2026-09-06", "properties.client_domain"),
            lambda: pq.call_jql_unique_by_domain("macro_viewed", "2026-08-07", "2026-09-06"),
            lambda: pq.call_jql_per_space_all("macro_viewed", "2026-08-07", "2026-09-06", ["example-tenant"]),
        ]
        for call in calls:
            token, body = self._capture(call, SA_ENV)
            self.assertEqual(token, "sa-user:sa-secret")
            self.assertEqual(body["project_id"], ["3373228"])
            self.assertIn("script", body)

    def test_a_project_secret_alone_is_refused_before_any_request(self):
        with self.assertRaises(SystemExit):
            self._capture(lambda: pq.call_segmentation("macro_viewed", "2026-08-07", "2026-09-06"),
                          {"MIXPANEL_API_SECRET": "legacy"})

class MissingCredentialTest(unittest.TestCase):
    def test_no_service_account_exits_with_one_error_line_and_sends_nothing(self):
        sent = []
        for argv in (["daily"], ["per-space", "example-tenant", "--measurement", "unique"]):
            with mock.patch.dict(os.environ, {}, clear=True), \
                    mock.patch.object(pq.mp_query, "env_file_paths", lambda: []), \
                    mock.patch.object(pq, "_open_with_retry", lambda *a, **k: sent.append(a)), \
                    self.assertRaises(SystemExit) as ctx:
                pq.main(argv)
            message = str(ctx.exception)
            self.assertTrue(message.startswith("error: "), message)
            self.assertIn("MIXPANEL_SA_USER", message)
            self.assertNotIn("\n", message)
        self.assertEqual(sent, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
