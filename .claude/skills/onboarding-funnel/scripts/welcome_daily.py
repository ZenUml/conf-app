#!/usr/bin/env python3
"""Daily welcome dialog reading. Read-only. Prints de-identified counts only.

Fetches a fresh Mixpanel Raw Export into a new private run folder. "New version" = the
event's app_commit contains FIX; "new install" = Lite licence start on or after NEW_SINCE.
Exit 2 when something needs a person now (see `alerts`), 0 otherwise.
"""
import collections as C
import datetime as dt
import gzip
import json
import os
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path

FIX = '8d4de3fd57d0401967c403c2431ea3a92a3d217e'  # merge commit of PR #1686
NEW_SINCE = '2026-12-01'
FROM = '2026-12-21'
TARGET = 300
TIMEOUT_LIMIT = 0.05
INSTALL_MAX_AGE = dt.timedelta(hours=36)
EVENTS = ('welcome_shown', 'welcome_skipped', 'welcome_dismissed', 'welcome_gallery_clicked')
INTERNAL = re.compile(r'zenuml|whimet|diagramly|z4c|d4c-forge|async-prd|zicjin|danshuitaihejie|lite-stg|full-stg|dia-stg|'
                      r'lite-dev|lite-prod|mtwtf|nextrelease-sbx|bug-?bounty|bugcrowd|hackerone|security-?research', re.I)
UTC = dt.timezone.utc


def bare(site):
    return (site or '').lower().removesuffix('.atlassian.net')


def dedupe(lines):
    seen, events = set(), []
    for line in lines:
        if line.strip():
            row = json.loads(line)
            p = row['properties']
            key = p.get('$insert_id') or (row['event'], p.get('time'), p.get('distinct_id'))
            if key not in seen:
                seen.add(key)
                events.append((row['event'], p))
    return events


def occurred(p):
    ms = p.get('welcome_skip_occurred_at_ms')
    return ms / 1000 if ms else p['time']


def summarize(events, starts, is_new_version, installed, cut):
    """events: (name, properties); starts: site -> licence start; installed: set of sites or None if unknown."""
    events = sorted(events, key=lambda e: occurred(e[1]))
    rows = [(n, p, bare(p.get('client_domain'))) for n, p in events
            if str(p.get('environment_type') or 'production').lower() == 'production'
            and not INTERNAL.search(bare(p.get('client_domain')))]
    who = lambda p, s: (s, p.get('user_account_id') or p.get('distinct_id'))
    kind = lambda s: 'unknown' if s not in starts else 'new' if starts[s] >= NEW_SINCE else 'old'
    out, exposed = {}, set()
    for segment in ('new', 'old', 'unknown'):
        shown, clicked, created, timeouts, everyone = {}, set(), set(), set(), set()
        skips = C.defaultdict(set)
        for name, p, site in rows:
            if kind(site) != segment or not name.startswith('welcome_') or not is_new_version(p.get('app_commit')):
                continue
            if p.get('welcome_arm') not in (None, 'welcome'):
                continue
            person = who(p, site)
            if name == 'welcome_shown':
                shown.setdefault(person, occurred(p))
                everyone.add(person)
                exposed.add(site)
            elif name == 'welcome_gallery_clicked':
                clicked.add(person)
            elif name == 'welcome_skipped':
                reason = str(p.get('reason'))
                skips[reason].add(person)
                everyone.add(person)
                if 'timeout' in reason:
                    timeouts.add(person)
        for name, p, site in rows:
            person = who(p, site)
            if name == 'macro_create_succeeded' and p.get('surface') == 'editor' and p.get('product_type') == 'lite' \
                    and person in shown and p['time'] > shown[person]:
                created.add(person)
        day = cut - 86400
        recent = [p for n, p, s in rows if n in ('welcome_shown', 'welcome_skipped') and kind(s) == segment
                  and occurred(p) > day and is_new_version(p.get('app_commit'))]
        recent_people = {who(p, bare(p.get('client_domain'))) for p in recent}
        recent_timeout = {who(p, bare(p.get('client_domain'))) for p in recent if 'timeout' in str(p.get('reason'))}
        out[segment] = {
            'shown': len(shown), 'gallery_clicked': len(clicked & set(shown)), 'created_after': len(created),
            'shown_or_skipped': len(everyone), 'timeout_people': len(timeouts),
            'timeout_never_shown': len(timeouts - set(shown)),
            'last_24h': {'people': len(recent_people), 'timeout_people': len(recent_timeout)},
            'skips': {r: len(v) for r, v in sorted(skips.items())}}
    alerts = []
    if installed is None:
        alerts.append('uninstall status unknown: no current complete Lite install list')
    elif exposed - installed:
        alerts.append(f'{len(exposed - installed)} site(s) that showed the welcome are not in the Lite install list')
    for segment in ('new', 'old'):
        last = out[segment]['last_24h']
        if last['people'] and last['timeout_people'] / last['people'] > TIMEOUT_LIMIT:
            alerts.append(f"{segment}: timeouts {last['timeout_people']}/{last['people']} people in 24h, above 5%")
    if out['unknown']['shown']:
        alerts.append('welcome shown on a site with no licence record')
    return {'as_of': dt.datetime.fromtimestamp(cut, UTC).isoformat(timespec='seconds'), 'target': TARGET,
            'remaining_to_target': max(0, TARGET - out['new']['shown']), 'exposed_sites': len(exposed),
            'segments': out, 'complaints': 'unknown: no de-identified per-site signal', 'alerts': alerts}


