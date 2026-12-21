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

parser = argparse.ArgumentParser(description="Render the original board with and without a covered snapshot.")
parser.add_argument("board_dir", type=Path)
parser.add_argument("mode", choices=("before", "after"))
parser.add_argument("output", type=Path)
args = parser.parse_args()
sys.path.insert(0, str(args.board_dir.resolve()))

from layout import SECTIONS
from server import BoardState, make_server
from sources import sites
from store import Store

now = dt.datetime(2026, 12, 22, 10, tzinfo=sites.SYDNEY)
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



def load():
    from sources import macro_activity

    active = ["macro_viewed", "macro_create_succeeded"]
    history = macro_activity.parse({
        "coverage_start": "2026-12-08",
        "observed_through": "2026-12-21T18:12:00+11:00",
        "sites": {
            names[0]: {},
            names[1]: {"2026-12-20": active, "2026-12-21": ["macro_viewed"]},
            names[2]: {"2026-12-20": active},
            names[3]: {},
            names[4]: {"2026-12-14": active},
            names[5]: {},
        },
    })
    fetch = {"forge": forge, "licenses": lambda: records, "now": now, "activity_loader": lambda: history}
    if args.mode == "before":
        return sites.fetch(**fetch)

    from sources import macro_feed

    def live(history, now, first_day, scope):
        events = [
            {"eventTime": "2026-12-21T15:12:00Z", "event": "macro_viewed",
             "cloudId": "example-cloud-a", "siteName": names[0]},
            {"eventTime": "2026-12-21T18:12:00Z", "event": "macro_viewed",
             "cloudId": "example-cloud-b", "siteName": names[1]},
        ]
        data = {"lite": {"coverage": [], "events": events, "lastCompleteAt": None}}
        return macro_feed.Activity(history, {}, data, scope, now), data, {}

    return sites.fetch(**fetch, feed_loader=live)


with tempfile.TemporaryDirectory() as cache:
    state = BoardState(Store(cache), {"sites": load}, clock=lambda: now.replace(tzinfo=None))
    state.refresh()
    assert state.error is None and not state.store.errors
    counts = state.store.load("sites")["funnel"]
    assert counts == {"now": [4, None, None, None, 0], "before": [2, 1, 1, 0, 0]}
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
