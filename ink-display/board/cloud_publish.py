#!/usr/bin/env python3
"""Send .cloud-out/board.png to the board Worker (ink-display/cloud). One attempt per run; the next run tries again.

    ~/.local/share/ink-board-cloud/venv/bin/python ink-display/board/cloud_publish.py [--force-full]

Config (KEY=value, outside the repository, mode 600): ~/.local/share/ink-board-cloud/publish.env
    BOARD_PUBLISH_URL=https://<the Worker's host>
    BOARD_UPLOAD_SECRET=<the Worker's UPLOAD_SECRET>

Each upload holds the picture, its render time (the file's mtime) and a copy with a "not updating" banner. The Worker
serves the copy once the render time is over 20 minutes old, so a stopped renderer, publisher or host shows on the
tablet. The tablet's battery level comes back from the Worker and is drawn here, as the Mac server draws it.
"""
from __future__ import annotations

import argparse
import http.client
import io
import json
import os
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from PIL import Image, ImageDraw

import layout
import runlog

CONFIG = Path.home() / ".local/share/ink-board-cloud/publish.env"
OUT = Path(__file__).resolve().parents[1] / ".cloud-out"
MELBOURNE = ZoneInfo("Australia/Melbourne")
BATTERY_SECONDS = 2 * 3600  # the tablet reports every 5 minutes, hourly at night
BANNER_HEIGHT = 96


class PublishError(RuntimeError):
    """The message is safe to log: no URL, secret or response body."""


def read_config(path: Path) -> dict:
    values = {}
    for line in path.read_text().splitlines():
        key, _, value = line.strip().removeprefix("export ").partition("=")
        values[key] = value.strip().strip("'\"")
    return values


def send(config: dict, method: str, path: str, body: bytes | None = None, headers: dict | None = None) -> bytes:
    """One request. Redirects are not followed, so the secret goes to the configured host only."""
    url = urlsplit(config["BOARD_PUBLISH_URL"])
    if url.scheme == "https":
        connection = http.client.HTTPSConnection(url.netloc, timeout=30)
    elif url.scheme == "http" and url.hostname in ("127.0.0.1", "localhost"):  # local tests
        connection = http.client.HTTPConnection(url.netloc, timeout=30)
    else:
        raise PublishError("BOARD_PUBLISH_URL must be https")
    try:
        connection.request(method, path, body, {"Authorization": f"Bearer {config['BOARD_UPLOAD_SECRET']}",
                                                "User-Agent": "ink-board-publish", **(headers or {})})
        response = connection.getresponse()
        answer = response.read()
    finally:
        connection.close()
    if response.status not in (200, 204):
        raise PublishError(f"{method} {path} answered {response.status}")
    return answer


def encode(image: Image.Image) -> bytes:
    out = io.BytesIO()
    image.save(out, format="PNG", optimize=True)
    return out.getvalue()


def with_battery(png: bytes, level: int, when: datetime) -> bytes:
    canvas = layout.Canvas()
    canvas.image = Image.open(io.BytesIO(png)).convert("L")
    canvas.d = ImageDraw.Draw(canvas.image)
    layout.draw_header(canvas, None, level, when)  # no cells: only the battery and the two header rules
    return encode(canvas.image)


def stale_copy(png: bytes, rendered: float) -> bytes:
    canvas = layout.Canvas()
    canvas.image = Image.open(io.BytesIO(png)).convert("L")
    canvas.d = ImageDraw.Draw(canvas.image)
    canvas.rect(0, 0, layout.WIDTH, BANNER_HEIGHT)
    when = datetime.fromtimestamp(rendered, MELBOURNE)
    canvas.text(layout.WIDTH / 2, 64, f"NOT UPDATING / picture from {when:%d %b %H:%M}", 44, True, fill=255, anchor="ms")
    return encode(canvas.image)


def tablet_reading(config: dict, now: float) -> tuple[int | None, int | None]:
    """(battery level if recent, unix seconds of the last fetch with a battery level, at any age).
    None for what is missing or malformed; a failure here only leaves those out."""
    level = tablet_at = None
    try:
        reading = json.loads(send(config, "GET", "/battery"))
        at = reading["at"]
        if type(at) in (int, float) and 0 < at < 1e11:  # not milliseconds, NaN or infinity
            tablet_at = int(at)
        value = reading["battery"]
        if type(value) is int and 0 <= value <= 100 and now - at <= BATTERY_SECONDS:
            level = value
    except (PublishError, OSError, http.client.HTTPException, ValueError, KeyError, TypeError, OverflowError):
        pass
    return level, tablet_at


def publish(config: dict, png_path: Path, now: float, record: dict) -> dict:
    with png_path.open("rb") as source:  # one open file: the bytes and the mtime are of the same render
        rendered = os.fstat(source.fileno()).st_mtime
        png = source.read()
    level, record["tablet_at"] = tablet_reading(config, now)  # in the log even if the upload then fails
    if level is not None:
        png = with_battery(png, level, datetime.fromtimestamp(rendered))
    body = png + stale_copy(png, rendered)
    send(config, "PUT", "/publish", body, {"Content-Type": "application/octet-stream",
                                           "X-Rendered-At": str(int(rendered)), "X-Fresh-Length": str(len(png))})
    return {"rendered_age_s": int(now - rendered), "bytes": len(body), "battery": level}


def main(argv: list[str] | None = None, now: float | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=CONFIG)
    parser.add_argument("--png", type=Path, default=OUT / "board.png")
    parser.add_argument("--log", type=Path, default=OUT / "publish.jsonl")
    parser.add_argument("--force-full", action="store_true", help="only ask the tablet for one full redraw")
    args = parser.parse_args(argv)
    now = time.time() if now is None else now
    record = {"at": datetime.fromtimestamp(now, MELBOURNE).isoformat(timespec="seconds")}
    try:
        if not args.force_full:
            record["tablet_at"] = None
        config = read_config(args.config)
        if args.force_full:
            send(config, "POST", "/force-full", b"")
            record["outcome"] = "forced full refresh"
        else:
            record.update(publish(config, args.png, now, record), outcome="ok")
    except PublishError as error:
        record["outcome"] = f"error: {error}"
    except Exception as error:  # the type only: a message may hold the URL
        record["outcome"] = f"error: {type(error).__name__}"
    args.log.parent.mkdir(parents=True, exist_ok=True)
    runlog.append_line(args.log, json.dumps(record))
    print(record["outcome"])
    return 1 if record["outcome"].startswith("error") else 0


if __name__ == "__main__":
    raise SystemExit(main())
