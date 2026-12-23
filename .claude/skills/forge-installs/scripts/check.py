#!/usr/bin/env python3
"""Read-only Forge snapshots; failed reads never become removals."""
import argparse, base64, collections, datetime as dt, http.client, json, os, re, shlex, subprocess, sys, time, urllib.request
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]
REGISTRY = Path(__file__).resolve().parents[2] / 'customer-data/products.json'
CREDENTIALS = ('FORGE_EMAIL', 'FORGE_API_TOKEN')
GRAPHQL = 'https://api.atlassian.com/graphql'  # the endpoint the Forge CLI reads
QUERY = """query installCount($filter: AppInstallationsByAppFilter!, $first: Int!, $after: String) {
  ecosystem { appInstallationsByApp(filter: $filter, first: $first, after: $after) {
    totalCount nodes { id installationContext } pageInfo { hasNextPage endCursor } } } }"""
CONFLUENCE_SITE = re.compile(r'ari:cloud:confluence::site/([0-9a-f-]{36})')
READ_ATTEMPTS = 3
RETRY_WINDOW = 120  # seconds; no attempt starts later, so a run ends before risk.py's 600 s limit
READ_ERRORS = (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired, http.client.HTTPException)


class CredentialsMissing(Exception):
    """Another attempt cannot help."""


def parse_installations(raw):
    # Forge's register-installation-commands + CommandLineUI.table(json) emit this array.
    rows = json.loads(raw)
    if not isinstance(rows, list):
        raise ValueError('Expected Forge install-list JSON array')
    seen = set()
    for row in rows:
        if not isinstance(row, dict) or any(not isinstance(row.get(k), str) or not row[k]
                                            for k in ('id', 'environment', 'site')):
            raise ValueError('Incomplete record; snapshot rejected')
        if row['id'] in seen:
            raise ValueError('Duplicate installation ID')
        seen.add(row['id'])
    return rows


def credentials():
    """FORGE_EMAIL and FORGE_API_TOKEN from the environment, else from .env.forge.local at the repo root."""
    found = {k: os.environ[k] for k in CREDENTIALS if os.environ.get(k)}
    path = ROOT / '.env.forge.local'
    if path.is_file():
        for line in path.read_text().splitlines():
            key, _, value = line.strip().removeprefix('export ').partition('=')
            if key.strip() in CREDENTIALS and value.strip():
                found.setdefault(key.strip(), value.strip().strip('\'"'))
    missing = [k for k in CREDENTIALS if k not in found]
    if missing:
        raise CredentialsMissing(f"no totalCount: {' and '.join(missing)} not set in the environment or {path}")
    return found


def api_page(app_id, creds, first, after=None):
    """One page of the app's installations in all environments, with the API's own total."""
    auth = base64.b64encode(f"{creds['FORGE_EMAIL']}:{creds['FORGE_API_TOKEN']}".encode()).decode()
    body = {'query': QUERY, 'variables': {'filter': {'apps': {'ids': [f'ari:cloud:ecosystem::app/{app_id}']}},
                                          'first': first, 'after': after}}
    request = urllib.request.Request(GRAPHQL, json.dumps(body).encode(), {
        'Authorization': f'Basic {auth}', 'Content-Type': 'application/json', 'User-Agent': 'forge-install-count'})
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            page = json.load(response)['data']['ecosystem']['appInstallationsByApp']
        if type(page['totalCount']) is int:
            return page
    except (KeyError, TypeError):
        pass
    except READ_ERRORS as exc:
        raise RuntimeError(f'no totalCount: {exc}') from exc
    raise RuntimeError('no totalCount: the API answer has none')


def total_count(app_id, creds):
    return api_page(app_id, creds, 1)['totalCount']


def cloud_ids(app_id, creds):
    """(total, {installation ID: cloudId}). The Forge CLI's list leaves out the cloudId."""
    found, after = {}, None
    while True:
        page = api_page(app_id, creds, 100, after)
        for node in page['nodes']:
            match = CONFLUENCE_SITE.fullmatch(node['installationContext'] or '')
            if match:
                found[node['id']] = match[1]
        if not page['pageInfo']['hasNextPage']:
            return page['totalCount'], found
        after = page['pageInfo']['endCursor']


def read_once(app_id, creds):
    """Installations, only when the count before and after the list equals the unique IDs. Forge pages can shift
    during a read, so a row can be skipped, with or without another row coming twice. Every row must have a cloudId."""
    before = total_count(app_id, creds)
    command = shlex.split(os.environ.get('FORGE_CMD', 'npx --no-install forge'))
    result = subprocess.run(command + ['install', 'list', '--json'], cwd=ROOT, capture_output=True, text=True,
                            timeout=300, env=dict(os.environ, APP_ID=app_id, **creds))
    if result.returncode:
        raise RuntimeError(f'Forge CLI failed with exit code {result.returncode}')
    listed = json.loads(result.stdout)
    if isinstance(listed, list):  # merge identical rows; parse_installations rejects one ID with different fields
        listed = list({json.dumps(r, sort_keys=True): r for r in listed}.values())
    rows = parse_installations(json.dumps(listed))
    after, sites_by_id = cloud_ids(app_id, creds)
    if not len(rows) == before == after:
        raise RuntimeError(f'{len(rows)} installations listed, totalCount {before} before and {after} after')
    unnamed = sum(row['id'] not in sites_by_id for row in rows)
    if unnamed:
        raise RuntimeError(f'{unnamed} of {len(rows)} installations have no cloudId')
    return [{**row, 'cloudId': sites_by_id[row['id']]} for row in rows]


