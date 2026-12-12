"""Compare one unfiltered Raw Export response with one server-filtered response."""

from collections import Counter, defaultdict
from datetime import datetime, timezone

from mp_events import (PROCESSED, RECEIVED, canonical, equality, export_rows, four_key,
                       is_millisecond, retained_candidates, utc_string)


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def delays(rows, field):
    counts = Counter()
    for row in rows:
        props = row["properties"]
        stamp, received = props.get("time"), props.get(field)
        if not is_millisecond(stamp) or not is_millisecond(received):
            counts["missing_or_invalid"] += 1
            continue
        lag = received - stamp
        label = ("negative" if lag < 0 else "under_5m" if lag < 300_000 else
                 "5m_to_under_1h" if lag < 3_600_000 else
                 "1h_to_under_1d" if lag < 86_400_000 else "1d_or_more")
        counts[label] += 1
    return dict(counts)


def distribution(rows):
    keyed, by_insert, by_actor_insert = defaultdict(list), defaultdict(set), defaultdict(set)
    missing = 0
    for row in rows:
        key = four_key(row)
        if key is None:
            missing += 1
            continue
        keyed[key].append(row)
        by_insert[key[3]].add(key[1])
        by_actor_insert[(key[0], key[1], key[3])].add(key[2])
    repeat_groups = [group for group in keyed.values() if len(group) > 1]
    methods = Counter(retained_candidates(group)[1] for group in repeat_groups)
    conflicts = 0
    receipt_spread = 0
    processed_spread = 0
    import_flagged = 0
    for group in repeat_groups:
        payloads = [dict(row, properties={
            prop: val for prop, val in row["properties"].items() if prop not in (RECEIVED, PROCESSED)
        }) for row in group]
        conflicts += len(set(map(canonical, payloads))) > 1
        for field in (RECEIVED, PROCESSED):
            stamps = {row["properties"].get(field) for row in group
                      if is_millisecond(row["properties"].get(field))}
            if len(stamps) > 1:
                if field == RECEIVED:
                    receipt_spread += 1
                else:
                    processed_spread += 1
        import_flagged += any(row["properties"].get("$import") is True for row in group)
    repeat_rows = [row for group in repeat_groups for row in group]
    return {
        "raw_rows": len(rows), "four_key_plus_unkeyed_count": len(keyed) + missing,
        "rows_without_complete_key": missing,
        "four_key_multiplicity_groups": dict(sorted(Counter(map(len, keyed.values())).items())),
        "repeated_keys_with_property_conflict_excluding_receipt_and_processing": conflicts,
        "retention_methods_for_repeated_keys": dict(methods),
        "insert_ids_shared_across_distinct_ids": sum(len(ids) > 1 for ids in by_insert.values()),
        "event_distinct_insert_triples_with_multiple_times": sum(
            len(times) > 1 for times in by_actor_insert.values()),
        "repeated_keys_with_multiple_api_receipt_times": receipt_spread,
        "repeated_keys_with_multiple_processing_times": processed_spread,
        "repeated_keys_with_import_flag": import_flagged,
        "api_receipt_delay_all_rows": delays(rows, RECEIVED),
        "api_receipt_delay_repeated_rows": delays(repeat_rows, RECEIVED),
        "processing_delay_all_rows": delays(rows, PROCESSED),
    }


def audit(args, auth, window):
    if len(args.event) != 1:
        raise ValueError("Audit expects exactly one event and a fixed short window.")
    if window[1] - window[0] > 3 * 86_400_000:
        raise ValueError("Audit holds rows in memory. Use a window of at most 72 hours.")
    unfiltered_start = now()
    by_site = defaultdict(list)
    unfiltered_total = 0
    for row, _ in export_rows(args, auth, window):
        unfiltered_total += 1
        site = row["properties"].get(args.site_property)
        if isinstance(site, str) and site:
            by_site[site].append(row)
    unfiltered_end = now()
    if not by_site:
        raise RuntimeError("No export rows have a nonempty string in the site property.")
    site = min(by_site, key=lambda name: (-len(by_site[name]), name))
    local = by_site.pop(site)
    by_site.clear()
    filtered_start = now()
    remote = [row for row, _ in export_rows(args, auth, window, equality(args.site_property, site))]
    filtered_end = now()
    local_rows, remote_rows = (Counter(map(canonical, rows)) for rows in (local, remote))
    return {
        "project_id": args.project_id, "event": args.event[0],
        "window_start_utc": utc_string(window[0]), "window_end_utc_exclusive": utc_string(window[1]),
        "api_dates_inclusive": window[2], "api_date_zone": args.export_date_zone,
        "site_property": args.site_property,
        "site_selection": "Largest nonempty site by unfiltered rows in window, lexicographic tie break.",
        "http_responses": {"without_where": [unfiltered_start, unfiltered_end],
                           "with_where": [filtered_start, filtered_end]},
        "all_sites_unfiltered_raw_rows": unfiltered_total,
        "local_site": distribution(local), "server_site": distribution(remote),
        "server_rows_not_matching_site": sum(
            row["properties"].get(args.site_property) != site for row in remote),
        "multiset": {"equal": local_rows == remote_rows,
                     "local_excess_rows": sum((local_rows - remote_rows).values()),
                     "server_excess_rows": sum((remote_rows - local_rows).values())},
    }
