"""A stand-in for one Raw Export request, for unit tests. Synthetic rows only.

It applies `from_date`/`to_date` (UTC days, as the live endpoint does for this project) and
`event`. It ignores `where`, so a test proves the caller filters rows itself too.
"""
import datetime as dt
import json


def ms(stamp):
    """Epoch milliseconds of a UTC 'YYYY-MM-DD[ HH:MM]'."""
    return int(dt.datetime.fromisoformat(stamp).replace(tzinfo=dt.timezone.utc).timestamp() * 1000)


def row(event, user, stamp, insert_id=None, **props):
    out = {"event": event, "properties": {"distinct_id": user, "time": ms(stamp), **props}}
    if insert_id:
        out["properties"]["$insert_id"] = insert_id
    return out


class FakeExport:
    def __init__(self, rows=()):
        self.rows, self.calls = list(rows), []

    def __call__(self, params):
        self.calls.append(dict(params))
        events = json.loads(params["event"]) if "event" in params else None
        for r in self.rows:
            day = dt.datetime.fromtimestamp(r["properties"]["time"] / 1000, dt.timezone.utc).date().isoformat()
            if params["from_date"] <= day <= params["to_date"] and (not events or r["event"] in events):
                yield r