def read_complete(app_id):
    creds, start = credentials(), time.monotonic()
    for attempt in range(1, READ_ATTEMPTS + 1):
        try:
            return read_once(app_id, creds)
        except READ_ERRORS as exc:
            if attempt == READ_ATTEMPTS or time.monotonic() - start > RETRY_WINDOW:
                raise RuntimeError(f'{exc} (attempt {attempt} of {READ_ATTEMPTS})') from exc


def count_checked(snapshot):
    """False for a snapshot saved before totalCount was recorded: it may miss installations."""
    return snapshot.get('total_count') == len(snapshot['rows'])


def sites(rows):
    return {(r['environment'], r['site']) for r in rows}


def compare(current, baseline):
    now, before = sites(current), sites(baseline)
    return {'added': [dict(environment=e, site=s) for e, s in sorted(now - before)],
            'removed': [dict(environment=e, site=s) for e, s in sorted(before - now)]}


def prior_snapshots(product, directory, now):
    """[(queried_at, path, snapshot)] of the compatible successful snapshots before now, oldest first."""
    wanted = {'schema_version': 1, 'app_id': product['forge_app_id'], 'scope': 'all environments', 'read_status': 'ok'}
    prior = []
    for path in directory.glob(product['key'] + '-*.json'):
        try:
            candidate = json.loads(path.read_text())
            if any(candidate.get(k) != v for k, v in wanted.items()):
                continue
            observed = dt.datetime.fromisoformat(candidate['queried_at'])
            parse_installations(json.dumps(candidate['rows']))
            if observed < now:
                prior.append((observed, path, candidate))
        except (ValueError, KeyError, TypeError):
            continue
    return sorted(prior, key=lambda p: p[0])


def failed_report(product, reason, directory, now):
    prior = prior_snapshots(product, directory, now)
    last = None
    if prior:
        observed, path, snapshot = prior[-1]
        last = {'queried_at': observed.isoformat(), 'source_ref': str(path), 'count_checked': count_checked(snapshot)}
    return {'product': product['key'], 'read_status': 'failed', 'installation_status': 'unknown',
            'reason': f'This read is not complete, so the installation status is unknown: {reason}',
            'last_snapshot': last}


def snapshot_report(product, rows, directory, now):
    """rows come from read_complete, so their number is the totalCount."""
    directory.mkdir(parents=True, exist_ok=True)
    current = {'schema_version': 1, 'app_id': product['forge_app_id'], 'product': product['key'],
               'queried_at': now.isoformat(), 'scope': 'all environments', 'read_status': 'ok',
               'total_count': len(rows), 'rows': rows}
    prior = prior_snapshots(product, directory, now)
    deltas = {}
    for days in (1, 7):
        eligible = [p for p in prior if p[0] <= now - dt.timedelta(days=days)]
        if not eligible:
            deltas[str(days)] = {'read_status': 'unavailable', 'reason': 'no compatible baseline'}
            continue
        observed, _, before = eligible[-1]
        deltas[str(days)] = {'read_status': 'ok', 'observed_interval': [observed.isoformat(), now.isoformat()],
                            'baseline_count_checked': count_checked(before), **compare(rows, before['rows'])}
    path = directory / (product['key'] + '-' + now.strftime('%Y%m%dT%H%M%S%fZ') + '.json')
    temp = path.with_suffix('.tmp'); temp.write_text(json.dumps(current, ensure_ascii=False, indent=2)); temp.replace(path)
    return {'product': product['key'], 'source': 'forge install list --json', 'source_ref': str(path),
            'read_status': 'ok' if rows else 'empty', 'queried_at': now.isoformat(),
            'counts': dict(collections.Counter(r['environment'] for r in rows)),
            'unique_sites_by_environment': len(sites(rows)), 'installations': len(rows), 'total_count': len(rows), 'deltas': deltas, 'rows': rows}


def main():
    products = json.loads(REGISTRY.read_text())['products']
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('product', nargs='?', default='all', choices=['all'] + [p['key'] for p in products])
    parser.add_argument('--snapshot-dir', type=Path, default=Path.home() / '.claude/cache/forge-installs')
    parser.add_argument('--input', type=Path, help='Validate one product offline; no snapshot writes')
    args = parser.parse_args()
    chosen = products if args.product == 'all' else [p for p in products if p['key'] == args.product]
    if args.input:
        if len(chosen) != 1:
            parser.error('--input requires one product')
        print(json.dumps({'mode': 'offline validation', 'product': args.product,
                          'rows': parse_installations(args.input.read_text())}, indent=2))
        return 0
    results = []
    for product in chosen:
        if not product['forge_app_id']:
            results.append({'product': product['key'], 'read_status': 'unavailable',
                            'reason': 'Forge identity not configured; query the product separately'})
            continue
        try:
            rows = read_complete(product['forge_app_id'])
            results.append(snapshot_report(product, rows, args.snapshot_dir, dt.datetime.now(dt.timezone.utc)))
        except (CredentialsMissing, *READ_ERRORS) as exc:
            results.append(failed_report(product, exc, args.snapshot_dir, dt.datetime.now(dt.timezone.utc)))
    print(json.dumps({'scope': [p['key'] for p in chosen], 'results': results}, ensure_ascii=False, indent=2))
    return 1 if any(r['read_status'] == 'failed' for r in results) else 0


if __name__ == '__main__':
    sys.exit(main())
