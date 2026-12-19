import unittest
from unittest.mock import patch
from datetime import datetime, timedelta, timezone
from welcome_kv import execute

class MemoryKV:
    def __init__(self, initial): self.values = dict(initial); self.writes = 0
    def snapshot(self): return dict(self.values)
    def put(self, key, value): self.values[key] = value; self.writes += 1
    def delete(self, key): del self.values[key]; self.writes += 1

def fixture():
    now = datetime.now(timezone.utc)
    val = {'arm': 'welcome', 'experiment': 'lite-welcome-v1', 'expires_at': (now + timedelta(days=5)).isoformat(timespec='milliseconds').replace('+00:00', 'Z')}
    return {'dry_run': True, 'as_of': now.isoformat(), 'pilot_state_observed_at': now.isoformat(),
            'uninstall_pause_clear': True, 'assignments': [{'site': 'example', 'status': 'proposed',
            'kv_key': 'welcome:pilot:v1:example', 'kv_value': val}]}

@patch('welcome_kv.reject_test_host', lambda host: None)
class KVTests(unittest.TestCase):
    def test_apply_and_rollback_memory_only(self):
        kv, plan = MemoryKV({}), fixture()
        self.assertTrue(execute(kv, plan, {}, 'apply')['dry_run'])
        self.assertEqual(kv.writes, 0)
        execute(kv, plan, {}, 'apply', True)
        self.assertEqual(kv.writes, 1)
        execute(kv, plan, {}, 'rollback', True)
        self.assertEqual(kv.values, {})
    def test_reject_noncanonical_expiry_before_any_write(self):
        for expires in ('2027-02-01T00:00:00+00:00', '2027-02-01T00:00:00.123456Z',
                        '2027-02-01T00:00:00.123+01:00', '2027-02-30T00:00:00.000Z'):
            kv, plan = MemoryKV({}), fixture()
            plan['assignments'][0]['kv_value']['expires_at'] = expires
            with self.assertRaises(ValueError): execute(kv, plan, {}, 'apply', True)
            self.assertEqual(kv.writes, 0)

    def test_changed_snapshot_and_pause_block_writes(self):
        kv, plan = MemoryKV({'welcome:pilot:v1:other': {}}), fixture()
        with self.assertRaises(RuntimeError): execute(kv, plan, {}, 'apply', True)
        self.assertEqual(kv.writes, 0)
        plan['uninstall_pause_clear'] = False
        with self.assertRaises(ValueError): execute(kv, plan, {}, 'apply', True)
        self.assertEqual(kv.writes, 0)
    def test_rollback_refuses_changed_value(self):
        kv, plan = MemoryKV({'welcome:pilot:v1:example': {'arm': 'control'}}), fixture()
        with self.assertRaises(RuntimeError): execute(kv, plan, {}, 'rollback', True)
        self.assertEqual(kv.writes, 0)

if __name__ == '__main__': unittest.main()
