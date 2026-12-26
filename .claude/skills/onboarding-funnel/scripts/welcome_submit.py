#!/usr/bin/env python3
"""Validate an outcome dry run; submit only with explicit --apply."""
import argparse
import base64
import hashlib
import json
import os
import sys
import urllib.request
import urllib.error
from welcome_outcomes import EXPERIMENT, domain, reject_test_host


def records_for(document):
    if document.get('dry_run') is not True or not isinstance(document.get('sites'), list):
        raise ValueError('expected outcome dry run')
    records, keys, sites = [], set(), set()
    for site in document['sites']:
        host = domain(site['site'])
        if host in sites:
            raise ValueError('duplicate site')
        sites.add(host)
        windows, arm = set(), None
        for row in site['records']:
            p = row['properties']
            if (row['event'] != 'welcome_site_outcome' or p['distinct_id'] != 'site:' + host
                    or p['client_domain'] != host.removesuffix('.atlassian.net')
                    or p['welcome_experiment'] != EXPERIMENT or p['welcome_arm'] not in ('welcome', 'control')
                    or p['welcome_window'] not in ('first_create_7d', 'colleague_view_14d')
                    or type(p['welcome_converted']) is not int or p['welcome_converted'] not in (0, 1)
                    or p['product_type'] != 'lite' or type(p['time']) is not int):
                raise ValueError('invalid record')
            window = p['welcome_window']
            if window in windows or (arm is not None and p['welcome_arm'] != arm):
                raise ValueError('duplicate window or conflicting arms')
            windows.add(window)
            arm = p['welcome_arm']
            key = p['$insert_id']
            if not isinstance(key, str) or not key.startswith('wo-') or len(key) != 35 or key in keys:
                raise ValueError('invalid or duplicate insert id')
            if set(p) != {'distinct_id', 'client_domain', '$insert_id', 'time', 'welcome_experiment', 'welcome_arm',
                          'welcome_window', 'welcome_converted', 'product_type'}:
                raise ValueError('unexpected property')
            keys.add(key)
            records.append(row)
        unknown_windows = [item['window'] for item in site.get('unknown', [])]
        if len(unknown_windows) != len(set(unknown_windows)) or windows.intersection(unknown_windows):
            raise ValueError('conflicting unknown window')
    return records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', help='private output of welcome_outcomes.py')
    parser.add_argument('--apply', action='store_true', help='submit validated records')
    args = parser.parse_args()
    with open(args.input, 'rb') as f:
        raw = f.read()
    digest = hashlib.sha256(raw).hexdigest()
    records = records_for(json.loads(raw))
    print(json.dumps({'sha256': digest, 'count': len(records), 'mode': 'submit' if args.apply else 'dry_run'}))
    if not args.apply:
        return
    for site in json.loads(raw)['sites']:
        if site['records']:
            reject_test_host(site['site'])
    if len(records) > 2000:
        raise ValueError('maximum 2000 records per request')
    token = os.environ.get('MIXPANEL_TOKEN')
    if not token:
        raise ValueError('MIXPANEL_TOKEN is required for submission')
    if not records:
        return
    body = [{**row, 'properties': {**row['properties'], 'token': token, 'ip': '0'}} for row in records]
    auth = base64.b64encode((token + ':').encode()).decode()
    req = urllib.request.Request('https://api.mixpanel.com/import?strict=1', data=json.dumps(body).encode(),
                                 headers={'Authorization': 'Basic ' + auth, 'Content-Type': 'application/json'},
                                 method='POST')
    try:
        with urllib.request.urlopen(req, timeout=60) as response:
            result = json.load(response)
    except urllib.error.HTTPError as error:
        try:
            result = json.load(error)
        except (ValueError, OSError):
            raise RuntimeError(f'Mixpanel import failed: HTTP {error.code}') from None
        raise RuntimeError('Mixpanel import failed: ' + json.dumps(result)) from None
    if (result.get('code') != 200 or result.get('failed_records')
            or result.get('num_records_imported') != len(records)):
        raise RuntimeError('Incomplete Mixpanel import: ' + json.dumps(result))
    print('Strict import accepted all records.', file=sys.stderr)


if __name__ == '__main__':
    main()
