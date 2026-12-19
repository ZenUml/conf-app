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


def content_id(value):
    """Normalize integer and string content IDs; reject ambiguous JSON types."""
    if type(value) is int and value > 0:
        return str(value)
    if isinstance(value, str):
        value = value.strip()
        if value and value.lower() not in ('null', 'none', 'undefined') and not value.lower().startswith('unknown'):
            return value
    return None


def known_user(value):
    return isinstance(value, str) and bool(value.strip()) and not value.strip().lower().startswith('unknown')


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
        create_events = [e for e in relevant if e['event'] == 'macro_create_succeeded']
        # Viewer writes are background persistence; only editor creates count.
        if any(e.get('surface') not in ('editor', 'viewer') for e in create_events):
            unknown.append({'window': window, 'reason': 'create_surface_unknown'})
            continue
        creates = [e for e in create_events if e.get('surface') == 'editor']
        if any(e.get('unknown_product') for e in creates):
            unknown.append({'window': window, 'reason': 'product_missing'})
            continue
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
            if any(content_id(e.get('ccid')) is None for e in creates):
                unknown.append({'window': window, 'reason': 'create_identity_missing'})
                continue
            creators = {}
            for e in sorted(creates, key=lambda x: instant(x['time'])):
                creators.setdefault(content_id(e['ccid']), e)
            views = [e for e in relevant if e['event'] == 'macro_viewed']
            valid_views = [v for v in views if v.get('surface') == 'viewer'
                           and not v.get('unknown_product') and known_user(v.get('user_account_id'))
                           and content_id(v.get('ccid')) is not None]
            converted = any(content_id(v['ccid']) in creators
                            and v['user_account_id'].strip() != creators[content_id(v['ccid'])]['user_account_id'].strip()
                            and instant(v['time']) >= instant(creators[content_id(v['ccid'])]['time'])
                            for v in valid_views)
            if creates and not converted and any(
                v.get('surface') not in ('viewer', 'editor') or
                (v.get('surface') == 'viewer' and (v.get('unknown_product') or
                 not known_user(v.get('user_account_id')) or content_id(v.get('ccid')) is None))
                for v in views
            ):
                unknown.append({'window': window, 'reason': 'view_evidence_incomplete'})
                continue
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
