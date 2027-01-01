#!/usr/bin/env python3
"""Workers KV adapter for welcome_site.py, limited in code to what that tool needs.

Reads and writes `welcome:pilot:v1:*`; reads `PAYWALL_EXEMPTIONS`. It has no delete.
The API token it uses can do more than this; the limit is this file, not the token.

Production writes need the private single-writer file (SWITCH). Whoever coordinates the
handover writes it after the other writer has stopped. Without it every production write
is refused. Staging writes are limited to `zzvalidation-` records, which expire by themselves.

KV has no compare-and-swap: the file lock only serializes this machine, so there must be
one writer.
"""
import fcntl
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager
from pathlib import Path

from welcome_site import PREFIX, Refused
from welcome_outcomes import instant

ROOT = Path(__file__).resolve().parents[4]
PRIVATE = Path.home() / '.local/state/conf-app-checks/welcome-130'
SWITCH = PRIVATE / 'single-writer.json'
ENV_FILE = Path.home() / '.config/conf-app/cloudflare.env'
EXEMPTIONS = 'PAYWALL_EXEMPTIONS'
KEY = re.compile(re.escape(PREFIX) + r'[a-z0-9-]{1,63}')
STAGING_KEY = re.compile(re.escape(PREFIX) + r'zzvalidation-[a-z0-9-]{1,40}')
STAGING_TTL = 600


def credentials(path=ENV_FILE):
    env = {}
    if Path(path).exists():
        for line in Path(path).read_text().splitlines():
            if '=' in line and not line.lstrip().startswith('#'):
                name, value = line.split('=', 1)
                env[name.strip().removeprefix('export ')] = value.strip().strip('\'"')
    for name in ('CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'):
        env[name] = os.environ.get(name) or env.get(name)
        if not env[name]:
            raise Refused(f'{name} is not set')
    return env['CLOUDFLARE_ACCOUNT_ID'], env['CLOUDFLARE_API_TOKEN']


def namespace(environment, root=ROOT):
    """The production KV_FEATURE_FLAGS id of that environment's wrangler file."""
    name = {'production': 'wrangler-prod.toml', 'staging': 'wrangler-stg.toml'}[environment]
    import tomllib
    with open(root / name, 'rb') as f:
        config = tomllib.load(f)
    spaces = config['env']['production']['kv_namespaces']
    return next(s['id'] for s in spaces if s['binding'] == 'KV_FEATURE_FLAGS')


class RemoteStore:
    def __init__(self, environment, opener=urllib.request.urlopen, switch=SWITCH, sleep=time.sleep,
                 space=None, auth=None):
        account, self.token = auth or credentials()
        self.environment = environment
        self.switch, self.opener, self.sleep = Path(switch), opener, sleep
        self.url = (f'https://api.cloudflare.com/client/v4/accounts/{account}'
                    f'/storage/kv/namespaces/{space or namespace(environment)}')

    def request(self, path, method='GET', data=None):
        req = urllib.request.Request(self.url + path, data=data, method=method,
                                     headers={'Authorization': 'Bearer ' + self.token})
        try:
            with self.opener(req, timeout=30) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            try:
                codes = [e.get('code') for e in json.load(error).get('errors', [])]
            except (ValueError, AttributeError):
                codes = []
            if error.code == 404 and 10009 in codes and method == 'GET':  # key not found
                return None
            raise Refused(f'KV {method} failed: HTTP {error.code}') from None
        except urllib.error.URLError:
            raise Refused(f'KV {method} failed: network') from None

    def value(self, key):
        raw = self.request('/values/' + urllib.parse.quote(key, safe=''))
        return None if raw is None else raw.decode()

    def get(self, key):
        if not KEY.fullmatch(key):
            raise Refused('key outside the welcome pilot')
        raw = self.value(key)
        return None if raw is None else json.loads(raw)

    def exemptions(self):
        return self.value(EXEMPTIONS)

    def snapshot(self):
        cursor, found = '', {}
        while True:
            query = urllib.parse.urlencode({'prefix': PREFIX, 'limit': 1000, **({'cursor': cursor} if cursor else {})})
            page = json.loads(self.request('/keys?' + query))
            if page.get('success') is not True:
                raise Refused('KV list failed')
            for item in page['result']:
                value = self.get(item['name'])
                if value is None:
                    raise Refused('ledger changed while reading')
                found[item['name']] = value
            if len(found) > 1000:
                raise Refused('ledger exceeds bound')
            cursor = (page.get('result_info') or {}).get('cursor') or ''
            if not cursor:
                return found

    def allow_write(self, key, value):
        if not KEY.fullmatch(key):
            raise Refused('key outside the welcome pilot')
        if self.environment == 'staging':
            if not STAGING_KEY.fullmatch(key):
                raise Refused('staging writes are limited to zzvalidation- records')
            return
        if not self.switch.exists():
            raise Refused('production writes are locked: no single-writer confirmation')
        if self.switch.stat().st_mode & 0o077:
            raise Refused('single-writer file must be private (0600)')
        switch = json.loads(self.switch.read_text())
        if switch.get('writer') != 'cloud' or not switch.get('confirmed_reference'):
            raise Refused('the single writer is not the cloud')
        current = self.get(key)
        if current is None:  # opening: only the approved site, not before the approved time
            site = switch.get('open_site')
            if not site or PREFIX + site.removesuffix('.atlassian.net') != key:
                raise Refused('this site is not the one approved for opening')
            if not switch.get('open_not_before') or instant(switch['open_not_before']).timestamp() > time.time():
                raise Refused('the approved opening time has not arrived')
            if value.get('arm') != 'welcome':
                raise Refused('the approval is for a welcome opening')
        elif {**current, 'expires_at': value['expires_at']} != value or instant(value['expires_at']).timestamp() > time.time() + 60:
            raise Refused('an existing record may only be expired')

    def put(self, key, value):
        self.allow_write(key, value)
        suffix = f'?expiration_ttl={STAGING_TTL}' if self.environment == 'staging' else ''
        answer = json.loads(self.request('/values/' + urllib.parse.quote(key, safe='') + suffix, 'PUT',
                                         json.dumps(value).encode()))
        if answer.get('success') is not True:
            raise Refused('KV write failed; state unknown')
        for _ in range(12):  # reads can lag a write
            if self.get(key) == value:
                return
            self.sleep(10)

    @contextmanager
    def lock(self):
        PRIVATE.mkdir(parents=True, exist_ok=True, mode=0o700)
        with open(PRIVATE / f'{self.environment}.lock', 'w') as f:
            fcntl.flock(f, fcntl.LOCK_EX)
            yield
