#!/usr/bin/env python3
"""Build enrollment input from an operator-reviewed private CSV and pilot JSON."""
import argparse
import csv
import json
from welcome_enrollment import CHECKS


def prepare(rows, pilot):
    candidates = []
    for row in rows:
        # A single source reference points to the private per-site audit covering all checks.
        if not row.get('evidence_ref'): raise ValueError('missing evidence reference')
        checks = {}
        for check in CHECKS:
            value = row.get(check, '').strip().lower()
            if value not in ('yes', 'no', 'unknown'): raise ValueError('checks must be yes, no or unknown')
            checks[check] = {'passed': value == 'yes', 'source': row['evidence_ref']}
        candidates.append({k: row[k] for k in ('site', 'installation_id', 'installed_at', 'observed_at', 'expires_at')}
                          | {'checks': checks})
    return {'randomization_seed': pilot['randomization_seed'], 'pilot_state': pilot['pilot_state'], 'candidates': candidates}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('csv'); p.add_argument('pilot_json')
    a = p.parse_args()
    with open(a.csv, newline='') as f: rows = list(csv.DictReader(f))
    with open(a.pilot_json) as f: pilot = json.load(f)
    print(json.dumps(prepare(rows, pilot), indent=2))

if __name__ == '__main__': main()
