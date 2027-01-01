#!/usr/bin/env python3
"""Produce a local review plan from operator-supplied evidence; never writes remotely."""
import argparse
import hashlib
import json
import re
from datetime import timedelta
from welcome_outcomes import EXPERIMENT, domain, instant

# Each field requires an affirmative, separately recorded source in the private audit file.
CHECKS = ('new_install', 'lite_team', 'active_install', 'insert_hint_eligible',
          'no_saved_diagram', 'three_distinct_editors_last_7d', 'not_old_experiment',
          'not_test_or_internal', 'no_prior_install', 'sample_evidence_complete')


def plan(data, now):
    seed = data['randomization_seed']
    if not isinstance(seed, str) or not re.fullmatch(r'[0-9a-f]{64}', seed):
        raise ValueError('randomization_seed must be 32 random bytes encoded as lowercase hex')
    # Unknown is a stop, not an empty pilot. The operator supplies a current and complete ledger.
    state = data['pilot_state']
    if state.get('complete') is not True or state.get('uninstall_pause_clear') is not True:
        raise ValueError('pilot ledger incomplete or uninstall pause active')
    observed = instant(state['observed_at'])
    if observed > now or now - observed > timedelta(hours=1):
        raise ValueError('pilot state must be observed within one hour')
    existing = state['assignments']
    by_site = {}
    for entry in existing:
        host = domain(entry['site'])
        if host in by_site or entry['arm'] not in ('welcome', 'control'):
            raise ValueError('duplicate or invalid existing assignment')
        by_site[host] = entry
    welcome_count = sum(e['arm'] == 'welcome' for e in existing)
    if welcome_count > 3:
        raise ValueError('pilot cap already exceeded')
    output = []
    seen = set()
    for candidate in data['candidates']:
        host = domain(candidate['site'])
        if host in seen:
            raise ValueError('duplicate candidate')
        seen.add(host)
        if host in by_site:
            output.append({'site': host, 'status': 'already_assigned', 'arm': by_site[host]['arm']})
            continue
        checks = candidate['checks']
        reasons = [c for c in CHECKS if checks.get(c, {}).get('passed') is not True
                   or not checks.get(c, {}).get('source')]
        observed = instant(candidate['observed_at'])
        if observed > now or now - observed > timedelta(hours=1):
            reasons.append('stale_candidate_evidence')
        installed = instant(candidate['installed_at'])
        if now < installed + timedelta(days=3):
            reasons.append('install_under_3_days')
        if not candidate.get('installation_id'):
            reasons.append('missing_installation_id')
        expires = instant(candidate['expires_at'])
        expires = expires.replace(microsecond=(expires.microsecond // 1000) * 1000)
        if expires <= now:
            reasons.append('expired')
        if reasons:
            output.append({'site': host, 'status': 'ineligible_or_unknown', 'reasons': reasons})
            continue
        digest = hashlib.sha256(bytes.fromhex(seed) + b'\0' + host.encode()).digest()
        arm = 'welcome' if digest[0] & 1 else 'control'
        if arm == 'welcome':
            if welcome_count >= 3:
                output.append({'site': host, 'status': 'pilot_cap_reached'})
                continue
            welcome_count += 1
        output.append({'site': host, 'status': 'proposed', 'installation_id': candidate['installation_id'],
                       'baseline_at': now.isoformat(), 'kv_key': 'welcome:pilot:v1:' + host.removesuffix('.atlassian.net'),
                       'kv_value': {'arm': arm, 'experiment': EXPERIMENT, 'expires_at': expires.isoformat(timespec='milliseconds').replace('+00:00', 'Z')}})
    return {'dry_run': True, 'as_of': now.isoformat(), 'pilot_state_observed_at': state['observed_at'],
            'uninstall_pause_clear': state['uninstall_pause_clear'], 'assignments': output}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', help='private evidence JSON')
    parser.add_argument('--as-of', required=True)
    args = parser.parse_args()
    with open(args.input) as f:
        data = json.load(f)
    print(json.dumps(plan(data, instant(args.as_of)), indent=2))


if __name__ == '__main__':
    main()
