from datetime import datetime
import unittest

from sample_page_readout import readout

START = '2026-01-01T00:00:00Z'
CUTOFF = '2026-01-10T00:00:00Z'
CREATED = 1767312000  # 2026-01-02 UTC
VIEWED = CREATED + 60
MANIFEST = {
    'from': START,
    'cutoff': CUTOFF,
    'window_days': 7,
    'products': ['lite', 'diagramly'],
    'site_domains': {'site-a': 'example.atlassian.net', 'site-b': 'other.atlassian.net'},
    'viewer_coverage': {'from': START, 'until': CUTOFF},
}


def event(name, **properties):
    return {'event': name, 'properties': properties}


def creation(**overrides):
    properties = {'time': CREATED, 'cloud_id': 'site-a', 'page_id': '123', 'product_type': 'lite'}
    return event('sample_page_created', **(properties | overrides))


def viewer(**overrides):
    properties = {'time': VIEWED, 'client_domain': 'example', 'page_id': 123,
                  'surface': 'viewer', 'user_account_id': 'fictional-account'}
    return event('macro_viewed', **(properties | overrides))


class SamplePageReadoutTest(unittest.TestCase):
    def test_join_requires_site_and_excludes_backend(self):
        cross_site = viewer(client_domain='other')
        backend = event('macro_export_failed', source='forge_export', cloud_id='site-a',
                        page_id='123', time=VIEWED)
        result = readout(MANIFEST, [creation()], [cross_site, backend])
        self.assertEqual(result['events']['page_id_hits'], 2)
        self.assertEqual(result['events']['site_page_hits'], 1)
        self.assertEqual(result['events']['backend_exports'], 1)
        self.assertEqual(result['pages'], {'zero_observed': 1})

    def test_viewer_joins_via_domain_and_normalizes_page_type(self):
        result = readout(MANIFEST, [creation()], [viewer(), viewer(surface='editor')])
        self.assertEqual(result['events']['qualified_view_rows'], 1)
        self.assertEqual(result['pages'], {'observed_use': 1})

    def test_absence_unknown_and_observed_zero_have_separate_states(self):
        self.assertEqual(readout(MANIFEST, [], [])['cohort']['status'], 'unknown')
        empty = MANIFEST | {'cohort_complete': True}
        self.assertEqual(readout(empty, [], [])['cohort']['status'], 'no_sample')
        incomplete = MANIFEST | {'viewer_coverage': None}
        self.assertEqual(readout(incomplete, [creation()], [])['pages'], {'unknown': 1})
        self.assertEqual(readout(MANIFEST, [creation()], [])['pages'], {'zero_observed': 1})
        unmapped = MANIFEST | {'site_domains': {}}
        self.assertEqual(readout(unmapped, [creation()], [])['pages'], {'unknown': 1})
        self.assertEqual(readout(MANIFEST, [creation(time=CREATED + 6 * 86400)], [])['pages'],
                         {'unknown': 1})

    def test_relevant_missing_identity_or_page_does_not_become_zero(self):
        for row in (viewer(page_id=None), viewer(user_account_id='unknown'), viewer(surface=None),
                    viewer(client_domain=None), viewer(cloud_id='site-b')):
            with self.subTest(row=row):
                self.assertEqual(readout(MANIFEST, [creation()], [row])['pages'], {'unknown': 1})

    def test_cutoff_and_ingestion_boundaries(self):
        cutoff = int(datetime.fromisoformat(CUTOFF.replace("Z", "+00:00")).timestamp())
        stale = viewer(time=CREATED - 1)
        late = viewer(mp_processing_time_ms=cutoff * 1000)
        at_window_end = viewer(time=CREATED + 7 * 86400)
        at_cutoff = creation(time=cutoff, page_id='789')
        result = readout(MANIFEST, [creation(), at_cutoff], [stale, late, at_window_end])
        self.assertEqual(result['cohort']['by_product'], {'lite': 1})
        self.assertEqual(result['pages'], {'zero_observed': 1})

    def test_duplicate_creates_use_joint_key_and_missing_insert_ids_are_kept(self):
        another_site = creation(cloud_id='site-b')
        first = viewer(**{'$insert_id': 'one'})
        result = readout(MANIFEST, [creation(), creation(), another_site],
                         [first, first, viewer(), viewer()])
        self.assertEqual(result['cohort']['by_product'], {'lite': 2})
        self.assertEqual(result['events']['qualified_view_rows'], 3)
        self.assertEqual(result['pages'], {'observed_use': 1, 'zero_observed': 1})

    def test_unkeyed_creates_and_conflicting_product_are_visible(self):
        result = readout(MANIFEST, [creation(cloud_id=None),
                                    creation(), creation(product_type='diagramly')], [])
        self.assertEqual(result['cohort']['unkeyed_creation_rows'], 1)
        self.assertEqual(result['cohort']['conflicting_keys'], 1)
        self.assertEqual(result['pages'], {'unknown': 1})


if __name__ == '__main__':
    unittest.main()
