"""Render a synthetic New Customers comparison via the production PNG handler."""
import argparse
import datetime as dt
import io
import sys
import tempfile
import threading
import urllib.request
from pathlib import Path

from PIL import Image

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("board_dir", type=Path)
parser.add_argument("mode", choices=("before", "after"))
parser.add_argument("output", type=Path)
args = parser.parse_args()
sys.path.insert(0, str(args.board_dir.resolve()))

from layout import SECTIONS
from server import BoardState, make_server
from sources import sites
from store import Store

now = dt.datetime(2026, 12, 21, 17, tzinfo=sites.SYDNEY)
names = ["example-olive", "example-orchid", "example-pine", "example-fern", "example-cedar", "example-elm"]
installs = [
    {"site": name, "product": "LITE", "first_seen": now - dt.timedelta(days=age), "after": None}
    for name, age in zip(names, [0, 1, 2, 3, 8, 9])
]
records = [
    {"cloudSiteHostname": f"{name}.atlassian.net", "status": "active", "licenseType": "FREE",
     "addonKey": "com.zenuml.confluence-addon-lite", "tier": f"{(index + 1) * 10} Users"}
    for index, name in enumerate(names)
]


def forge():
    return {"installs": installs, "tracked_since": now - dt.timedelta(days=90), "errors": {}}


def timeout(_):
    raise TimeoutError("The read operation timed out")


def load():
    if args.mode == "before":
        previous = {"rows": [{"name": name, "steps": [True, True, True, False, False]} for name in names]}
        return sites.fetch(forge=forge, licenses=lambda: records, now=now, mixpanel=timeout,
                           previous=lambda: previous)
    return sites.fetch(forge=forge, licenses=lambda: records, now=now)


with tempfile.TemporaryDirectory() as cache:
    state = BoardState(Store(cache), {"sites": load}, clock=lambda: now.replace(tzinfo=None))
    state.refresh()
    assert state.error is None and not state.store.errors
    with make_server("127.0.0.1", 0, "fixture", state) as server:
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/r/fixture.png") as response:
                image = Image.open(io.BytesIO(response.read()))
                _, top, height = SECTIONS["sites"]
                image.crop((0, top, image.width, top + height)).save(args.output)
        finally:
            server.shutdown()
            thread.join()
