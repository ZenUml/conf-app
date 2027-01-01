"""A fake Cloudflare KV API. No network."""
import contextlib
import io
import json
import os
import tempfile
import unittest
import urllib.error
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path

import welcome_remote as r
import welcome_site as w
from test_welcome_site import REQUEST, approval, evidence, record


class Api:
    """Answers the three KV calls the adapter makes, and records every request."""
    def __init__(self, values):
        self.values, self.calls = dict(values), []

    def __call__(self, req, timeout=None):
        url = urllib.parse.urlparse(req.full_url)
        self.calls.append((req.get_method(), url.path.rsplit('/', 2)[-1], url.query))
        if url.path.endswith('/keys'):
            prefix = urllib.parse.parse_qs(url.query)['prefix'][0]
            body = {'success': True, 'result': [{'name': k} for k in self.values if k.startswith(prefix)]}
            return io.BytesIO(json.dumps(body).encode())
        key = urllib.parse.unquote(url.path.rsplit('/', 1)[-1])
        if req.get_method() == 'PUT':
            self.values[key] = req.data.decode()
            return io.BytesIO(b'{"success": true}')
        if key not in self.values:
            raise urllib.error.HTTPError(req.full_url, 404, 'x', {}, io.BytesIO(b'{"errors":[{"code":10009}]}'))
        return io.BytesIO(self.values[key].encode())


def now():
    return datetime.now(timezone.utc)


def live():
    return record() | {'expires_at': w.stamp(now() + timedelta(days=5))}


def seeded(**extra):
    values = {w.PREFIX + f'acme-{i}': json.dumps(live()) for i in range(6)}
    return {**values, 'PAYWALL_EXEMPTIONS': json.dumps({'vip': True}), 'other:key': 'untouched', **extra}


