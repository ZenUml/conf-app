#!/usr/bin/env python3
"""Open or close the Lite welcome for ONE site.

Dry-run by default. Stores: a local JSON simulation, or the KV adapter in welcome_remote.py,
which refuses production writes without the private single-writer file. Inputs and plan files
name tenants: keep them outside the repository. The command prints no tenant names.

Close sets that site's expires_at to now. The server shows nothing for an expired record,
and the record stays, so the site is never randomized again. Other keys are not written.
"""
import argparse
import fcntl
import json
import os
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

from welcome_enrollment import plan as enrollment_plan
from welcome_outcomes import EXPERIMENT, domain, instant, reject_test_host

PREFIX = 'welcome:pilot:v1:'
CEILING = 7  # owner, 2027-01-01: welcome sites 3 -> 7 for one-site changes; batch enrollment keeps 3
EXTRA_CHECKS = ('no_full_install', 'not_paywall_exempt')
VALUE_KEYS = {'arm', 'experiment', 'expires_at', 'first_touch_waived_for'}
MAX_AGE = timedelta(hours=1)


class Refused(Exception):
    pass


def stamp(at):
    return at.astimezone(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def key_for(site):
    return PREFIX + domain(site).removesuffix('.atlassian.net')


def require(condition, message):
    if not condition:
        raise Refused(message)


def fresh(value, now):
    observed = instant(value)
    return observed <= now and now - observed <= MAX_AGE


def check_record(value):
    require(isinstance(value, dict) and set(value) <= VALUE_KEYS
            and value.get('arm') in ('welcome', 'control') and value.get('experiment') == EXPERIMENT
            and isinstance(value.get('expires_at'), str) and value['expires_at'].endswith('Z'),
            'unrecognised assignment record')
    instant(value['expires_at'])


def exemption(raw, site):
    """Same rule as exemptionCover in functions/service/paywallEnforcement.ts: 'yes', 'no' or 'unknown'."""
    try:
        flags = json.loads(raw) if raw else None
    except ValueError:
        return 'unknown'
    if not isinstance(flags, dict) or not all(isinstance(v, bool) for v in flags.values()):
        return 'unknown'
    return 'yes' if flags.get('*') is True or flags.get(domain(site).removesuffix('.atlassian.net')) is True else 'no'


def check_ceiling(ledger, ceiling, arm):
    require(type(ceiling) is int and 0 <= ceiling <= CEILING, f'max_welcome_sites must be 0..{CEILING}')
    if arm != 'welcome':
        return
    for value in ledger.values():
        check_record(value)  # an unreadable neighbour makes the count unknown
    count = sum(v['arm'] == 'welcome' for v in ledger.values())
    require(count + 1 <= ceiling,
            f'welcome ceiling {ceiling} reached ({count} assigned)')


def plan_open(store, data, approval, now):
    require(len(data['candidates']) == 1, 'exactly one site per plan')
    host = domain(data['candidates'][0]['site'])
    reject_test_host(host)
    for field in ('approved_by', 'reference', 'approved_at', 'site', 'action'):
        require(approval.get(field), f'approval is missing {field}')
    require(approval['action'] == 'open' and domain(approval['site']) == host, 'approval is for another site or action')
    require(instant(approval['approved_at']) <= now, 'approval is dated in the future')
    not_before = approval.get('not_before')
    require(not not_before or instant(not_before) <= now, 'approval does not allow opening yet')
    require(exemption(store.exemptions(), host) == 'no', 'site is exempt from prompts, or the exemption list is unreadable')
    checks = data['candidates'][0]['checks']
    missing = [c for c in EXTRA_CHECKS
               if checks.get(c, {}).get('passed') is not True or not checks.get(c, {}).get('source')]
    require(not missing, 'ineligible_or_unknown: ' + ', '.join(missing))
    # Reuse the existing eligibility rules. The ledger comes from the store, not the operator.
    state = {**data['pilot_state'], 'assignments': []}
    row = enrollment_plan({**data, 'pilot_state': state}, now)['assignments'][0]
    require(row['status'] == 'proposed', f"{row['status']}: {', '.join(row.get('reasons', []))}")
    ledger = store.snapshot()
    key = key_for(host)
    require(key not in ledger, 'site is already assigned; never reassign')
    value = dict(row['kv_value'])
    value['arm'] = approval.get('arm', value['arm'])
    if approval.get('first_touch_waived_for'):
        value['first_touch_waived_for'] = approval['first_touch_waived_for']
    check_record(value)
    ceiling = approval.get('max_welcome_sites', CEILING)
    check_ceiling(ledger, ceiling, value['arm'])
    return {'action': 'open', 'dry_run': True, 'as_of': stamp(now), 'key': key, 'before': None, 'after': value,
            'pilot_state_observed_at': state['observed_at'], 'max_welcome_sites': ceiling,
            'reference': approval['reference']}


def plan_close(store, site, request, now):
    """Emergency stop: no eligibility, ceiling or pause gate, and no test-host block."""
    for field in ('requested_by', 'reference', 'reason'):
        require(request.get(field), f'close request is missing {field}')
    key = key_for(site)
    before = store.get(key)
    require(before is not None, 'site has no assignment; nothing to close')
    check_record(before)
    require(instant(before['expires_at']) > now, 'site is already closed')
    return {'action': 'close', 'dry_run': True, 'as_of': stamp(now), 'key': key, 'before': before,
            'after': {**before, 'expires_at': stamp(now)}, 'reference': request['reference'],
            'reason': request['reason']}


def run(store, plan, now, apply=False):
    key, before, after, action = plan['key'], plan['before'], plan['after'], plan['action']
    require(action in ('open', 'close') and key.startswith(PREFIX) and key_for(key[len(PREFIX):]) == key,
            'invalid plan')
    require(fresh(plan['as_of'], now), 'stale plan; plan again')
    check_record(after)
    with store.lock():
        require(store.get(key) == before, 'this site changed since the plan; plan again')
        if action == 'open':
            require(before is None and instant(after['expires_at']) > now, 'invalid open plan')
            require(fresh(plan['pilot_state_observed_at'], now), 'stale pilot state; check uninstalls again')
            reject_test_host(key[len(PREFIX):])
            require(exemption(store.exemptions(), key[len(PREFIX):]) == 'no', 'exemption check failed at run time')
            check_ceiling(store.snapshot(), plan['max_welcome_sites'], after['arm'])
        else:
            check_record(before)
            require({**before, 'expires_at': after['expires_at']} == after and instant(after['expires_at']) <= now,
                    'a close may only expire the existing record')
        if not apply:
            return {'dry_run': True, 'action': action, 'key': key}
        store.put(key, after)
        require(store.get(key) == after, 'write not confirmed; state unknown, read the key before anything else')
    return {'dry_run': False, 'action': action, 'key': key, 'before': before, 'after': after,
            'reference': plan['reference']}


class SimStore:
    """A local JSON file of {key: record}, plus PAYWALL_EXEMPTIONS as a string."""

    def __init__(self, path):
        self.path = path

    def snapshot(self):
        with open(self.path) as f:
            return {k: v for k, v in json.load(f).items() if k.startswith(PREFIX)}

    def get(self, key):
        return self.snapshot().get(key)

    def exemptions(self):
        with open(self.path) as f:
            return json.load(f).get('PAYWALL_EXEMPTIONS')

    def put(self, key, value):
        with open(self.path) as f:
            data = json.load(f)
        data[key] = value
        temp = self.path + '.tmp'
        with open(temp, 'w') as f:
            json.dump(data, f, indent=1)
        os.replace(temp, self.path)

    @contextmanager
    def lock(self):
        with open(self.path + '.lock', 'w') as f:
            fcntl.flock(f, fcntl.LOCK_EX)
            yield


def ledger_counts(ledger, now):
    """De-identified counts of the assignment records."""
    for value in ledger.values():
        check_record(value)
    live = [v for v in ledger.values() if instant(v['expires_at']) > now]
    arms = lambda values, arm: sum(v['arm'] == arm for v in values)
    return {'assigned': len(ledger), 'welcome': arms(ledger.values(), 'welcome'), 'control': arms(ledger.values(), 'control'),
            'welcome_live': arms(live, 'welcome'), 'control_live': arms(live, 'control'),
            'first_expiry': min((v['expires_at'] for v in live), default=None), 'ceiling': CEILING}


def write_private(path, value):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        json.dump(value, f, indent=2)


def main(argv=None, remote_store=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    commands = {'plan-open': ('input', 'approval', 'out'), 'plan-close': ('site-file', 'request', 'out'),
                'run': ('plan', 'out'), 'status': (), 'exempt-check': ('site-file',)}
    for name, extra in commands.items():
        p = sub.add_parser(name)
        where = p.add_mutually_exclusive_group(required=True)
        where.add_argument('--simulated-store')
        where.add_argument('--remote', choices=['production', 'staging'])
        for item in extra:
            p.add_argument('--' + item, required=True)
        if name == 'run':
            p.add_argument('--apply', action='store_true', help='write the store')
    args = parser.parse_args(argv)

    def load(path):
        with open(path) as f:
            return json.load(f)

    def site():
        with open(args.site_file) as f:
            return f.read().strip()

    now = datetime.now(timezone.utc)
    try:
        if args.simulated_store:
            store = SimStore(args.simulated_store)
        else:
            if remote_store is None:
                from welcome_remote import RemoteStore as remote_store
            store = remote_store(args.remote)
        if args.command == 'status':
            summary = ledger_counts(store.snapshot(), now)
        elif args.command == 'exempt-check':
            summary = {'exempt': exemption(store.exemptions(), site())}
        else:
            if args.command == 'plan-open':
                result = plan_open(store, load(args.input), load(args.approval), now)
            elif args.command == 'plan-close':
                result = plan_close(store, site(), load(args.request), now)
            else:
                result = run(store, load(args.plan), now, args.apply)
            write_private(args.out, result)
            summary = {'ok': True, 'action': result['action'], 'dry_run': result['dry_run']}
    except Refused as error:
        raise SystemExit(f'refused: {error}')
    except (ValueError, KeyError, OSError) as error:
        raise SystemExit(f'refused: {type(error).__name__}')  # the text could name a tenant
    print(json.dumps(summary))


if __name__ == '__main__':
    main()