def install_list(folder, now):
    """Sites in the newest complete Lite install list, or None when it is old or incomplete."""
    files = sorted(Path(folder).glob('lite-*.json.gz'))
    if not files:
        return None
    with gzip.open(files[-1]) as f:
        data = json.load(f)
    if data.get('read_status') != 'ok' or now - dt.datetime.fromisoformat(data['queried_at']) > INSTALL_MAX_AGE \
            or len(data['rows']) != data['total_count']:
        return None
    return {bare(r['site']) for r in data['rows'] if r['environment'] == 'production'}


def main():
    os.umask(0o077)
    repo = Path(os.environ.get('CONF_APP_REPO', Path.home() / 'team-projects/conf-app'))
    state = Path.home() / '.local/state/conf-app-checks'
    for line in (repo / '.env.mixpanel').read_text().splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            k, v = line.strip().split('=', 1)
            os.environ.setdefault(k.removeprefix('export ').strip(), v.strip().strip('"\''))
    sys.path[:0] = [str(repo / '.claude/skills/mixpanel/scripts'), str(repo / '.claude/skills/marketplace/scripts')]
    import mp_query
    import mp_report
    now = dt.datetime.now(UTC)
    run = state / 'welcome-130/runs' / now.strftime('%Y%m%dT%H%M%SZ')
    run.mkdir(parents=True)
    header, extra = mp_query.request_auth()

    def export(events, where=None):
        query = {'from_date': FROM, 'to_date': now.date().isoformat(), 'event': json.dumps(events), **extra}
        if where:
            query['where'] = where
        req = urllib.request.Request('https://data.mixpanel.com/api/2.0/export?' + urllib.parse.urlencode(query),
                                     headers={'Authorization': header})
        with urllib.request.urlopen(req, timeout=600) as response:
            return response.read().decode().splitlines()

    lines = export(list(EVENTS))
    sites = sorted({p.get('client_domain') for _, p in dedupe(lines)} - {None})
    if sites:  # an empty filter would export every tenant's creates
        lines += export(['macro_create_succeeded'], ' or '.join(f'properties["client_domain"] == {json.dumps(s)}' for s in sites))
    (run / 'raw.jsonl').write_text('\n'.join(lines))
    auth = mp_report._auth_header(*mp_report.load_creds(str(repo / '.env.forge.local')))
    starts = {}
    for licence in mp_report.export('licenses', auth, addon='com.zenuml.confluence-addon-lite'):
        site = bare(licence.get('cloudSiteHostname') or licence.get('hostname'))
        day = (licence.get('maintenanceStartDate') or '')[:10]
        if site and day:
            starts[site] = min(day, starts.get(site, day))
    seen = {}

    def is_new_version(commit):
        if commit not in seen:
            code = subprocess.run(['git', '-C', str(repo), 'merge-base', '--is-ancestor', FIX, commit or 'none'],
                                  capture_output=True).returncode
            seen[commit] = code == 0
            if code not in (0, 1):
                seen['?'] = True
        return seen[commit]

    events = dedupe(lines)
    result = summarize(events, starts, is_new_version, install_list(state / 'forge-installs', now), now.timestamp())
    if seen.get('?'):
        result['alerts'].append('some builds are unknown to this checkout: fetch it and rerun')
    (run / 'summary.json').write_text(json.dumps(result, indent=1))
    print(json.dumps(result, indent=1))
    sys.exit(2 if result['alerts'] else 0)


if __name__ == '__main__':
    main()
