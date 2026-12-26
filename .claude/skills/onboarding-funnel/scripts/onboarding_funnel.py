#!/usr/bin/env python3
"""New-customer onboarding funnel, nodes 1-6 per license-start cohort.

Read-only. Joins three sources:
  Marketplace licenses (maintenanceStartDate = T0)  -> cohort, node 1
  D1 (install history, app_first_seen)               -> exclusions, node 2
  Mixpanel raw Export API (service account)          -> nodes 3-6

Node 5 is a same-diagram rule: someone other than the creator of a diagram
opens that diagram (same client_domain + custom_content_id) on a viewer
surface after it was created. The old tenant-level rule is printed beside it
as node5_tenant (an upper bound).

Definitions: https://claude.ai/artifact/JKFzQzuunEAmkiw3PAzukV
"""
import argparse
import importlib.util
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

SKILLS_DIR = Path(__file__).resolve().parent.parent.parent
REPO_ROOT = SKILLS_DIR.parent.parent
CACHE_DIR = Path(os.environ.get('ONBOARDING_FUNNEL_CACHE',
                                Path.home() / '.cache' / 'conf-app' / 'onboarding-funnel'))
D1_CONFIG = Path(os.environ.get('CONF_APP_D1_READONLY_CONFIG',
                                Path.home() / '.config' / 'zenuml' / 'd1-readonly.json'))
EXPORT_URL = 'https://data.mixpanel.com/api/2.0/export'
CONF_PRODUCTS = ('lite', 'full', 'diagramly', 'asyncapi')

WINDOW_DAYS = 14        # nodes 2-5
HABIT_DAYS = 30         # node 6
REEDIT_GAP_DAYS = 7     # node 6: an author edits again at least this long after first authoring
PRE_EXISTING_GRACE_DAYS = 30

INTERNAL = ('whimet', 'zenuml', 'd4c-forge', 'async-prd', 'zicjin', 'danshuitaihejie',
            'lite-stg', 'full-stg', 'dia-stg', 'lite-dev', 'lite-prod', 'mtwtf', 'nextrelease-sbx',
            '2023-bug-bounty', 'diagramly-install-test')
TEST_NAME = re.compile(r'(^|-)(test|sandbox|sbx|bugbounty)(-|\d|$)')
AUTHOR_EVENTS = ('macro_create_succeeded', 'macro_save_succeeded')
# Node 3: frontend events a person triggers on a macro (emitters checked 2026-12-07).
# Not included: macro_export_* (backend export jobs) and macro_icon_requested
# (functions/macro-icon: an icon fetch, no macro opened).
TOUCH_EVENTS = frozenset((
    'macro_viewed', 'macro_create_started', 'macro_create_succeeded', 'macro_create_cancelled',
    'macro_edit_started', 'macro_edit_cancelled', 'macro_save_succeeded', 'macro_save_failed',
    'macro_authoring_ended', 'macro_publish_completed', 'macro_type_changed'))


def bare(host):
    """Mixpanel client_domain is a bare subdomain; D1 and Marketplace mix both forms."""
    return (host or '').strip().lower().removesuffix('.atlassian.net')


def known_user(user):
    return bool(user) and not str(user).startswith('unknown')


def t0_of(license_date, tz):
    """Start of the license-start calendar day in the reporting timezone, as UTC."""
    day = datetime.strptime(license_date[:10], '%Y-%m-%d')
    return day.replace(tzinfo=ZoneInfo(tz)).astimezone(timezone.utc)


# ---------------------------------------------------------------- cohort rules

def exclusion(site, t0, install_history):
    """Reason a license-start candidate is not a new customer, or None.

    install_history: earliest D1 install record (ClientInstallation or
    ForgeInstallation, any conf-app product) for the bare site, or None.
    """
    if any(p in site for p in INTERNAL):
        return 'internal'
    if TEST_NAME.search(site):
        return 'test_like_name'
    if install_history and install_history < t0 - timedelta(days=PRE_EXISTING_GRACE_DAYS):
        return f'pre_existing_install_{install_history.date().isoformat()}'
    return None


