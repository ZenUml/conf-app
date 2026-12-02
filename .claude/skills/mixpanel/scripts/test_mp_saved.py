import io
import json
import os
import sys
import unittest
import urllib.error
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import mp_saved  # noqa: E402

SA_ENV = {"MIXPANEL_SA_USER": "board.abc123.mp-service-account", "MIXPANEL_SA_SECRET": "sa-secret"}


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class ReportDefinitionTest(unittest.TestCase):
    def test_params_stored_as_json_string_are_parsed(self):
        result = {"name": "Seen to closed", "type": "funnels",
                  "params": json.dumps({"sections": {"show": [{"behavior": {"conversionWindowDuration": 7}}]}})}
        definition = mp_saved.report_definition(result)
        self.assertEqual(definition["name"], "Seen to closed")
        self.assertEqual(definition["type"], "funnels")
        self.assertEqual(definition["params"]["sections"]["show"][0]["behavior"]["conversionWindowDuration"], 7)

    def test_params_already_an_object_are_kept(self):
        definition = mp_saved.report_definition({"name": "n", "type": "insights", "params": {"a": 1}})
        self.assertEqual(definition["params"], {"a": 1})


class CustomEventRowsTest(unittest.TestCase):
    RESULTS = [
        {"id": 1, "name": "Combined PV", "alternatives": [{"event": "Pageview"}, {"event": "Event_Pageview"}]},
        {"id": 2, "name": "insert_hint_any_action",
         "alternatives": [{"event": "insert_hint_tab_changed"}, {"event": "insert_hint_dismissed"}]},
    ]

    def test_lists_id_name_and_member_events(self):
        self.assertEqual(mp_saved.custom_event_rows(self.RESULTS), [
            (1, "Combined PV", ["Pageview", "Event_Pageview"]),
            (2, "insert_hint_any_action", ["insert_hint_tab_changed", "insert_hint_dismissed"]),
        ])

    def test_pattern_filters_by_name_ignoring_case(self):
        rows = mp_saved.custom_event_rows(self.RESULTS, "INSERT_HINT")
        self.assertEqual([row[0] for row in rows], [2])

    def test_accepts_the_wrapped_shape(self):
        rows = mp_saved.custom_event_rows({"custom_events": self.RESULTS[:1]})
        self.assertEqual(rows, [(1, "Combined PV", ["Pageview", "Event_Pageview"])])


class ApiGetTest(unittest.TestCase):
    def test_sends_service_account_auth_and_unwraps_results(self):
        seen = {}

        def fake_urlopen(req, timeout=None):
            seen["url"] = req.full_url
            seen["auth"] = req.get_header("Authorization")
            return FakeResponse(json.dumps({"status": "ok", "results": {"name": "n"}}).encode())

        with mock.patch.dict(os.environ, SA_ENV, clear=False), \
                mock.patch("urllib.request.urlopen", fake_urlopen):
            result = mp_saved.api_get("/bookmarks/42")

        self.assertEqual(result, {"name": "n"})
        self.assertEqual(seen["url"], "https://mixpanel.com/api/app/projects/3373228/bookmarks/42")
        self.assertTrue(seen["auth"].startswith("Basic "))

    def test_http_error_exits_with_the_status_and_no_secret(self):
        def fake_urlopen(req, timeout=None):
            raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", None, None)

        with mock.patch.dict(os.environ, SA_ENV, clear=False), \
                mock.patch("urllib.request.urlopen", fake_urlopen):
            with self.assertRaises(SystemExit) as ctx:
                mp_saved.api_get("/custom_events")

        self.assertIn("403", str(ctx.exception))
        self.assertNotIn("sa-secret", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
