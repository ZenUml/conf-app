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


class ImportResponse(unittest.TestCase):
    def test_strict_response_and_partial_failure(self):
        import contextlib, io, json, os, tempfile
        from unittest.mock import patch
        import welcome_submit
        from urllib.error import HTTPError
        records, unknown = calculate(cohort(), [], NOW)
        doc = {'dry_run': True, 'sites': [{'site': 'example', 'records': records, 'unknown': unknown}]}
        class Response(io.BytesIO):
            def __enter__(self): return self
            def __exit__(self, *args): self.close()
        with tempfile.NamedTemporaryFile(mode='w') as f:
            json.dump(doc, f); f.flush()
            with patch.object(welcome_submit, 'reject_test_host'), patch.dict(os.environ, {'MIXPANEL_TOKEN': 'synthetic'}), \
                 patch('sys.argv', ['welcome_submit.py', f.name, '--apply']), \
                 patch('sys.stdout', io.StringIO()), patch('sys.stderr', io.StringIO()), \
                 patch('urllib.request.urlopen', return_value=Response(b'{"code":200,"num_records_imported":2}')) as urlopen:
                welcome_submit.main()
                self.assertIn('strict=1', urlopen.call_args.args[0].full_url)
            failure = HTTPError('https://example.invalid', 400, 'bad', {}, io.BytesIO(b'{"code":400,"num_records_imported":1,"failed_records":[{"index":1}]}'))
            with patch.object(welcome_submit, 'reject_test_host'), patch.dict(os.environ, {'MIXPANEL_TOKEN': 'synthetic'}), \
                 patch('sys.argv', ['welcome_submit.py', f.name, '--apply']), patch('sys.stdout', io.StringIO()), \
                 patch('urllib.request.urlopen', side_effect=failure):
                with self.assertRaisesRegex(RuntimeError, 'failed_records'): welcome_submit.main()

if __name__ == '__main__': unittest.main()