# ---------------------------------------------------------------- per-site funnel

def site_funnel(t0, events, now, first_seen=None, first_seen_from=None):
    """Nodes 1-6 for one site.

    events: dicts with event, time (aware UTC datetime), user, surface, ccid.
    first_seen: app_first_seen times from D1; first_seen_from: earliest date D1
    still holds, so node 2 is None (unknown) when the window starts before it.
    Values: True / False, or None when the window is still open or the data is
    not retained.
    """
    end14 = t0 + timedelta(days=WINDOW_DAYS)
    end30 = t0 + timedelta(days=HABIT_DAYS)
    in14 = [e for e in events if t0 <= e['time'] < end14]
    in30 = [e for e in events if t0 <= e['time'] < end30]
    open14, open30 = now < end14, now < end30

    out = {'node1': True}
    if first_seen_from is None or t0 < first_seen_from:
        out['node2'] = None
    else:
        hit = any(t0 <= t < end14 for t in (first_seen or []))
        out['node2'] = True if hit else (None if open14 else False)

    def decide(hit, still_open):
        return True if hit else (None if still_open else False)

    out['node3'] = decide(any(e['event'] in TOUCH_EVENTS for e in in14), open14)

    creates = sorted((e for e in in14 if e['event'] == 'macro_create_succeeded'),
                     key=lambda e: e['time'])
    out['node4'] = decide(bool(creates), open14)

    views = [e for e in in14 if e['event'] == 'macro_viewed' and e.get('surface') == 'viewer'
             and known_user(e['user'])]

    # Old rule (upper bound): any viewer who is not the site's first creator,
    # after the first create.
    first = next((c for c in creates if known_user(c['user'])), None)
    tenant_hit = bool(first) and any(v['user'] != first['user'] and v['time'] >= first['time']
                                     for v in views)
    out['node5_tenant'] = decide(tenant_hit, open14)

    # Same-diagram rule: creator of diagram D = user of its earliest create.
    created = {}
    for c in creates:
        if c.get('ccid') and known_user(c['user']) and c['ccid'] not in created:
            created[c['ccid']] = c
    shared = sorted({v['ccid'] for v in views
                     if v.get('ccid') in created
                     and v['user'] != created[v['ccid']]['user']
                     and v['time'] >= created[v['ccid']]['time']})
    out['node5'] = decide(bool(shared), open14)

    authors = defaultdict(list)
    for e in in30:
        if e['event'] in AUTHOR_EVENTS and known_user(e['user']):
            authors[e['user']].append(e['time'])
    second_author = len(authors) >= 2
    came_back = any(max(ts) - min(ts) >= timedelta(days=REEDIT_GAP_DAYS) for ts in authors.values())
    habit = second_author or came_back

    def node6(node5):
        if node5 is not True:
            return node5 if node5 is None else False
        return decide(habit, open30)

    out['node6'] = node6(out['node5'])
    out['node6_tenant'] = node6(out['node5_tenant'])
    out['evidence'] = {
        'creates_14d': len(creates),
        'diagrams_created_14d': len(created),
        'diagrams_seen_by_non_creator': len(shared),
        'viewer_views_14d': len(views),
        'viewer_views_without_ccid': sum(1 for v in views if not v.get('ccid')),
        'creates_without_ccid': sum(1 for c in creates if not c.get('ccid')),
        'authors_30d': len(authors),
        'second_author_30d': second_author,
        'author_returned_7d': came_back,
    }
    return out


def stop_node(f):
    """Highest node reached in order, with node 2 skipped when unknown."""
    reached = 1
    for n in (2, 3, 4, 5, 6):
        v = f[f'node{n}']
        if v is None and n == 2:
            continue
        if v is not True:
            break
        reached = n
    return reached


