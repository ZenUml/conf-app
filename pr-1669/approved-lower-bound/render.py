"""Render a synthetic report through the board's own HTTP PNG path."""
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
parser.add_argument("board", type=Path)
parser.add_argument("mode", choices=["before", "after"])
parser.add_argument("output", type=Path)
args = parser.parse_args()
sys.path.insert(0, str(args.board.resolve()))
from layout import SECTIONS
from server import BoardState, make_server
from store import Store

now = dt.datetime(2026, 12, 22, 11, 36)
old = args.mode == "before"
steps = [[True,None,None,None,False], [True,True,True,None,False], [True,None,None,None,False],
         [True,True,True,None,False], [True,True,True,None,False]]
if not old:
    steps = [[True,True,None,None,False], [True,True,True,True,False], [True,False,False,False,False],
             [True,True,True,False,False], [True,True,True,False,False]]
data = {
    "forge_marketplace_only": True,
    "window_labels": ["16 DEC–22 DEC", "09 DEC–15 DEC"],
    "funnel": {"now": [4,None,None,None,0] if old else [4,3,2,1,0],
               "before": [2,1,1,0 if old else None,0]},
    "rows": [
        {"product": "FULL" if index==0 else "LITE", "name": f"example-site-{index+1}",
         "place": "EMEA / UK", "seats": str(10*(index+1)), "steps": row}
        for index,row in enumerate(steps)
    ],
}
if not old:
    data["funnel_status"] = {
        "now":[None,"lower_bound","lower_bound","lower_bound",None],
        "before":[None,"lower_bound","lower_bound","not_observed",None],
    }

with tempfile.TemporaryDirectory() as directory:
    state = BoardState(Store(directory), {"sites": lambda: data}, clock=lambda: now)
    state.refresh()
    with make_server("127.0.0.1", 0, "fixture", state) as server:
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/r/fixture.png") as response:
                image = Image.open(io.BytesIO(response.read()))
                _, top, height = SECTIONS["sites"]
                image.crop((0,top,image.width,top+height)).save(args.output)
        finally:
            server.shutdown()
            thread.join()
