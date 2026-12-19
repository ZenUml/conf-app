#!/usr/bin/env python3
"""Apply or roll back a reviewed pilot plan after checking a fresh remote snapshot.

Cloudflare KV has no compare-and-swap. Operators must serialize this command and
all other writers for the pilot prefix. Never run it against real data for tests.
"""
import argparse
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from welcome_outcomes import domain, instant, reject_test_host

PREFIX = 'welcome:pilot:v1:'

class KV:
    def __init__(self, account, namespace, token):
        self.url = f'https://api.cloudflare.com/client/v4/accounts/{account}/storage/kv/namespaces/{namespace}'
        self.headers = {'Authorization': 'Bearer ' + token}

    def request(self, path, method='GET', data=None):
        req = urllib.request.Request(self.url + path, data=data, headers=self.headers, method=method)
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.read()

    def snapshot(self):
        cursor, result = '', {}
        while True:
            query = urllib.parse.urlencode({'prefix': PREFIX, 'limit': 1000, **({'cursor': cursor} if cursor else {})})
            data = json.loads(self.request('/keys?' + query))
            if data.get('success') is not True: raise RuntimeError('KV list failed')
            for key in data['result']:
                name = key['name']
                if not name.startswith(PREFIX) or name in result: raise RuntimeError('invalid KV listing')
                result[name] = json.loads(self.request('/values/' + urllib.parse.quote(name, safe='')))
            if len(result) > 1000: raise RuntimeError('pilot prefix exceeds bound')
            cursor = data.get('result_info', {}).get('cursor') or ''
            if not cursor: return result

    def put(self, key, value):
        result = json.loads(self.request('/values/' + urllib.parse.quote(key, safe=''), 'PUT', json.dumps(value).encode()))
        if result.get('success') is not True: raise RuntimeError('KV write failed')

    def delete(self, key):
        result = json.loads(self.request('/values/' + urllib.parse.quote(key, safe=''), 'DELETE'))
        if result.get('success') is not True: raise RuntimeError('KV delete failed')


def changes(plan):
    if plan.get('dry_run') is not True: raise ValueError('expected dry-run proposal')
    values = {}
    for row in plan['assignments']:
        if row['status'] != 'proposed': continue
        key = PREFIX + domain(row['site']).removesuffix('.atlassian.net')
        value = row['kv_value']
        if row['kv_key'] != key or set(value) != {'arm', 'experiment', 'expires_at'} or value['arm'] not in ('welcome', 'control') or value['experiment'] != 'lite-welcome-v1':
            raise ValueError('invalid proposal')
        expires_at = value['expires_at']
        if not isinstance(expires_at, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z', expires_at):
            raise ValueError('expiry must be UTC with milliseconds and Z')
        instant(expires_at)  # Reject invalid dates, even in a dry run.
        if key in values: raise ValueError('duplicate key')
        values[key] = value
    return values


def execute(kv, plan, expected, action, apply=False):
    """expected is the complete pre-enrollment snapshot; no blind writes."""
    add = changes(plan)
    if action == 'apply':
        now = datetime.now(timezone.utc)
        observed = instant(plan['pilot_state_observed_at'])
        generated = instant(plan['as_of'])
        if plan.get('uninstall_pause_clear') is not True or not (timedelta(0) <= now - observed <= timedelta(hours=1)) or not (timedelta(0) <= now - generated <= timedelta(hours=1)):
            raise ValueError('stale or paused pilot; generate a fresh plan')
        if any(instant(v['expires_at']) <= now for v in add.values()):
            raise ValueError('expired assignment')
    if any(not k.startswith(PREFIX) for k in expected) or set(add) & set(expected):
        raise ValueError('invalid snapshot or already assigned')
    if sum(v.get('arm') == 'welcome' for v in {**expected, **add}.values()) > 3:
        raise ValueError('pilot cap exceeded')
    before = kv.snapshot()
    if action == 'apply':
        if before != expected: raise RuntimeError('remote snapshot changed; recheck pilot state')
    else:
        if any(before.get(k) != v for k, v in expected.items()):
            raise RuntimeError('original snapshot changed')
        changed = {k: v for k, v in before.items() if k not in expected}
        if any(k not in add or add[k] != v for k, v in changed.items()):
            raise RuntimeError('remote snapshot changed; refusing rollback')
        add = changed
    if not apply: return {'dry_run': True, 'count': len(add)}
    if action == 'apply':
        for key in add: reject_test_host(key.removeprefix(PREFIX))
    current = dict(before)
    for key, value in add.items():
        # Recheck the complete prefix before every operation, including rollback.
        if kv.snapshot() != current: raise RuntimeError('remote snapshot changed during operation')
        if action == 'apply':
            kv.put(key, value); current[key] = value
        else:
            kv.delete(key); del current[key]
    return {'dry_run': False, 'count': len(add), 'verification': 'verify remote state after propagation'}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('action', choices=['snapshot', 'apply', 'rollback'])
    p.add_argument('plan', nargs='?'); p.add_argument('snapshot', nargs='?')
    p.add_argument('--apply', action='store_true', help='perform remote writes')
    args = p.parse_args()
    account = os.environ['CLOUDFLARE_ACCOUNT_ID']
    token = os.environ['CLOUDFLARE_API_TOKEN']
    namespace = os.environ['WELCOME_KV_NAMESPACE_ID']
    kv = KV(account, namespace, token)
    if args.action == 'snapshot':
        if args.apply or args.plan or args.snapshot: p.error('snapshot takes no arguments')
        print(json.dumps(kv.snapshot()))
        return
    if not args.plan or not args.snapshot: p.error('plan and snapshot required')
    with open(args.plan) as f: plan = json.load(f)
    with open(args.snapshot) as f: snapshot = json.load(f)
    print(json.dumps(execute(kv, plan, snapshot, args.action, args.apply)))

if __name__ == '__main__': main()