def summarise(sites):
    """Counts per node; node 2 is reported as hits / measurable."""
    total = {'sites': len(sites)}
    for key in ('node1', 'node3', 'node4', 'node5', 'node6', 'node5_tenant', 'node6_tenant'):
        total[key] = sum(1 for s in sites if s['funnel'][key] is True)
        open_n = sum(1 for s in sites if s['funnel'][key] is None)
        if open_n:
            total[key + '_open'] = open_n
    measurable = [s for s in sites if s['funnel']['node2'] is not None]
    total['node2'] = f"{sum(1 for s in measurable if s['funnel']['node2'])}/{len(measurable)}"
    return total


def cohort_key(t0_date, by):
    d = datetime.strptime(t0_date, '%Y-%m-%d').date()
    if by == 'month':
        return d.strftime('%Y-%m')
    if by == 'week':
        monday = d - timedelta(days=d.weekday())
        return f'week of {monday.isoformat()}'
    return 'all'


# ---------------------------------------------------------------- sources (I/O)

def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def marketplace_candidates(d_from, d_to, tz, env):
    nc = load_module('onboarding_new_customers', SKILLS_DIR / 'new-customers' / 'scripts' / 'new_customers.py')
    out = []
    for product in CONF_PRODUCTS:
        report = nc.live_report(product, d_from, d_to, tz, env)
        for c in report['products'][product]['license_start_candidates']:
            out.append({'site': bare(c['site']), 'product': product, 'license_date': c['occurred_at'][:10],
                        'license_type': c['license_type'], 'status': c['status']})
    return dedupe_sites(out)


def dedupe_sites(candidates):
    """One row per site: the earliest license start across conf-app products.

    Events are filtered by client_domain only, so a second product row would
    count the same events twice. Events from every conf-app product count."""
    first = {}
    for c in sorted(candidates, key=lambda c: c['license_date']):
        if c['site'] in first:
            first[c['site']].setdefault('also', []).append(c['product'])
        else:
            first[c['site']] = dict(c)
    return list(first.values())


def d1(sql):
    cfg = json.loads(D1_CONFIG.read_text())
    url = (f"https://api.cloudflare.com/client/v4/accounts/{cfg['account_id']}"
           f"/d1/database/{cfg['database_id']}/query")
    req = urllib.request.Request(url, data=json.dumps({'sql': sql}).encode(), method='POST',
                                 headers={'Authorization': f"Bearer {cfg['api_token']}",
                                          'Content-Type': 'application/json'})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                body = json.loads(r.read())
            break
        except urllib.error.HTTPError as e:
            if e.code != 429 or attempt == 4:
                raise
            time.sleep(10 * (attempt + 1))
    if not body.get('success'):
        raise RuntimeError(f"D1 query failed: {body.get('errors')}")
    return body['result'][0]['results']


def parse_ts(value):
    v = str(value).replace(' ', 'T')
    dt = datetime.fromisoformat(v.replace('Z', '+00:00'))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def d1_install_history(sites):
    names = sorted({s for s in sites} | {f'{s}.atlassian.net' for s in sites})
    in_list = ','.join("'" + n.replace("'", "''") + "'" for n in names)
    rows = d1(f"SELECT clientDomain d, min(timestamp) t FROM ClientInstallation WHERE clientDomain IN ({in_list}) GROUP BY 1 "
              f"UNION ALL SELECT clientDomain d, min(createdAt) t FROM ForgeInstallation WHERE clientDomain IN ({in_list}) GROUP BY 1")
    first = {}
    for r in rows:
        if r['t']:
            t = parse_ts(r['t'])
            k = bare(r['d'])
            first[k] = min(first.get(k, t), t)
    return first


