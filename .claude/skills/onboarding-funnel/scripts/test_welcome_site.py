"""Synthetic data only: in-memory and temporary-file stores."""
import ast
import contextlib
import copy
import io
import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import welcome_site as w
from welcome_enrollment import CHECKS

NOW = datetime(2026, 1, 4, tzinfo=timezone.utc)
LATER = '2026-02-01T00:00:00.000Z'


class Memory:
    def __init__(self, values=()):
        self.values, self.writes, self.exempt = dict(values), 0, '{}'
    def exemptions(self): return self.exempt
    def snapshot(self): return copy.deepcopy(self.values)
    def get(self, key): return copy.deepcopy(self.values.get(key))
    def put(self, key, value): self.values[key] = value; self.writes += 1
    def lock(self): return contextlib.nullcontext()


def record(arm='welcome', **extra):
    return {'arm': arm, 'experiment': 'lite-welcome-v1', 'expires_at': LATER, **extra}


def six():
    return {w.PREFIX + f'acme-{i}': record() for i in range(6)}


def evidence(now=NOW, site='newco'):
    return {'randomization_seed': 'a' * 64,
            'pilot_state': {'complete': True, 'uninstall_pause_clear': True, 'observed_at': now.isoformat()},
            'candidates': [{'site': site, 'installation_id': 'synthetic', 'installed_at': (now - timedelta(days=4)).isoformat(),
                            'expires_at': (now + timedelta(days=28)).isoformat(), 'observed_at': now.isoformat(),
                            'checks': {c: {'passed': True, 'source': 'synthetic'} for c in CHECKS + w.EXTRA_CHECKS}}]}


def approval(now=NOW, **extra):
    return {'approved_by': 'owner', 'reference': 'synthetic-1', 'approved_at': now.isoformat(), 'site': 'newco',
            'action': 'open', 'arm': 'welcome', 'max_welcome_sites': 7, **extra}


REQUEST = {'requested_by': 'operator', 'reference': 'synthetic-2', 'reason': 'synthetic complaint'}


class Open(unittest.TestCase):
    def test_adds_one_site_when_six_exist_and_leaves_them(self):
        store = Memory(six())
        plan = w.plan_open(store, evidence(), approval(), NOW)
        self.assertTrue(w.run(store, plan, NOW)['dry_run'])
        self.assertEqual(store.writes, 0)
        w.run(store, plan, NOW, apply=True)
        self.assertEqual(store.writes, 1)
        self.assertEqual({k: v for k, v in store.values.items() if not k.endswith('newco')}, six())

    def test_ceiling_is_seven_and_an_approval_cannot_raise_it(self):
        value = approval(); del value['max_welcome_sites']
        w.plan_open(Memory(six()), evidence(), value, NOW)
        with self.assertRaisesRegex(w.Refused, 'ceiling 7'):
            w.plan_open(Memory({**six(), w.PREFIX + 'acme-6': record()}), evidence(), value, NOW)
        with self.assertRaisesRegex(w.Refused, '0..7'):
            w.plan_open(Memory(), evidence(), approval(max_welcome_sites=8), NOW)

    def test_not_before_the_approved_time(self):
        with self.assertRaisesRegex(w.Refused, 'not allow opening yet'):
            w.plan_open(Memory(), evidence(), approval(not_before=(NOW + timedelta(seconds=1)).isoformat()), NOW)

    def test_each_failed_or_unsourced_check_refuses(self):
        for check in CHECKS + w.EXTRA_CHECKS:
            for bad in ({'passed': False, 'source': 's'}, {'passed': True}):
                data = evidence(); data['candidates'][0]['checks'][check] = bad
                with self.assertRaisesRegex(w.Refused, check):
                    w.plan_open(Memory(), data, approval(), NOW)

    def test_pause_staleness_age_and_approval(self):
        paused = evidence(); paused['pilot_state']['uninstall_pause_clear'] = False
        young = evidence(); young['candidates'][0]['installed_at'] = (NOW - timedelta(days=2)).isoformat()
        stale = evidence(NOW - timedelta(hours=2))
        for data in (paused, young, stale):
            with self.assertRaises((w.Refused, ValueError)):
                w.plan_open(Memory(), data, approval(), NOW)
        for bad in ({}, approval(site='other'), approval(action='close'), approval(NOW + timedelta(days=1))):
            with self.assertRaises(w.Refused):
                w.plan_open(Memory(), evidence(), bad, NOW)

    def test_never_overwrites_or_reassigns(self):
        with self.assertRaisesRegex(w.Refused, 'never reassign'):
            w.plan_open(Memory({w.PREFIX + 'newco': record('control')}), evidence(), approval(), NOW)
        store = Memory()
        plan = w.plan_open(store, evidence(), approval(), NOW)
        store.values[plan['key']] = record('control')
        with self.assertRaisesRegex(w.Refused, 'changed since'):
            w.run(store, plan, NOW, apply=True)
        self.assertEqual(store.writes, 0)

    def test_ceiling_is_recounted_at_run_time(self):
        store = Memory(six())
        plan = w.plan_open(store, evidence(), approval(), NOW)
        store.values[w.PREFIX + 'acme-late'] = record()
        with self.assertRaisesRegex(w.Refused, 'ceiling 7'):
            w.run(store, plan, NOW, apply=True)
        self.assertEqual(store.writes, 0)

    def test_stale_plan_and_test_host_refused(self):
        plan = w.plan_open(Memory(), evidence(), approval(), NOW)
        with self.assertRaisesRegex(w.Refused, 'stale'):
            w.run(Memory(), plan, NOW + timedelta(hours=2), apply=True)
        with self.assertRaises(ValueError):
            w.plan_open(Memory(), evidence(site='example'), approval(site='example'), NOW)

    def test_waiver_only_from_approval(self):
        plan = w.plan_open(Memory(), evidence(), approval(first_touch_waived_for='cloud-x'), NOW)
        self.assertEqual(plan['after']['first_touch_waived_for'], 'cloud-x')


