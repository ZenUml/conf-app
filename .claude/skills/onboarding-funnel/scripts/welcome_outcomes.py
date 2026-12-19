#!/usr/bin/env python3
"""Offline welcome outcomes calculator. No network, persistence, or event submission.

Input is a private JSON document; see SKILL.md for the required attestations.
"""
import argparse
import hashlib
import json
import re
from datetime import datetime, timedelta, timezone

EXPERIMENT = 'lite-welcome-v1'
HOST = re.compile(r'^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$')


def instant(value):
    dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if dt.tzinfo is None:
        raise ValueError('timestamps must include a timezone')
    return dt.astimezone(timezone.utc)


def domain(value):
    site = value.lower().removesuffix('.atlassian.net')
    if not HOST.fullmatch(site):
        raise ValueError('invalid site')
    return site + '.atlassian.net'


def reject_test_host(host):
    # Additional hard stop; operator eligibility evidence remains required.
    label = domain(host).removesuffix('.atlassian.net')
    if label in ('example', 'synthetic') or label.startswith(('example-', 'synthetic-')) or re.search(r'(^|-)(test|sandbox|sbx|bugbounty)(-|\d|$)', label):
        raise ValueError('test or example site cannot be submitted')


def known_user(value):
    return isinstance(value, str) and bool(value.strip()) and not value.lower().startswith('unknown')


def calculate(site, events, now):
    """Return export-ready outcomes and unknown windows, never infer unknown as zero."""
    host = domain(site['site'])
    if site['experiment'] != EXPERIMENT or site['arm'] not in ('welcome', 'control'):
        raise ValueError('invalid assignment')
    install, baseline = instant(site['installed_at']), instant(site['baseline_at'])
    if baseline < install or not site.get('installation_id'):
        raise ValueError('invalid cohort')
    results, unknown = [], []
    for window, start, days in [('first_create_7d', baseline, 7), ('colleague_view_14d', install, 14)]:
        end = start + timedelta(days=days)
        if now < end:
            unknown.append({'window': window, 'reason': 'immature'})
            continue
        coverage = site['coverage'].get(window, {})
        if not (coverage.get('complete') is True and instant(coverage['from']) <= start
                and instant(coverage['until']) >= end):
            unknown.append({'window': window, 'reason': 'incomplete_export'})
            continue
        relevant = [e for e in events if start <= instant(e['time']) < end]
        if any(e.get('unknown_product') for e in relevant):
            unknown.append({'window': window, 'reason': 'product_missing'})
            continue
        creates = [e for e in relevant if e['event'] == 'macro_create_succeeded' and e.get('surface') != 'viewer']
        # Classification is supplied by a verified source; absence cannot mean non-sample.
        if any(type(e.get('real_user_create')) is not bool for e in creates):
            unknown.append({'window': window, 'reason': 'unclassified_create'})
            continue
        creates = [e for e in creates if e['real_user_create'] is True]
        if any(not known_user(e.get('user_account_id')) for e in creates):
            unknown.append({'window': window, 'reason': 'create_identity_missing'})
            continue
        if window == 'first_create_7d':
            converted = bool(creates)
        else:
            views = [e for e in relevant if e['event'] == 'macro_viewed' and e.get('surface') == 'viewer']
            if any(not known_user(e.get('user_account_id')) or not e.get('ccid') for e in creates):
                unknown.append({'window': window, 'reason': 'create_identity_missing'})
                continue
            if creates and any(not known_user(e.get('user_account_id')) or not e.get('ccid') for e in views):
                unknown.append({'window': window, 'reason': 'view_identity_missing'})
                continue
            creators = {}
            for e in sorted(creates, key=lambda x: instant(x['time'])):
                creators.setdefault(e['ccid'], e)
            converted = any(v['ccid'] in creators and v['user_account_id'] != creators[v['ccid']]['user_account_id']
                            and instant(v['time']) >= instant(creators[v['ccid']]['time']) for v in views)
        key = f"{EXPERIMENT}|{site['installation_id']}|{window}"
        insert_id = 'wo-' + hashlib.sha256(key.encode()).hexdigest()[:32]
        results.append({'event': 'welcome_site_outcome', 'properties': {
            'distinct_id': 'site:' + host, 'client_domain': host.removesuffix('.atlassian.net'), '$insert_id': insert_id,
            'time': int(end.timestamp()), 'welcome_experiment': EXPERIMENT,
            'welcome_arm': site['arm'], 'welcome_window': window,
            'welcome_converted': int(converted), 'product_type': 'lite'}})
    return results, unknown


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', help='private JSON input; never store customer data in the repository')
    parser.add_argument('--as-of', required=True, help='UTC timestamp for a repeatable run')
    args = parser.parse_args()
    with open(args.input) as f:
        data = json.load(f)
    out = []
    seen = set()
    for site in data['sites']:
        key = domain(site['site'])
        if key in seen:
            raise ValueError('duplicate site')
        seen.add(key)
        records, unknown = calculate(site, site['events'], instant(args.as_of))
        out.append({'site': key, 'records': records, 'unknown': unknown})
    print(json.dumps({'dry_run': True, 'sites': out}, indent=2))


if __name__ == '__main__':
    main()
