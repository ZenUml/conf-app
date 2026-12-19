import unittest
from datetime import datetime, timezone
from welcome_outcomes import calculate

NOW = datetime(2026, 2, 1, tzinfo=timezone.utc)

def cohort():
    coverage = {'complete': True, 'from': '2026-01-01T00:00:00Z', 'until': '2026-02-01T00:00:00Z'}
    return {'site': 'example', 'experiment': 'lite-welcome-v1', 'arm': 'control',
            'installation_id': 'synthetic-install', 'installed_at': '2026-01-01T00:00:00Z',
            'baseline_at': '2026-01-04T00:00:00Z',
            'coverage': {'first_create_7d': dict(coverage), 'colleague_view_14d': dict(coverage)}}

def event(kind, time, user='a', ccid='diagram', **extra):
    return {'event': kind, 'time': time, 'user_account_id': user, 'ccid': ccid, **extra}

class Outcomes(unittest.TestCase):
    def test_empty_and_maturity(self):
        results, unknown = calculate(cohort(), [], NOW)
        self.assertEqual([r['properties']['welcome_converted'] for r in results], [0, 0])
        self.assertEqual(unknown, [])
        self.assertEqual(len(calculate(cohort(), [], datetime(2026, 1, 5, tzinfo=timezone.utc))[1]), 2)

    def test_same_diagram_different_person(self):
        events = [event('macro_create_succeeded', '2026-01-05T00:00:00Z', real_user_create=True),
                  event('macro_viewed', '2026-01-06T00:00:00Z', user='b', surface='viewer')]
        results, _ = calculate(cohort(), events, NOW)
        self.assertEqual([r['properties']['welcome_converted'] for r in results], [1, 1])
        events[1]['user_account_id'] = 'a'
        self.assertEqual(calculate(cohort(), events, NOW)[0][1]['properties']['welcome_converted'], 0)

    def test_missing_data_and_viewer_writeback(self):
        create = event('macro_create_succeeded', '2026-01-05T00:00:00Z', surface='viewer')
        self.assertEqual(calculate(cohort(), [create], NOW)[0][0]['properties']['welcome_converted'], 0)
        create['surface'] = 'editor'
        self.assertEqual(len(calculate(cohort(), [create], NOW)[1]), 2)
        site = cohort(); site['coverage']['colleague_view_14d']['complete'] = False
        self.assertEqual(calculate(site, [], NOW)[1][0]['reason'], 'incomplete_export')

    def test_identity_stable_and_site_scoped(self):
        records, _ = calculate(cohort(), [], NOW)
        self.assertEqual(records[0]['properties']['distinct_id'], 'site:example.atlassian.net')
        self.assertEqual(records[0]['properties']['client_domain'], 'example')
        self.assertEqual(records, calculate(cohort(), [], NOW)[0])
        self.assertNotEqual(records[0]['properties']['$insert_id'], records[1]['properties']['$insert_id'])

if __name__ == '__main__':
    unittest.main()
