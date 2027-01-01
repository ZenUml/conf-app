import json
import tempfile
import unittest
from welcome_enrollment import CHECKS, plan
from welcome_prepare import prepare
from welcome_prepare_outcomes import prepare as prepare_outcomes
from welcome_outcomes import calculate, instant

class Preparation(unittest.TestCase):
    def test_private_csv_conversion(self):
        row = dict(site='example', installation_id='fixture', installed_at='2026-01-01T00:00:00Z',
                   observed_at='2026-01-04T00:00:00Z', expires_at='2026-02-01T00:00:00Z', evidence_ref='private-audit')
        row.update({k: 'yes' for k in CHECKS})
        pilot = {'randomization_seed': 'a' * 64, 'pilot_state': {'complete': True, 'uninstall_pause_clear': True,
                 'observed_at': '2026-01-04T00:00:00Z', 'assignments': []}}
        self.assertEqual(plan(prepare([row], pilot), instant('2026-01-04T00:00:00Z'))['assignments'][0]['status'], 'proposed')
    def test_export_sample_and_same_diagram(self):
        from datetime import datetime, timezone
        def raw(event, date, **props):
            return {'event': event, 'properties': {'time': int(datetime.fromisoformat(date).replace(tzinfo=timezone.utc).timestamp()),
                    'client_domain': 'example', 'product_type': 'lite', **props}}
        with tempfile.NamedTemporaryFile(mode='w') as f:
            for row in [raw('macro_create_succeeded', '2026-01-05', user_account_id='a', custom_content_id=123, surface='editor'),
                        raw('macro_create_succeeded', '2026-01-05', user_account_id='a', custom_content_id='real', surface='editor'),
                        raw('macro_viewed', '2026-01-06', user_account_id='b', custom_content_id='real', surface='viewer')]:
                f.write(json.dumps(row) + '\n')
            f.flush()
            coverage = {'complete': True, 'from': '2026-01-01T00:00:00Z', 'until': '2026-02-01T00:00:00Z'}
            site = {'site': 'example', 'installation_id': 'fixture', 'installed_at': '2026-01-01T00:00:00Z',
                    'baseline_at': '2026-01-04T00:00:00Z', 'experiment': 'lite-welcome-v1', 'arm': 'control',
                    'sample_evidence_complete': True, 'sample_ccids': ['123'], 'export_file': f.name,
                    'coverage': {'first_create_7d': coverage, 'colleague_view_14d': coverage}}
            adapted = prepare_outcomes({'sites': [site]})['sites'][0]
            self.assertFalse(adapted['events'][0]['real_user_create'])
            records, unknown = calculate(adapted, adapted['events'], instant('2026-02-01T00:00:00Z'))
            self.assertEqual([x['properties']['welcome_converted'] for x in records], [1, 1])
            self.assertEqual(unknown, [])
            site['sample_evidence_complete'] = False
            adapted = prepare_outcomes({'sites': [site]})['sites'][0]
            self.assertEqual(len(calculate(adapted, adapted['events'], instant('2026-02-01T00:00:00Z'))[1]), 2)

if __name__ == '__main__': unittest.main()
