#!/usr/bin/env python3
"""Validate an outcome dry run; send only after explicit approval of its SHA-256."""
import argparse
import base64
import hashlib
import json
import os
import sys
import urllib.request
from welcome_outcomes import EXPERIMENT, domain


def records_for(document):
    if document.get('dry_run') is not True or not isinstance(document.get('sites'), list):
        raise ValueError('expected outcome dry run')
    records, keys = [], set()
    for site in document['sites']:
        host = domain(site['site'])
        for row in site['records']:
            p = row['properties']
            if (row['event'] != 'welcome_site_outcome' or p['distinct_id'] != 'site:' + host
                    or p['client_domain'] != host.removesuffix('.atlassian.net')
                    or p['welcome_experiment'] != EXPERIMENT or p['welcome_arm'] not in ('welcome', 'control')
                    or p['welcome_window'] not in ('first_create_7d', 'colleague_view_14d')
                    or type(p['welcome_converted']) is not int or p['welcome_converted'] not in (0, 1)
                    or p['product_type'] != 'lite' or type(p['time']) is not int):
                raise ValueError('invalid record')
            key = p['$insert_id']
            if not isinstance(key, str) or not key.startswith('wo-') or len(key) != 35 or key in keys:
                raise ValueError('invalid or duplicate insert id')
            if set(p) != {'distinct_id', 'client_domain', '$insert_id', 'time', 'welcome_experiment', 'welcome_arm',
                          'welcome_window', 'welcome_converted', 'product_type'}:
                raise ValueError('unexpected property')
            keys.add(key)
            records.append(row)
    return records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', help='private output of welcome_outcomes.py')
    parser.add_argument('--human-approved-sha256', help='submit the exact bytes independently approved by a person')
    args = parser.parse_args()
    with open(args.input, 'rb') as f:
        raw = f.read()
    digest = hashlib.sha256(raw).hexdigest()
    records = records_for(json.loads(raw))
    print(json.dumps({'sha256': digest, 'count': len(records), 'mode': 'submit' if args.human_approved_sha256 else 'dry_run'}))
    if args.human_approved_sha256 is None:
        return
    if args.human_approved_sha256 != digest:
        raise ValueError('approval does not match file')
    token = os.environ.get('MIXPANEL_TOKEN')
    if not token:
        raise ValueError('MIXPANEL_TOKEN is required for submission')
    if not records:
        return
    body = [{**row, 'properties': {**row['properties'], 'token': token}} for row in records]
    auth = base64.b64encode((token + ':').encode()).decode()
    req = urllib.request.Request('https://api.mixpanel.com/import', data=json.dumps(body).encode(),
                                 headers={'Authorization': 'Basic ' + auth, 'Content-Type': 'application/json'},
                                 method='POST')
    with urllib.request.urlopen(req, timeout=60) as response:
        if response.status != 200:
            raise RuntimeError('Mixpanel import failed')
    print('Import request accepted; verify ingestion separately.', file=sys.stderr)


if __name__ == '__main__':
    main()