def d1_first_seen(sites):
    names = sorted({s for s in sites} | {f'{s}.atlassian.net' for s in sites})
    in_list = ','.join("'" + n.replace("'", "''") + "'" for n in names)
    start = d1("SELECT eventTime t FROM AnalyticsEventFact ORDER BY id LIMIT 1")[0]['t']
    rows = d1(f"SELECT clientDomain d, eventTime t FROM AnalyticsEventFact "
              f"WHERE action = 'app_first_seen' AND clientDomain IN ({in_list})")
    seen = defaultdict(list)
    for r in rows:
        seen[bare(r['d'])].append(parse_ts(r['t']))
    # The daily purge moves this boundary forward, so older cohorts lose node 2.
    return seen, parse_ts(start)


def mixpanel_export(site, start, end, refresh=False):
    """Raw events for one site, de-duplicated on $insert_id. Cached outside the repo."""
    sys.path.insert(0, str(SKILLS_DIR / 'mixpanel' / 'scripts'))
    import mp_query  # noqa: E402  (shared service-account auth)
    d_from = (start - timedelta(days=1)).date().isoformat()
    d_to = min(end + timedelta(days=1), datetime.now(timezone.utc)).date().isoformat()
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache = CACHE_DIR / f'{site}_{d_from}_{d_to}.jsonl'
    if refresh or not cache.exists() or d_to >= datetime.now(timezone.utc).date().isoformat():
        header, extra = mp_query.request_auth()
        q = {'from_date': d_from, 'to_date': d_to,
             'where': f'properties["client_domain"] == "{site}"', **extra}
        req = urllib.request.Request(f'{EXPORT_URL}?{urllib.parse.urlencode(q)}',
                                     headers={'Authorization': header})
        with urllib.request.urlopen(req, timeout=600) as r:
            cache.write_bytes(r.read())
    seen, events = set(), []
    for line in cache.read_text().splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        p = row['properties']
        key = p.get('$insert_id') or (row['event'], p.get('time'), p.get('distinct_id'))
        if key in seen:
            continue
        seen.add(key)
        events.append({'event': row['event'],
                       'time': datetime.fromtimestamp(p['time'], timezone.utc),
                       'user': p.get('user_account_id') or p.get('distinct_id'),
                       'surface': p.get('surface'),
                       'account_id': p.get('user_account_id'),
                       'product_type': p.get('product_type'),
                       'page_id': p.get('page_id'),
                       'is_sample_page': p.get('is_sample_page'),
                       'ccid': p.get('custom_content_id')})
    return events


# ---------------------------------------------------------------- report

def build(args):
    now = datetime.now(timezone.utc)
    if args.rolling_days:
        d_to = datetime.now(ZoneInfo(args.timezone)).date()
        d_from = d_to - timedelta(days=args.rolling_days)
        d_from, d_to = d_from.isoformat(), d_to.isoformat()
    else:
        d_from, d_to = args.d_from, args.d_to
    candidates = marketplace_candidates(d_from, d_to, args.timezone, args.env)
    history = d1_install_history([c['site'] for c in candidates])
    excluded, cohort = [], []
    for c in candidates:
        t0 = t0_of(c['license_date'], args.timezone)
        reason = exclusion(c['site'], t0, history.get(c['site']))
        (excluded if reason else cohort).append({**c, 'reason': reason} if reason else {**c, 't0': t0})
    seen, seen_from = d1_first_seen([c['site'] for c in cohort])
    for c in cohort:
        events = mixpanel_export(c['site'], c['t0'], c['t0'] + timedelta(days=HABIT_DAYS), args.refresh)
        c['funnel'] = site_funnel(c['t0'], events, now, seen.get(c['site']), seen_from)
        c['stop_node'] = stop_node(c['funnel'])
    cohorts = defaultdict(list)
    for c in cohort:
        cohorts[cohort_key(c['license_date'], args.cohort_by)].append(c)
    return {
        'generated_at': now.isoformat(),
        'window': {'from': d_from, 'to': d_to, 'timezone': args.timezone},
        'sources': {'cohort': 'Marketplace licenses live GET (maintenanceStartDate)',
                    'node2': f'D1 AnalyticsEventFact app_first_seen, measurable from {seen_from.isoformat()}',
                    'nodes3_6': 'Mixpanel raw Export API, service account'},
        'excluded': [{k: c[k] for k in ('site', 'product', 'license_date', 'reason')} for c in excluded],
        'cohorts': {k: summarise(v) for k, v in sorted(cohorts.items())},
        'sites': [{'site': c['site'], 'product': c['product'], 'license_date': c['license_date'],
                   'license_type': c['license_type'], 'stop_node': c['stop_node'],
                   **{k: v for k, v in c['funnel'].items()}} for c in sorted(cohort, key=lambda c: c['license_date'])],
    }


