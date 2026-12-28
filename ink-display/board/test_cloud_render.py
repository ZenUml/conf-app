"""A Mixpanel refusal: what the run log keeps (never the error text) and how long the board stays away."""
import io
import json
import tempfile
import unittest
import urllib.error
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

import cloud_render
from sources import diagramly, figmamcp, mixpanel, mpapi


class RunResultTest(unittest.TestCase):
    def result(self, error):
        results: dict = {}

        def fetch():
            raise error

        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(cloud_render, "FETCH_STATE", Path(tmp) / "fetch-state.json"):
            with self.assertRaises(type(error)):
                cloud_render.guarded("diagramly", fetch, {}, 0.0, results)()
        return results["diagramly"]

    def test_a_mixpanel_refusal_records_its_status_and_no_error_text(self):
        error = mpapi.MixpanelUnavailable("Mixpanel HTTP 429: response text", status=429)
        self.assertEqual(self.result(error), "failed:MixpanelUnavailable:429")

    def test_the_run_line_carries_the_refusal_detail(self):
        detail = {"status": 429, "api": "export", "retry_after": 42}
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(cloud_render, "OUT", Path(tmp)), \
                mock.patch.dict(cloud_render.REFUSALS, clear=True):
            self.result(mpapi.MixpanelUnavailable("response text", status=429, detail=detail))
            cloud_render.log_run({"outcome": "ok"})
            cloud_render.REFUSALS.clear()
            cloud_render.log_run({"outcome": "ok"})
            first, second = (Path(tmp) / "runs.jsonl").read_text().splitlines()
        self.assertEqual(json.loads(first), {"outcome": "ok", "mixpanel_refusal": {"diagramly": detail}})
        self.assertEqual(json.loads(second), {"outcome": "ok"})

    def test_the_shared_pause_is_never_shorter_than_an_hour(self):
        cases = [
            # refusals of this run -> seconds all three sections stay paused
            ({"figmamcp": {"retry_after": 1}}, 3600),
            ({"diagramly": {"retry_after": None}}, 3600),
            ({"diagramly": {"retry_after": 7200}}, 7200),  # a longer wait is obeyed
            ({}, 3600),  # a timeout or another error
        ]
        for refusals, seconds in cases:
            with self.subTest(refusals=refusals), mock.patch.dict(cloud_render.REFUSALS, refusals, clear=True):
                self.assertEqual(cloud_render.mixpanel_pause(), seconds)

    def test_other_errors_record_their_type_only(self):
        self.assertEqual(self.result(RuntimeError("response text")), "failed:RuntimeError")


class RepeatedRefusalTest(unittest.TestCase):
    """Cron runs every 5 minutes against a Mixpanel that answers every request with 429. Fake responses only."""

    def calls(self, retry_after: str, hours: int) -> list[float]:
        """Seconds after the first run at which a request left the board."""
        start = datetime(2026, 12, 28, 10, 0)
        clock = [start.timestamp()]
        sent: list[float] = []

        def urlopen(request, timeout=None):
            sent.append(clock[0] - start.timestamp())
            raise urllib.error.HTTPError(mpapi.EXPORT_URL, 429, "fixture", {"Retry-After": retry_after},
                                         io.BytesIO(b"{}"))

        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            fetchers = {"figmamcp": figmamcp.fetch, "diagramly": diagramly.fetch,
                        "mixpanel": lambda: mixpanel.fetch(out_path=out / "burn.json")}
            patches = [
                mock.patch.object(cloud_render, "OUT", out),
                mock.patch.object(cloud_render, "MIXPANEL_STATE", out / "mixpanel-state.json"),
                mock.patch.object(cloud_render, "FETCH_STATE", out / "fetch-state.json"),
                mock.patch.object(cloud_render, "fetchers", lambda cost_explorer: fetchers),
                mock.patch.object(cloud_render, "use_mixpanel_account"),
                mock.patch.object(cloud_render.atlassian_cloud, "configure"),
                mock.patch.object(cloud_render.layout, "render_page", return_value=b""),
                mock.patch.object(cloud_render.time, "time", lambda: clock[0]),
                mock.patch.object(mpapi, "_auth", lambda: ("Basic fixture", {})),
                mock.patch.object(mpapi, "_spend", mpapi._spend),  # render wraps it; restored afterwards
                mock.patch.object(mpapi, "_calls", []),
                mock.patch.dict(mpapi._names_cache, clear=True),
                mock.patch.dict(cloud_render.REFUSALS, clear=True),
                mock.patch("urllib.request.urlopen", side_effect=urlopen),
                mock.patch("builtins.print"),
            ]
            for patch in patches:
                patch.start()
            try:
                for run in range(hours * 12):
                    clock[0] = start.timestamp() + run * 300
                    cloud_render.REFUSALS.clear()  # each cron run is a new process
                    cloud_render.render(False, start + timedelta(seconds=run * 300), {})
            finally:
                for patch in reversed(patches):
                    patch.stop()
        return sent

    def test_a_tiny_retry_after_does_not_bring_dense_retries(self):
        for retry_after in ("0", "1"):
            with self.subTest(retry_after=retry_after):
                self.assertEqual(self.calls(retry_after, hours=6), [0, 3600, 7200, 10800, 14400, 18000])

    def test_a_long_retry_after_is_obeyed(self):
        self.assertEqual(self.calls("7200", hours=6), [0, 7200, 14400])


if __name__ == "__main__":
    unittest.main()