class Remote(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.switch = Path(self.dir.name) / 'single-writer.json'
        r.PRIVATE = Path(self.dir.name)

    def store(self, api, environment='production'):
        return r.RemoteStore(environment, opener=api, switch=self.switch, sleep=lambda s: None,
                             space='ns', auth=('acct', 'token'))

    def confirm(self, **extra):
        self.switch.write_text(json.dumps({'writer': 'cloud', 'confirmed_reference': 'synthetic', **extra}))
        os.chmod(self.switch, 0o600)

    def open_plan(self, store, site='newco'):
        at = now()
        return w.plan_open(store, evidence(at, site), approval(at, site=site), at)

    def test_production_is_locked_without_confirmation(self):
        api = Api(seeded(**{w.PREFIX + 'newco': json.dumps(live())}))
        store = self.store(api)
        plan = w.plan_close(store, 'newco', REQUEST, now())
        with self.assertRaisesRegex(w.Refused, 'locked'):
            w.run(store, plan, now(), apply=True)
        self.confirm(writer='local')
        with self.assertRaisesRegex(w.Refused, 'not the cloud'):
            w.run(store, plan, now(), apply=True)
        self.confirm(); os.chmod(self.switch, 0o644)
        with self.assertRaisesRegex(w.Refused, 'private'):
            w.run(store, plan, now(), apply=True)
        self.assertFalse([c for c in api.calls if c[0] != 'GET'])

    def test_confirmed_close_writes_one_key_only(self):
        api = Api(seeded(**{w.PREFIX + 'newco': json.dumps(live())}))
        store = self.store(api); self.confirm()
        others = {k: v for k, v in api.values.items() if k != w.PREFIX + 'newco'}
        w.run(store, w.plan_close(store, 'newco', REQUEST, now()), now(), apply=True)
        self.assertEqual([c[0] for c in api.calls if c[0] != 'GET'], ['PUT'])
        self.assertEqual({k: v for k, v in api.values.items() if k != w.PREFIX + 'newco'}, others)

    def test_only_the_approved_site_at_the_approved_time(self):
        api = Api(seeded()); store = self.store(api)
        plan = self.open_plan(store)
        past, future = w.stamp(now() - timedelta(minutes=1)), w.stamp(now() + timedelta(days=1))
        for extra, message in (({}, 'not the one approved'), ({'open_site': 'other', 'open_not_before': past}, 'not the one'),
                               ({'open_site': 'newco'}, 'time has not'), ({'open_site': 'newco', 'open_not_before': future}, 'time has not')):
            self.confirm(**extra)
            with self.assertRaisesRegex(w.Refused, message):
                w.run(store, plan, now(), apply=True)
        self.confirm(open_site='newco', open_not_before=past)
        w.run(store, plan, now(), apply=True)
        self.assertIn(w.PREFIX + 'newco', api.values)
        with self.assertRaisesRegex(w.Refused, 'ceiling 7'):
            self.open_plan(store, 'second')

    def test_exempt_or_unreadable_list_refuses_open(self):
        for raw in (json.dumps({'newco': True}), json.dumps({'*': True}), 'broken', json.dumps({'a': 1}), None):
            values = seeded(); values.pop('PAYWALL_EXEMPTIONS')
            if raw is not None:
                values['PAYWALL_EXEMPTIONS'] = raw
            with self.assertRaisesRegex(w.Refused, 'exempt'):
                self.open_plan(self.store(Api(values)))

    def test_adapter_cannot_reach_other_keys_or_widen_a_record(self):
        api = Api(seeded()); store = self.store(api); self.confirm()
        for key in ('PAYWALL_EXEMPTIONS', 'other:key', w.PREFIX + '../x'):
            with self.assertRaises(w.Refused):
                store.put(key, live())
        with self.assertRaises(w.Refused):
            store.get('other:key')
        with self.assertRaisesRegex(w.Refused, 'only be expired'):
            store.put(w.PREFIX + 'acme-0', record('control'))
        self.assertFalse([c for c in api.calls if c[0] != 'GET'])
        self.assertFalse(hasattr(store, 'delete'))

    def test_staging_only_writes_expiring_validation_records(self):
        api = Api({}); store = self.store(api, 'staging')
        with self.assertRaisesRegex(w.Refused, 'zzvalidation'):
            store.put(w.PREFIX + 'newco', live())
        store.put(w.PREFIX + 'zzvalidation-a', live())
        self.assertEqual([c[2] for c in api.calls if c[0] == 'PUT'], ['expiration_ttl=600'])

    def test_api_error_writes_nothing_and_names_no_key(self):
        def broken(req, timeout=None):
            raise urllib.error.HTTPError(req.full_url, 403, 'x', {}, io.BytesIO(b'{}'))
        with self.assertRaisesRegex(w.Refused, '^KV GET failed: HTTP 403$'):
            self.store(broken).snapshot()

    def test_command_output_is_de_identified(self):
        api = Api(seeded(**{w.PREFIX + 'secretco': json.dumps(live())}))
        d = Path(self.dir.name)
        (d / 'site').write_text('secretco'); (d / 'request.json').write_text(json.dumps(REQUEST))
        def cli(*args):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                w.main([*args, '--remote', 'production'], remote_store=lambda e: self.store(api, e))
            return out.getvalue()
        printed = (cli('status') + cli('exempt-check', '--site-file', str(d / 'site'))
                   + cli('plan-close', '--site-file', str(d / 'site'), '--request', str(d / 'request.json'), '--out', str(d / 'plan.json'))
                   + cli('run', '--plan', str(d / 'plan.json'), '--out', str(d / 'dry.json')))
        self.assertNotIn('secretco', printed); self.assertNotIn('acme', printed)
        self.assertEqual((d / 'plan.json').stat().st_mode & 0o777, 0o600)

    def test_namespaces_come_from_the_wrangler_files(self):
        self.assertNotEqual(r.namespace('production'), r.namespace('staging'))


if __name__ == '__main__':
    unittest.main()
