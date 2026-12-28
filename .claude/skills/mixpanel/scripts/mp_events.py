"""Read-only Mixpanel Query and Raw Export CLI. Standard library only."""

import argparse
import base64
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone
from http.client import HTTPException
import json
import os
import re
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from mp_keychain import credentials
import mp_query

PROJECT = 3373228
REGIONS = {"us": ("data", "mixpanel"), "eu": ("data-eu", "eu.mixpanel"),
           "in": ("data-in", "in.mixpanel")}
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
DAY = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
RECEIVED = "$mp_api_timestamp_ms"
PROCESSED = "mp_processing_time_ms"


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"),
                      allow_nan=False)


def parse_json(value):
    def reject_constant(_):
        raise ValueError("Nonstandard JSON number")
    return json.loads(value, parse_constant=reject_constant)


def milliseconds(value):
    return (value - EPOCH) // timedelta(milliseconds=1)


def instant(ms):
    return EPOCH + timedelta(milliseconds=ms)


def date_bound(value, tz, end=False):
    if DAY.fullmatch(value):
        day = date.fromisoformat(value) + timedelta(days=int(end))
        return datetime.combine(day, time.min, tz)
    if "T" not in value:
        raise ValueError("Use YYYY-MM-DD or an ISO timestamp with Z or an explicit offset.")
    result = datetime.fromisoformat(value[:-1] + "+00:00" if value.endswith("Z") else value)
    if result.utcoffset() is None or result.microsecond % 1000:
        raise ValueError("Use an explicit timestamp offset and at most millisecond precision.")
    return result


def get_window(args, now=None):
    tz = ZoneInfo(args.timezone)
    start = milliseconds(date_bound(args.start, tz))
    stop = milliseconds(date_bound(args.end, tz, end=True))
    if start >= stop:
        raise ValueError("The start must precede the exclusive end.")
    export_tz = ZoneInfo(args.export_date_zone)
    first = instant(start).astimezone(export_tz).date()
    last = instant(stop - 1).astimezone(export_tz).date()
    today = (now or datetime.now(timezone.utc)).astimezone(export_tz).date()
    if first > today:
        raise ValueError("The Raw Export window starts after today in the export date zone.")
    params = {"from_date": first.isoformat(), "to_date": min(last, today).isoformat()}
    return start, stop, params


def property_expr(name):
    return f"properties[{canonical(name)}]"


def equality(name, value):
    return f"{property_expr(name)} == {canonical(value)}"


def combined_where(args):
    expressions = [args.where] if args.where else []
    for spec in args.filter:
        name, sep, encoded = spec.partition("=")
        if not name or not sep:
            raise ValueError('Use --filter PROPERTY=JSON, for example \'platform="web"\'.')
        try:
            value = parse_json(encoded)
        except ValueError:
            raise ValueError("--filter expects a valid JSON scalar.") from None
        if type(value) not in (str, bool, int, float):
            raise ValueError("--filter expects a JSON string, number or boolean. Use --where for other expressions.")
        expressions.append(equality(name, value))
    return " and ".join(f"({expression})" for expression in expressions)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def get(args, mode, params, auth):
    data_host, query_host = REGIONS[args.region]
    endpoint = (f"https://{data_host}.mixpanel.com/api/2.0/export" if mode == "raw"
                else f"https://{query_host}.com/api/query/segmentation")
    headers = {"Authorization": auth}
    url = endpoint + "?" + urlencode({"project_id": args.project_id, **params})
    return build_opener(ProxyHandler({}), NoRedirect()).open(
        Request(url, headers=headers, method="GET"), timeout=180)


def required_credentials():
    """(username, secret, source). macOS reads the Keychain only; other hosts take the service
    account from the environment or .env.mixpanel. No other identity is tried."""
    try:
        if sys.platform == "darwin":
            return (*credentials(), "SA_Local_Query Keychain item")
        account = mp_query.service_account()
        if not account:
            raise RuntimeError(mp_query.SA_HINT)
        sources = {"environment" if os.environ.get(key) else ".env.mixpanel"
                   for key in ("MIXPANEL_SA_USER", "MIXPANEL_SA_SECRET")}
        return (*account, "service account from " + " and ".join(sorted(sources)))
    except (RuntimeError, OSError) as exc:
        raise RuntimeError(f"DATA_MISSING [credentials] {exc}") from None


def auth_header():
    username, secret, _ = required_credentials()
    return "Basic " + base64.b64encode(f"{username}:{secret}".encode()).decode("ascii")


def is_millisecond(value):
    return type(value) is int and 10**10 <= value < 10**14


