import datetime as dt
import gzip
import json
import tempfile
import unittest
from pathlib import Path

import welcome_daily as d

CUT = 1_800_000_000


def ev(name, site, user, at=CUT - 100, **p):
    return name, {'client_domain': site, 'user_account_id': user, 'time': at, 'app_commit': 'new', **p}


STARTS = {'fresh': '2026-12-10', 'veteran': '2026-04-01'}
NEW = lambda commit: commit == 'new'


class Daily(unittest.TestCase):
    def test_people_versions_segments_and_creates(self):
        events = [ev('welcome_shown', 'fresh', 'a'), ev('welcome_shown', 'fresh', 'a'), ev('welcome_shown', 'veteran', 'b'),
                  ev('welcome_shown', 'fresh', 'old-build', app_commit='old'), ev('welcome_shown', 'fresh', 'c', welcome_arm='control'),
                  ev('welcome_shown', 'lite-stg', 'x'), ev('welcome_gallery_clicked', 'fresh', 'a'),
                  ev('macro_create_succeeded', 'fresh', 'a', at=CUT - 50, surface='editor', product_type='lite')]
        result = d.summarize(events, STARTS, NEW, {'fresh', 'veteran'}, CUT)
        new = result['segments']['new']
        self.assertEqual((new['shown'], new['gallery_clicked'], new['created_after']), (1, 1, 1))
        self.assertEqual(result['segments']['old']['shown'], 1)
        self.assertEqual(result['remaining_to_target'], 299)
        self.assertEqual(result['alerts'], [])
        self.assertNotIn('fresh', json.dumps(result).replace('"', ' ').split())

    def test_timeout_is_dated_when_it_happened(self):
        late = ev('welcome_skipped', 'fresh', 'a', reason='pilot_verification_timeout',
                  welcome_skip_occurred_at_ms=(CUT - 3 * 86400) * 1000)
        result = d.summarize([late], STARTS, NEW, {'fresh'}, CUT)
        self.assertEqual(result['segments']['new']['timeout_never_shown'], 1)
        self.assertEqual(result['alerts'], [])
        today = ev('welcome_skipped', 'fresh', 'b', reason='claim_timeout')
        self.assertIn('above 5%', d.summarize([today], STARTS, NEW, {'fresh'}, CUT)['alerts'][0])

    def test_uninstall_missing_or_unknown_alerts(self):
        events = [ev('welcome_shown', 'fresh', 'a')]
        self.assertIn('not in the Lite install list', d.summarize(events, STARTS, NEW, set(), CUT)['alerts'][0])
        self.assertIn('unknown', d.summarize(events, STARTS, NEW, None, CUT)['alerts'][0])

    def test_install_list_must_be_recent_and_complete(self):
        now = dt.datetime(2027, 1, 2, tzinfo=dt.timezone.utc)
        row = {'site': 'a.atlassian.net', 'environment': 'production'}
        for queried, status, total, expected in (('2027-01-01T12:00:00+00:00', 'ok', 1, {'a'}),
                                                  ('2026-12-30T00:00:00+00:00', 'ok', 1, None),
                                                  ('2027-01-01T12:00:00+00:00', 'failed', 1, None),
                                                  ('2027-01-01T12:00:00+00:00', 'ok', 2, None)):
            with tempfile.TemporaryDirectory() as folder:
                with gzip.open(Path(folder) / 'lite-20270101.json.gz', 'wt') as f:
                    json.dump({'queried_at': queried, 'read_status': status, 'total_count': total, 'rows': [row]}, f)
                self.assertEqual(d.install_list(folder, now), expected)


if __name__ == '__main__':
    unittest.main()