class Close(unittest.TestCase):
    def test_closes_one_site_although_others_were_added_later(self):
        store = Memory({**six(), w.PREFIX + 'newco': record(first_touch_waived_for='cloud-x')})
        plan = w.plan_close(store, 'newco.atlassian.net', REQUEST, NOW)
        store.values[w.PREFIX + 'added-after-plan'] = record()
        others = {k: v for k, v in store.snapshot().items() if k != plan['key']}
        self.assertTrue(w.run(store, plan, NOW)['dry_run'])
        self.assertEqual(store.writes, 0)
        receipt = w.run(store, plan, NOW, apply=True)
        self.assertEqual(receipt['before']['expires_at'], LATER)
        self.assertEqual(store.values[plan['key']], record(first_touch_waived_for='cloud-x') | {'expires_at': '2026-01-04T00:00:00.000Z'})
        self.assertEqual({k: v for k, v in store.values.items() if k != plan['key']}, others)

    def test_refuses_missing_closed_changed_or_unknown(self):
        key = w.PREFIX + 'newco'
        with self.assertRaisesRegex(w.Refused, 'nothing to close'):
            w.plan_close(Memory(), 'newco', REQUEST, NOW)
        with self.assertRaisesRegex(w.Refused, 'already closed'):
            w.plan_close(Memory({key: record()}), 'newco', REQUEST, NOW + timedelta(days=60))
        with self.assertRaisesRegex(w.Refused, 'unrecognised'):
            w.plan_close(Memory({key: record(surprise=1)}), 'newco', REQUEST, NOW)
        with self.assertRaisesRegex(w.Refused, 'missing reason'):
            w.plan_close(Memory({key: record()}), 'newco', {'requested_by': 'a', 'reference': 'b'}, NOW)
        store = Memory({key: record()})
        plan = w.plan_close(store, 'newco', REQUEST, NOW)
        store.values[key] = record('control')
        with self.assertRaisesRegex(w.Refused, 'changed since'):
            w.run(store, plan, NOW, apply=True)
        self.assertEqual(store.writes, 0)

    def test_tampered_plan_and_unconfirmed_write(self):
        store = Memory({w.PREFIX + 'newco': record()})
        plan = w.plan_close(store, 'newco', REQUEST, NOW)
        for after in ({**plan['after'], 'arm': 'control'}, record()):
            with self.assertRaises(w.Refused):
                w.run(store, {**plan, 'after': after}, NOW, apply=True)
        with self.assertRaises(w.Refused):
            w.run(store, {**plan, 'key': 'PAYWALL_EXEMPTIONS'}, NOW, apply=True)
        self.assertEqual(store.writes, 0)
        store.put = lambda key, value: None
        with self.assertRaisesRegex(w.Refused, 'state unknown'):
            w.run(store, plan, NOW, apply=True)

    def test_read_failure_writes_nothing(self):
        store = Memory({w.PREFIX + 'newco': record()})
        plan = w.plan_close(store, 'newco', REQUEST, NOW)
        def broken(key): raise OSError('synthetic')
        store.get = broken
        with self.assertRaises(OSError):
            w.run(store, plan, NOW, apply=True)
        self.assertEqual(store.writes, 0)


class Cli(unittest.TestCase):
    def test_dry_run_then_simulated_close(self):
        with tempfile.TemporaryDirectory() as directory:
            d = Path(directory)
            live = record() | {'expires_at': w.stamp(datetime.now(timezone.utc) + timedelta(days=5))}
            (d / 'store.json').write_text(json.dumps({w.PREFIX + 'newco': live, 'unrelated': 'kept'}))
            (d / 'request.json').write_text(json.dumps(REQUEST))
            (d / 'site').write_text('newco')
            def cli(*args):
                with contextlib.redirect_stdout(io.StringIO()):
                    w.main([*args, '--simulated-store', str(d / 'store.json')])
            cli('plan-close', '--site-file', str(d / 'site'), '--request', str(d / 'request.json'), '--out', str(d / 'plan.json'))
            run = ('run', '--plan', str(d / 'plan.json'), '--out', str(d / 'receipt.json'))
            before = (d / 'store.json').read_text()
            cli(*run)
            self.assertEqual((d / 'store.json').read_text(), before)
            cli(*run, '--apply')
            after = json.loads((d / 'store.json').read_text())
            self.assertEqual(after['unrelated'], 'kept')
            self.assertLessEqual(w.instant(after[w.PREFIX + 'newco']['expires_at']), datetime.now(timezone.utc))
            with self.assertRaises(SystemExit):
                cli(*run, '--apply')

    def test_planning_code_imports_no_network_client(self):
        tree = ast.parse(Path(w.__file__).read_text())
        names = {a.name.split('.')[0] for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
        names |= {n.module.split('.')[0] for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)}
        self.assertFalse(names & {'urllib', 'socket', 'http', 'requests', 'subprocess', 'welcome_kv'})


if __name__ == '__main__':
    unittest.main()
