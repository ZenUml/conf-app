import copy
import unittest
from test_welcome_outcomes import cohort, NOW
from welcome_outcomes import calculate
from welcome_submit import records_for

class Submission(unittest.TestCase):
    def test_valid_and_unknown_not_submitted(self):
        site = cohort(); site['coverage']['first_create_7d']['complete'] = False
        records, unknown = calculate(site, [], NOW)
        result = {'dry_run': True, 'sites': [{'site': 'example', 'records': records, 'unknown': unknown}]}
        self.assertEqual(len(records_for(result)), 1)
        bad = copy.deepcopy(result); bad['sites'][0]['records'][0]['properties']['email'] = 'synthetic'
        with self.assertRaises(ValueError): records_for(bad)
        bad = copy.deepcopy(result); bad['sites'][0]['records'].append(copy.deepcopy(records[0]))
        with self.assertRaises(ValueError): records_for(bad)

if __name__ == '__main__': unittest.main()
