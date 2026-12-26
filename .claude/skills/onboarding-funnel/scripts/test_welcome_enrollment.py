import unittest
from datetime import datetime, timezone
from welcome_enrollment import CHECKS, plan

NOW = datetime(2026, 1, 4, tzinfo=timezone.utc)

def data():
    return {'randomization_seed': 'a' * 64,
            'pilot_state': {'complete': True, 'uninstall_pause_clear': True,
                            'observed_at': NOW.isoformat(), 'assignments': []},
            'candidates': [{'site': 'example', 'installation_id': 'synthetic',
                            'installed_at': '2026-01-01T00:00:00Z',
                            'expires_at': '2026-02-01T00:00:00Z', 'observed_at': NOW.isoformat(),
                            'checks': {c: {'passed': True, 'source': 'synthetic'} for c in CHECKS}}]}

class Enrollment(unittest.TestCase):
    def test_reproducible_and_kv_shape(self):
        result = plan(data(), NOW)
        self.assertEqual(result, plan(data(), NOW))
        self.assertEqual(result['assignments'][0]['kv_key'], 'welcome:pilot:v1:example')
        self.assertEqual(result['assignments'][0]['status'], 'proposed')
    def test_expiry_normalizes_offset_and_microseconds(self):
        value = data()
        value['candidates'][0]['expires_at'] = '2026-02-01T05:30:00.123987+05:30'
        self.assertEqual(plan(value, NOW)['assignments'][0]['kv_value']['expires_at'],
                         '2026-02-01T00:00:00.123Z')

    def test_unknown_and_pause_fail_closed(self):
        value = data(); del value['candidates'][0]['checks']['not_old_experiment']
        self.assertEqual(plan(value, NOW)['assignments'][0]['status'], 'ineligible_or_unknown')
        value['pilot_state']['uninstall_pause_clear'] = False
        with self.assertRaises(ValueError): plan(value, NOW)
    def test_existing_never_reassigned(self):
        value = data(); value['pilot_state']['assignments'] = [{'site': 'example', 'arm': 'control'}]
        self.assertEqual(plan(value, NOW)['assignments'][0]['arm'], 'control')
        self.assertEqual(plan(value, NOW)['assignments'][0]['status'], 'already_assigned')
    def test_cap_blocks_welcome(self):
        value = data(); value['pilot_state']['assignments'] = [{'site': 'old'+str(i), 'arm': 'welcome'} for i in range(3)]
        result = plan(value, NOW)['assignments'][0]
        self.assertIn(result['status'], ('pilot_cap_reached', 'proposed'))
        if result['status'] == 'proposed': self.assertEqual(result['kv_value']['arm'], 'control')

if __name__ == '__main__': unittest.main()
