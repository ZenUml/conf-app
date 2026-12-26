#!/usr/bin/env python3
"""Read private Mixpanel snapshots offline and print aggregate sample-page evidence."""

import argparse
from collections import Counter, defaultdict
from datetime import datetime
import json
from pathlib import Path

from onboarding_funnel import bare, known_user
from welcome_outcomes import content_id

VIEW_EVENTS = {'macro_viewed', 'sample_page_viewed'}


def timestamp(value):
    point = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if point.tzinfo is None:
        raise ValueError('snapshot timestamps need a UTC offset')
    return point.timestamp()


def unique_records(rows):
    seen = set()
    for row in rows:
        name, props = row['event'], row['properties']
        record_id = props.get('$insert_id')
        if record_id:
            key = (name, props['time'], props.get('distinct_id'), record_id)
            if key in seen:
                continue
            seen.add(key)
        yield name, props


def ingested_before(props, cutoff):
    processed = props.get('mp_processing_time_ms')
    return processed is None or processed < cutoff * 1000


def readout(manifest, creation_rows, event_rows):
    start, cutoff = (timestamp(manifest[key]) for key in ('from', 'cutoff'))
    days = manifest['window_days']
    if not isinstance(days, int) or isinstance(days, bool) or days < 1 or start >= cutoff:
        raise ValueError('require a positive integer window and an increasing snapshot range')

    sites_by_domain = {}
    for site, domain in manifest['site_domains'].items():
        host = bare(domain)
        if not site or not host or (host in sites_by_domain and sites_by_domain[host] != site):
            raise ValueError('invalid or ambiguous site-domain mapping')
        sites_by_domain[host] = site

    products = set(manifest['products'])
    pages = {}
    conflicts = set()
    unkeyed = 0
    for name, props in unique_records(creation_rows):
        if name != 'sample_page_created' or props.get('product_type') not in products:
            continue
        if not start <= props['time'] < cutoff or not ingested_before(props, cutoff):
            continue
        key = (props.get('cloud_id'), content_id(props.get('page_id')))
        if not all(key):
            unkeyed += 1
            continue
        if key in pages and props['product_type'] != pages[key]['product_type']:
            conflicts.add(key)
        if key not in pages or props['time'] < pages[key]['time']:
            pages[key] = props

    by_page = defaultdict(set)
    by_site = defaultdict(set)
    for key in pages:
        site, page = key
        by_page[page].add(key)
        by_site[site].add(key)

    coverage = manifest.get('viewer_coverage')
    covered_from, covered_until = cutoff, start
    if coverage:
        covered_from = timestamp(coverage['from'])
        covered_until = timestamp(coverage['until'])
        if covered_from >= covered_until:
            raise ValueError('require an increasing viewer coverage range')
    exclude_users = set(manifest.get('excluded_user_ids', []))
    counts = Counter()
    hits = set()
    uncertain = set(conflicts)
    for name, props in unique_records(event_rows):
        if name == 'sample_page_created':
            continue
        page = content_id(props.get('page_id'))
        domain_site = sites_by_domain.get(bare(props.get('client_domain')))
        cloud = props.get('cloud_id')
        disagree = bool(cloud and domain_site and cloud != domain_site)
        site = cloud or domain_site
        key = (site, page)
        matches = key in pages and not disagree
        backend = name.startswith('macro_export_') or props.get('source') == 'forge_export'
        event_time = props['time']
        if page in by_page:
            counts['page_id_hits'] += 1
            if not start <= event_time < cutoff or not ingested_before(props, cutoff):
                counts['page_id_hits_outside_snapshot'] += 1
            if matches:
                counts['site_page_hits'] += 1
                counts['backend_exports'] += backend
        if backend or name not in VIEW_EVENTS:
            continue
        surface = props.get('surface')
        actor = props.get('user_account_id')
        if surface not in ('viewer', None, '') or actor in exclude_users or not ingested_before(props, cutoff):
            continue

        if matches:
            candidates = (key,)
        elif page and (not site or disagree):
            candidates = by_page.get(page, ())
        elif not page and site:
            candidates = by_site.get(site, set())
            if disagree:
                candidates = candidates | by_site.get(domain_site, set())
        elif not page and not site and props.get('product_type') in products:
            candidates = pages
        else:
            candidates = ()
        possible = {candidate for candidate in candidates
                    if pages[candidate]['time'] <= event_time < min(cutoff, pages[candidate]['time'] + days * 86400)}
        if not possible:
            continue
        if matches and surface == 'viewer' and known_user(actor):
            counts['qualified_view_rows'] += 1
            hits.update(possible)
        else:
            counts['unresolved_view_rows'] += 1
            uncertain.update(possible)

    mapped_sites = set(sites_by_domain.values())
    outcomes = Counter()
    for key, props in pages.items():
        created = props['time']
        complete = (key[0] in mapped_sites and covered_from <= created
                    and created + days * 86400 <= min(cutoff, covered_until))
        if key in hits and key not in conflicts:
            status = 'observed_use'
        elif complete and key not in uncertain:
            status = 'zero_observed'
        else:
            status = 'unknown'
        outcomes[status] += 1

    state = 'sample_found' if pages else 'unknown'
    if not pages and manifest.get('cohort_complete') is True and not unkeyed:
        state = 'no_sample'
    return {
        'snapshot': {key: manifest[key] for key in ('from', 'cutoff', 'window_days')},
        'cohort': {
            'status': state,
            'by_product': dict(Counter(p['product_type'] for p in pages.values())),
            'sites': len(by_site),
            'page_keys': len(pages),
            'unique_page_ids': len(by_page),
            'sites_with_domain_mapping': len(by_site.keys() & mapped_sites),
            'unkeyed_creation_rows': unkeyed,
            'conflicting_keys': len(conflicts),
            'creation_keys_without_ingestion_time': sum(p.get('mp_processing_time_ms') is None for p in pages.values()),
        },
        'events': {name: counts[name] for name in (
            'page_id_hits', 'page_id_hits_outside_snapshot', 'site_page_hits',
            'backend_exports', 'qualified_view_rows', 'unresolved_view_rows',
        )},
        'pages': dict(outcomes),
    }


def jsonl(paths):
    for path in paths:
        with path.open() as stream:
            for line in stream:
                if line.strip():
                    yield json.loads(line)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest', type=Path)
    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_text())
    folder = args.manifest.parent
    result = readout(manifest, jsonl(folder / p for p in manifest['creation_files']),
                     jsonl(folder / p for p in manifest['event_files']))
    print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == '__main__':
    main()