def render_text(report):
    w = report['window']
    lines = [f"Onboarding funnel, license start {w['from']}..{w['to']} ({w['timezone']})", '']
    lines.append(f"{'cohort':<22}{'n':>4}{'n2':>7}{'n3':>5}{'n4':>5}{'n5':>5}{'n6':>5}   {'n5 tenant':>9}{'n6 tenant':>10}")
    for k, s in report['cohorts'].items():
        def cell(key):
            return f"{s[key]}" + (f"+{s[key + '_open']}?" if s.get(key + '_open') else '')
        lines.append(f"{k:<22}{s['sites']:>4}{s['node2']:>7}{cell('node3'):>5}{cell('node4'):>5}"
                     f"{cell('node5'):>5}{cell('node6'):>5}   {cell('node5_tenant'):>9}{cell('node6_tenant'):>10}")
    lines += ['', '+N? = window still open for N sites. n2 = hits/measurable (D1 retention).', '',
              'Excluded:']
    lines += [f"  {e['license_date']} {e['product']:<9} {e['site']:<34} {e['reason']}" for e in report['excluded']]
    lines += ['', 'Sites:']
    for s in report['sites']:
        ev = s['evidence']
        flag = lambda v: {True: 'Y', False: '.', None: '?'}[v]  # noqa: E731
        lines.append(f"  {s['license_date']} {s['product']:<9} {s['site']:<26} stop={s['stop_node']} "
                     f"n2..6={''.join(flag(s[f'node{n}']) for n in (2, 3, 4, 5, 6))} "
                     f"tenant5/6={flag(s['node5_tenant'])}{flag(s['node6_tenant'])} "
                     f"diagrams={ev['diagrams_created_14d']} seen_by_other={ev['diagrams_seen_by_non_creator']} "
                     f"views_no_ccid={ev['viewer_views_without_ccid']}/{ev['viewer_views_14d']} "
                     f"creates_no_ccid={ev['creates_without_ccid']}/{ev['creates_14d']} "
                     f"authors30={ev['authors_30d']} returned7d={ev['author_returned_7d']}")
    return '\n'.join(lines)


def default_env():
    for p in (REPO_ROOT / '.env.forge.local', Path.home() / 'workspaces/zenuml/conf-app/.env.forge.local'):
        if p.exists():
            return str(p)
    return None


def main():
    ap = argparse.ArgumentParser(description='Onboarding funnel per license-start cohort (read-only)')
    ap.add_argument('--from', dest='d_from')
    ap.add_argument('--to', dest='d_to')
    ap.add_argument('--rolling-days', type=int, help='license starts from today minus N days to today')
    ap.add_argument('--cohort-by', choices=('all', 'week', 'month'), default='all')
    ap.add_argument('--timezone', default='Australia/Melbourne')
    ap.add_argument('--env', default=default_env(), help='Marketplace credential file')
    ap.add_argument('--refresh', action='store_true', help='ignore the Mixpanel export cache')
    ap.add_argument('--json', action='store_true')
    args = ap.parse_args()
    if not args.rolling_days and not (args.d_from and args.d_to):
        ap.error('give --from and --to, or --rolling-days')
    report = build(args)
    if args.json:
        print(json.dumps(report, indent=1, default=str))
    else:
        print(render_text(report))


if __name__ == '__main__':
    main()
