"""Offline checks for the onboarding funnel rules. No credentials or network."""
import importlib.util
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

spec = importlib.util.spec_from_file_location('onboarding_funnel', Path(__file__).with_name('onboarding_funnel.py'))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

T0 = datetime(2026, 10, 30, 13, tzinfo=timezone.utc)
NOW = T0 + timedelta(days=60)


def ev(day, event, user, ccid=None, surface=None, hours=0):
    return {'event': event, 'time': T0 + timedelta(days=day, hours=hours),
            'user': user, 'ccid': ccid, 'surface': surface}


def view(day, user, ccid, hours=0):
    return ev(day, 'macro_viewed', user, ccid, 'viewer', hours)


class SameDiagramNode5(unittest.TestCase):
    def test_colleague_views_the_creators_diagram(self):
        f = mod.site_funnel(T0, [ev(0, 'macro_create_succeeded', 'A', 'd1'), view(2, 'B', 'd1')], NOW)
        self.assertTrue(f['node5'])
        self.assertTrue(f['node5_tenant'])

    def test_colleague_views_only_an_older_diagram(self):
        # B saw a diagram nobody created in the window: tenant rule says yes, same-diagram says no.
        f = mod.site_funnel(T0, [ev(0, 'macro_create_succeeded', 'A', 'd1'), view(2, 'B', 'old')], NOW)
        self.assertTrue(f['node5_tenant'])
        self.assertFalse(f['node5'])

    def test_creator_viewing_own_diagram_does_not_count(self):
        f = mod.site_funnel(T0, [ev(0, 'macro_create_succeeded', 'A', 'd1'), view(1, 'A', 'd1')], NOW)
        self.assertFalse(f['node5'])

    def test_second_creator_seeing_first_creators_diagram_counts(self):
        f = mod.site_funnel(T0, [ev(0, 'macro_create_succeeded', 'A', 'd1'),
                                 ev(1, 'macro_create_succeeded', 'B', 'd2'), view(1, 'B', 'd1', 1)], NOW)
        self.assertTrue(f['node5'])

    def test_view_before_create_or_after_day_14_does_not_count(self):
        f = mod.site_funnel(T0, [view(0, 'B', 'd1'), ev(0, 'macro_create_succeeded', 'A', 'd1', hours=2),
                                 view(14, 'C', 'd1', 1)], NOW)
        self.assertFalse(f['node5'])

    def test_unknown_user_is_not_someone_else(self):
        f = mod.site_funnel(T0, [ev(0, 'macro_create_succeeded', 'A', 'd1'),
                                 view(1, 'unknown_user_account_id', 'd1')], NOW)
        self.assertFalse(f['node5'])

    def test_editor_surface_view_does_not_count(self):
        f = mod.site_funnel(T0, [ev(0, 'macro_create_succeeded', 'A', 'd1'),
                                 ev(1, 'macro_viewed', 'B', 'd1', 'editor')], NOW)
        self.assertFalse(f['node5'])


class Node6AndWindows(unittest.TestCase):
    base = [ev(0, 'macro_create_succeeded', 'A', 'd1'), view(5, 'B', 'd1')]

    def test_author_returns_after_seven_days(self):
        f = mod.site_funnel(T0, self.base + [ev(9, 'macro_save_succeeded', 'A', 'd1')], NOW)
        self.assertTrue(f['node6'])
        self.assertEqual(mod.stop_node(f), 6)

    def test_no_return_stops_at_node5(self):
        f = mod.site_funnel(T0, self.base + [ev(3, 'macro_save_succeeded', 'A', 'd1')], NOW)
        self.assertFalse(f['node6'])
        self.assertEqual(mod.stop_node(f), 5)

    def test_second_author_within_30_days(self):
        f = mod.site_funnel(T0, self.base + [ev(20, 'macro_save_succeeded', 'B', 'd1')], NOW)
        self.assertTrue(f['node6'])

    def test_open_window_is_unknown_not_false(self):
        f = mod.site_funnel(T0, self.base, T0 + timedelta(days=10))
        self.assertTrue(f['node5'])
        self.assertIsNone(f['node6'])
        f = mod.site_funnel(T0, [], T0 + timedelta(days=3))
        self.assertIsNone(f['node3'])

    def test_node2_unknown_before_d1_retention(self):
        f = mod.site_funnel(T0, [], NOW, first_seen=[], first_seen_from=T0 + timedelta(hours=1))
        self.assertIsNone(f['node2'])
        f = mod.site_funnel(T0, [], NOW, first_seen=[T0 + timedelta(days=1)], first_seen_from=T0)
        self.assertTrue(f['node2'])
        self.assertEqual(mod.stop_node(f), 2)


class CohortRules(unittest.TestCase):
    def test_exclusions(self):
        self.assertEqual(mod.exclusion('acme-review-zenuml', T0, None), 'internal')
        self.assertEqual(mod.exclusion('acme-sandbox', T0, None), 'test_like_name')
        self.assertEqual(mod.exclusion('bugbounty-x-2026', T0, None), 'test_like_name')
        self.assertIsNone(mod.exclusion('contestant', T0, None))
        self.assertTrue(mod.exclusion('acme', T0, T0 - timedelta(days=31)).startswith('pre_existing'))
        self.assertIsNone(mod.exclusion('acme', T0, T0 - timedelta(days=29)))

    def test_site_with_two_products_counts_once_at_earliest_start(self):
        rows = mod.dedupe_sites([
            {'site': 'acme', 'product': 'full', 'license_date': '2026-11-02'},
            {'site': 'acme', 'product': 'lite', 'license_date': '2026-10-30'},
            {'site': 'other', 'product': 'lite', 'license_date': '2026-10-31'}])
        self.assertEqual(len(rows), 2)
        acme = next(r for r in rows if r['site'] == 'acme')
        self.assertEqual((acme['product'], acme['license_date'], acme['also']), ('lite', '2026-10-30', ['full']))

    def test_backend_macro_events_are_not_a_touch(self):
        f = mod.site_funnel(T0, [ev(1, 'macro_export_succeeded', 'A'), ev(1, 'macro_icon_requested', 'A')], NOW)
        self.assertFalse(f['node3'])
        f = mod.site_funnel(T0, [ev(1, 'macro_edit_started', 'A')], NOW)
        self.assertTrue(f['node3'])

    def test_t0_is_melbourne_midnight(self):
        self.assertEqual(mod.t0_of('2026-10-31', 'Australia/Melbourne'), T0)

    def test_cohort_keys(self):
        self.assertEqual(mod.cohort_key('2026-10-30', 'week'), 'week of 2026-10-26')
        self.assertEqual(mod.cohort_key('2026-10-30', 'month'), '2026-10')


if __name__ == '__main__':
    unittest.main()
