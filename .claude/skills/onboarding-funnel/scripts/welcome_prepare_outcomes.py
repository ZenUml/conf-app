#!/usr/bin/env python3
"""Adapt a private audited site manifest and per-site raw Mixpanel JSONL exports."""
import argparse
import json
from welcome_outcomes import content_id, domain


def prepare(manifest):
    out = []
    for site in manifest['sites']:
        host = domain(site['site'])
        sample_ids = {content_id(value) for value in site.get('sample_ccids', [])}
        if None in sample_ids: raise ValueError('invalid sample content ID')
        events = []
        with open(site['export_file']) as f:
            for line in f:
                row = json.loads(line); p = row['properties']
                if domain(p['client_domain']) != host: raise ValueError('export contains a different site')
                if row['event'] not in ('macro_create_succeeded', 'macro_viewed'): continue
                if p.get('product_type') not in ('lite', None): continue
                from datetime import datetime, timezone
                e = {'event': row['event'], 'time': datetime.fromtimestamp(p['time'], timezone.utc).isoformat(),
                     'surface': p.get('surface'), 'user_account_id': p.get('user_account_id'),
                     'ccid': content_id(p.get('custom_content_id')), 'page_id': p.get('page_id'),
                     'unknown_product': p.get('product_type') is None}
                if row['event'] == 'macro_create_succeeded' and e['surface'] == 'editor':
                    if p.get('product_type') != 'lite' or site.get('sample_evidence_complete') is not True or not e['ccid']:
                        e['real_user_create'] = None
                    else:
                        e['real_user_create'] = e['ccid'] not in sample_ids
                events.append(e)
        out.append({k: site[k] for k in ('site', 'installation_id', 'installed_at', 'baseline_at', 'experiment', 'arm', 'coverage')}
                   | {'events': events})
    return {'sites': out}


def main():
    p = argparse.ArgumentParser(description=__doc__); p.add_argument('manifest')
    args = p.parse_args()
    with open(args.manifest) as f: manifest = json.load(f)
    print(json.dumps(prepare(manifest)))

if __name__ == '__main__': main()
