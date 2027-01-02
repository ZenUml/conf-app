import io
import json
import os
import shutil
import tempfile
import threading
import unittest
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from PIL import Image

import cloud_publish
import layout

SECRET = "upload-secret-for-tests-0123456789"
NOW = datetime(2026, 12, 28, 17, 30).timestamp()


def board_png(battery=None) -> bytes:
    return layout.render_page({}, battery, datetime.fromtimestamp(NOW), set())


def pixels(data: bytes):
    return Image.open(io.BytesIO(data)).tobytes()


class PublishTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        self.png = self.tmp / "board.png"
        self.png.write_bytes(board_png())
        os.utime(self.png, (NOW - 60, NOW - 60))
        self.log = self.tmp / "publish.jsonl"
        self.battery, self.battery_status, self.status, self.requests = {}, 200, 204, []
        test = self

        class Handler(BaseHTTPRequestHandler):
            def answer(self, status, body=b""):
                self.send_response(status)
                if status == 302:
                    self.send_header("Location", "/elsewhere")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def handle_any(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                test.requests.append((self.command, self.path, dict(self.headers), body))
                if self.headers.get("Authorization") != f"Bearer {SECRET}":
                    return self.answer(401)
                if self.path == "/battery":
                    return self.answer(test.battery_status, json.dumps(test.battery).encode())
                self.answer(test.status)

            do_GET = do_PUT = do_POST = handle_any

            def log_message(self, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.config = self.tmp / "publish.env"
        self.write_config(f"http://127.0.0.1:{server.server_address[1]}", SECRET)

    def write_config(self, url, secret):
        self.config.write_text(f"BOARD_PUBLISH_URL={url}\nBOARD_UPLOAD_SECRET={secret}\n")

    def run_publish(self, *extra):
        return cloud_publish.main(["--config", str(self.config), "--png", str(self.png), "--log", str(self.log), *extra],
                                  now=NOW)

    def upload(self):
        _, _, headers, body = next(r for r in self.requests if r[0] == "PUT")
        headers = {k.lower(): v for k, v in headers.items()}
        cut = int(headers["x-fresh-length"])
        return headers, body[:cut], body[cut:]

    def test_uploads_the_picture_its_render_time_and_a_stale_copy(self):
        self.assertEqual(self.run_publish(), 0)
        headers, fresh, stale = self.upload()
        self.assertEqual(int(headers["x-rendered-at"]), int(NOW - 60))
        self.assertEqual(fresh, self.png.read_bytes())
        with Image.open(io.BytesIO(stale)) as image:
            self.assertEqual(image.size, (layout.WIDTH, layout.HEIGHT))
            self.assertEqual(image.getpixel((5, 5)), 0)  # the banner
            self.assertEqual(image.crop((0, 200, layout.WIDTH, layout.HEIGHT)).tobytes(),
                             Image.open(self.png).crop((0, 200, layout.WIDTH, layout.HEIGHT)).tobytes())

    def test_a_recent_battery_reading_is_drawn_exactly_as_the_mac_board_draws_it(self):
        self.battery = {"battery": 37, "at": NOW - 3700}
        self.assertEqual(self.run_publish(), 0)
        self.assertEqual(pixels(self.upload()[1]), pixels(board_png(37)))

    def test_both_disk_rows_survive_the_battery_overlay_and_the_banner(self):
        rows = {"cloud_disk": {"gb": 8, "level": "critical", "stale": "11:00"},
                "mac_disk": {"gb": 24, "level": "low", "stale": None}}
        draw = lambda battery: layout.render_page({}, battery, datetime.fromtimestamp(NOW), set(), **rows)
        self.png.write_bytes(draw(None))
        os.utime(self.png, (NOW - 60, NOW - 60))
        self.battery = {"battery": 37, "at": NOW}
        self.assertEqual(self.run_publish(), 0)
        _, fresh, stale = self.upload()
        self.assertEqual(pixels(fresh), pixels(draw(37)))
        column = (1170, cloud_publish.BANNER_HEIGHT, 1404, 208)
        crops = [Image.open(io.BytesIO(data)).crop(column).tobytes() for data in (draw(37), fresh, stale)]
        self.assertEqual(crops, [crops[0]] * 3)
        bare = Image.open(io.BytesIO(board_png(37))).crop(column).tobytes()
        self.assertNotEqual(crops[0], bare)

    def test_an_old_or_malformed_battery_reading_is_not_drawn(self):
        for reading in ({"battery": 37, "at": NOW - 3 * 3600}, {"battery": "x", "at": NOW}, {"battery": 400, "at": NOW}):
            self.battery, self.requests = reading, []
            self.assertEqual(self.run_publish(), 0)
            self.assertEqual(self.upload()[1], self.png.read_bytes(), reading)

    def logged(self):
        """The last log line of a publish that asked for the battery exactly once."""
        self.assertEqual([r[1] for r in self.requests].count("/battery"), 1)
        return json.loads(self.log.read_text().splitlines()[-1])

    def test_the_log_holds_when_the_tablet_last_fetched(self):
        self.battery = {"battery": 37, "at": int(NOW) - 300}
        self.assertEqual(self.run_publish(), 0)
        record = self.logged()
        self.assertEqual((record["tablet_at"], record["battery"], record["outcome"]), (int(NOW) - 300, 37, "ok"))

    def test_a_fetch_over_two_hours_old_is_logged_though_the_battery_is_not(self):
        self.battery = {"battery": 37, "at": int(NOW) - 3 * 86400}
        self.assertEqual(self.run_publish(), 0)
        record = self.logged()
        self.assertEqual((record["tablet_at"], record["battery"]), (int(NOW) - 3 * 86400, None))

    def test_a_missing_or_malformed_fetch_time_is_logged_as_null(self):
        for reading in ({}, {"battery": 37}, [], {"battery": 37, "at": "x"}, {"battery": 37, "at": True},
                        {"battery": 37, "at": -1}, {"battery": 37, "at": NOW * 1000},
                        {"battery": 37, "at": float("nan")}, {"battery": 37, "at": 10 ** 400}):
            self.battery, self.requests = reading, []
            self.assertEqual(self.run_publish(), 0, reading)
            record = self.logged()
            self.assertIn("tablet_at", record)
            self.assertIsNone(record["tablet_at"], reading)

    def test_a_missing_or_malformed_battery_keeps_the_fetch_time_and_logs_no_level(self):
        at = int(NOW) - 300
        for reading in ({"at": at}, {"at": at, "battery": None}, {"at": at, "battery": "x"},
                        {"at": at, "battery": 37.5}, {"at": at, "battery": True}, {"at": at, "battery": -1},
                        {"at": at, "battery": 101}):
            self.battery, self.requests = reading, []
            self.assertEqual(self.run_publish(), 0)
            record = self.logged()
            self.assertEqual((record["tablet_at"], record["battery"], record["outcome"]), (at, None, "ok"), reading)
            upload = next(r[3] for r in self.requests if r[0] == "PUT")
            self.assertTrue(upload.startswith(self.png.read_bytes()), reading)  # no icon drawn

    def test_a_failed_battery_request_logs_null_and_still_publishes(self):
        self.battery_status = 500
        self.assertEqual(self.run_publish(), 0)
        record = self.logged()
        self.assertIn("tablet_at", record)
        self.assertEqual((record["tablet_at"], record["battery"], record["outcome"]), (None, None, "ok"))
        self.assertEqual(self.upload()[1], self.png.read_bytes())

    def test_a_refused_upload_still_logs_the_fetch_time(self):
        self.battery, self.status = {"battery": 37, "at": int(NOW) - 300}, 500
        self.assertEqual(self.run_publish(), 1)
        self.assertEqual(self.logged()["tablet_at"], int(NOW) - 300)

    def test_a_refused_upload_fails_once_and_the_log_holds_no_secret_or_url(self):
        self.status = 500
        self.assertEqual(self.run_publish(), 1)
        self.assertEqual([r[0] for r in self.requests], ["GET", "PUT"])
        text = self.log.read_text()
        self.assertIn("500", text)
        self.assertNotIn(SECRET, text)
        self.assertNotIn("127.0.0.1", text)

    def test_redirects_are_not_followed(self):
        self.status = 302
        self.assertEqual(self.run_publish(), 1)
        self.assertNotIn("/elsewhere", [r[1] for r in self.requests])

    def test_plain_http_to_another_host_sends_nothing(self):
        self.write_config("http://board.example", SECRET)
        self.assertEqual(self.run_publish(), 1)
        self.assertEqual(self.requests, [])

    def test_a_missing_picture_or_config_fails_without_sending(self):
        self.png.unlink()
        self.assertEqual(self.run_publish(), 1)
        self.config.unlink()
        self.assertEqual(self.run_publish(), 1)
        self.assertEqual(self.requests, [])

    def test_force_full_only_asks_for_a_full_redraw(self):
        self.assertEqual(self.run_publish("--force-full"), 0)
        self.assertEqual([(r[0], r[1]) for r in self.requests], [("POST", "/force-full")])


if __name__ == "__main__":
    unittest.main()