def export_rows(args, auth, window, where=""):
    """Yield one response only, without retries, stitching, paging or deduplication."""
    start, stop, dates = window
    params = {**dates, "event": canonical(args.event), "time_in_ms": "true"}
    if where:
        params["where"] = where
    unknown_time = 0
    with get(args, "raw", params, auth) as response:
        for line_no, line in enumerate(response, 1):
            if not line.strip():
                continue
            try:
                row = parse_json(line)
            except (ValueError, UnicodeError):
                raise RuntimeError(f"Invalid Raw Export JSON at line {line_no}.") from None
            if not isinstance(row, dict) or not isinstance(row.get("properties"), dict):
                raise RuntimeError(f"Unexpected Raw Export row at line {line_no}.")
            stamp = row["properties"].get("time")
            if type(stamp) is int and 10**7 <= stamp < 10**10:
                raise RuntimeError(f"Expected Raw Export epoch milliseconds at line {line_no}.")
            if not is_millisecond(stamp):
                unknown_time += 1
                # An unplaceable row cannot prove it is outside the requested window.
                yield row, line
            elif start <= stamp < stop:
                yield row, line
        if isinstance(getattr(response, "length", None), int) and response.length > 0:
            raise RuntimeError("Raw Export ended before its declared length.")
    if unknown_time:
        print(f"Retained {unknown_time} Raw Export rows with unknown time from the fetched dates.",
              file=sys.stderr)


def raw_value(row, name):
    if name == "event":
        return row.get("event")
    return row["properties"].get(name)


def four_key(row):
    props = row["properties"]
    event, identity, stamp, insert = (row.get("event"), props.get("distinct_id"),
                                      props.get("time"), props.get("$insert_id"))
    if (not isinstance(event, str) or not event or not is_millisecond(stamp)
            or not isinstance(insert, str) or not insert
            or not (type(identity) is int or isinstance(identity, str) and identity)):
        return None
    return event, identity, stamp, insert


def retained_candidates(rows):
    """Return possible winners and the evidence, without treating export order as ingest order."""
    variants = {canonical(row): row for row in rows}
    if len(variants) == 1:
        return [next(iter(variants.values()))], "identical" if len(rows) > 1 else "single"
    stamps = [row["properties"].get(RECEIVED) for row in variants.values()]
    if not all(map(is_millisecond, stamps)):
        return list(variants.values()), "unresolved_missing_receipt"
    latest = max(stamps)
    contenders = [row for row, stamp in zip(variants.values(), stamps) if stamp == latest]
    return contenders, "latest_api_receipt" if len(contenders) == 1 else "unresolved_receipt_tie"


def utc_string(ms):
    return instant(ms).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def summarized(rows, args, window):
    groups, retention = Counter(), Counter()
    keyed, missing = defaultdict(list), 0
    tz = ZoneInfo(args.timezone)
    splits = list(dict.fromkeys(["event", *args.split]))

    def bucket(candidates):
        row = candidates[0]
        stamp = row["properties"].get("time")
        day = (instant(stamp).astimezone(tz).date().isoformat()
               if args.by_day and is_millisecond(stamp) else None)
        dims, uncertain = {}, []
        for field in splits:
            values = {canonical(raw_value(candidate, field)) for candidate in candidates}
            dims[field] = raw_value(row, field) if len(values) == 1 else None
            if len(values) > 1:
                uncertain.append(field)
        groups[canonical({"day": day, "dimensions": dims, "unresolved_splits": uncertain})] += 1

    row_count = 0
    for row in rows:
        row_count += 1
        key = four_key(row)
        if key is None:
            missing += 1
        if args.basis == "four-key" and key is not None:
            keyed[key].append(row)
        else:
            bucket([row])
    for versions in keyed.values():
        candidates, method = retained_candidates(versions)
        retention[method] += 1
        bucket(candidates)
    return {
        "source": "raw-export", "basis": args.basis, "timezone": args.timezone,
        "start_utc": utc_string(window[0]), "end_utc_exclusive": utc_string(window[1]),
        "rows": row_count, "rows_without_complete_key": missing,
        "count": sum(groups.values()), "retention_groups": dict(retention),
        "groups": [{**json.loads(key), "count": count} for key, count in sorted(groups.items())],
    }


def query_reports(args, auth, where):
    reports = []
    for event in args.event:
        params = {"event": event, "from_date": args.start, "to_date": args.end,
                  "type": "general", "unit": "day"}
        if args.workspace_id:
            params["workspace_id"] = args.workspace_id
        if args.split:
            params.update(on=property_expr(args.split[0]), limit=args.limit)
        if where:
            params["where"] = where
        with get(args, "query", params, auth) as response:
            try:
                data = parse_json(response.read())
                values = data["data"]["values"]
                if not isinstance(values, dict) or any(not isinstance(day, dict) for day in values.values()):
                    raise ValueError()
            except (ValueError, KeyError, TypeError):
                raise RuntimeError("Unexpected Query Segmentation response.") from None
        reports.append({"event": event, "values": values})
    return {"source": "query-segmentation", "timezone": "Mixpanel project settings",
            "start_date": args.start, "end_date_inclusive": args.end,
            "split": args.split, "top_values_limit": args.limit if args.split else None,
            "reports": reports}


def print_table(headers, rows):
    strings = [tuple(str(cell) for cell in row) for row in rows]
    widths = [max(map(len, column)) for column in zip(headers, *strings)]
    for row in [headers, tuple("-" * width for width in widths), *strings]:
        print("  ".join(cell.ljust(width) for cell, width in zip(row, widths)).rstrip())


def render(result, args):
    if args.format == "json":
        print(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False))
    elif args.command == "count":
        print(f"{result['source']} / {result['basis']} / {result['timezone']} | "
              f"{result['start_utc']} to {result['end_utc_exclusive']} (exclusive) | "
              f"{result['count']} counted, {result['rows']} raw, "
              f"{result['rows_without_complete_key']} without complete key")
        fields = list(dict.fromkeys(["event", *args.split]))
        print_table(("day", *map(canonical, fields), "count"), [
            (group["day"] or "-", *(("<unresolved>" if field in group["unresolved_splits"]
                                    else canonical(group["dimensions"][field])) for field in fields),
             group["count"])
            for group in result["groups"]
        ])
    elif args.command == "query":
        print(f"Query Segmentation | project dates {args.start} to {args.end} (inclusive)")
        if args.split:
            print(f"Top {args.limit} values per event for {canonical(args.split[0])}")
        print_table(("event", "series", "day", "count"), [
            (canonical(report["event"]), canonical(series), day, count)
            for report in result["reports"] for series, days in sorted(report["values"].items())
            for day, count in sorted(days.items())
        ])


def parser():
    top = argparse.ArgumentParser(description=__doc__)
    commands = top.add_subparsers(dest="command", required=True)
    commands.add_parser("auth-status", help="report where the credentials are read from; no API call")
    for command in ("raw", "count", "query", "audit"):
        sub = commands.add_parser(command)
        sub.add_argument("--project-id", type=int, default=PROJECT)
        sub.add_argument("--region", choices=REGIONS, default="us")
        sub.add_argument("--event", required=True, action="append", help="event name, repeatable")
        sub.add_argument("--start", required=True)
        sub.add_argument("--end", required=True)
        if command != "audit":
            sub.add_argument("--where", help="Mixpanel segmentation expression")
            sub.add_argument("--filter", action="append", default=[], metavar="PROPERTY=JSON")
        if command != "query":
            sub.add_argument("--timezone", default="Australia/Melbourne", help="IANA calendar zone")
            sub.add_argument("--export-date-zone", default="UTC", help="IANA zone of API export date buckets")
        if command in ("count", "query"):
            sub.add_argument("--split", default=[], action="append", metavar="PROPERTY")
            sub.add_argument("--format", choices=("json", "table"), default="table")
        if command == "query":
            sub.add_argument("--workspace-id", type=int)
            sub.add_argument("--limit", type=int, default=60, help="top values with --split (1–10000)")
        if command == "count":
            sub.add_argument("--basis", choices=("rows", "four-key"), default="rows")
            sub.add_argument("--by-day", action="store_true")
        if command == "audit":
            sub.add_argument("--site-property", default="client_domain")
    return top


def main():
    args = parser().parse_args()
    try:
        if args.command == "auth-status":
            source = required_credentials()[2]
            print(f"Mixpanel credentials read from the {source} (role and API unverified).")
            return 0
        if args.command == "query":
            if not 1 <= args.limit <= 10000:
                raise ValueError("--limit must be 1–10000.")
            if len(args.split) > 1:
                raise ValueError("Query Segmentation supports one split. Use count for multiple Raw-based splits.")
            if not (DAY.fullmatch(args.start) and DAY.fullmatch(args.end)):
                raise ValueError("Query Segmentation takes inclusive project dates, not timestamps.")
            if date.fromisoformat(args.start) > date.fromisoformat(args.end):
                raise ValueError("Start date is after end date.")
        window = None if args.command == "query" else get_window(args)
        where = "" if args.command == "audit" else combined_where(args)
        auth = auth_header()
        if args.command == "query":
            render(query_reports(args, auth, where), args)
        elif args.command == "audit":
            from mp_event_audit import audit
            print(json.dumps(audit(args, auth, window), indent=2, allow_nan=False))
        elif args.command == "raw":
            for _, line in export_rows(args, auth, window, where):
                sys.stdout.buffer.write(line if line.endswith(b"\n") else line + b"\n")
        else:
            render(summarized((row for row, _ in export_rows(args, auth, window, where)),
                              args, window), args)
        return 0
    except HTTPError as exc:
        print(f"Mixpanel HTTP {exc.code}. No response body or request parameters logged.",
              file=sys.stderr)
        exc.close()
    except (URLError, OSError, HTTPException) as exc:
        print(f"Mixpanel request or stream failed ({type(exc).__name__}).", file=sys.stderr)
    except (RuntimeError, ValueError, OverflowError, ZoneInfoNotFoundError) as exc:
        print(str(exc) if not isinstance(exc, ZoneInfoNotFoundError)
              else "Unknown IANA timezone.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
