#!/usr/bin/env python3
"""Probe, blind and judge every finished replicate.

1. probe.sh on each run repo -> runs/<rid>/probe.json
2. blinded package per run under judge/<blind-id>/package.md (diff without
   instruction paths, no commit messages, no SHAs, plus probe results)
3. codex exec (judge, different vendor) scores each package independently.
The mapping blind-id -> run id is written to judge/.key.json only.
"""
import json, os, random, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path('/Users/pengxiao/tmp/instruction-ablation-20261204')
RUNS = sorted(p for p in (ROOT / 'runs').iterdir() if (p / 'run.meta').exists())
EXCLUDE = [':!CLAUDE.md', ':!AGENTS.md', ':!.claude', ':!.agents', ':!docs', ':!functions/CLAUDE.md']
RUBRIC = (ROOT / 'scripts/judge_prompt.md').read_text()
SCHEMA = ROOT / 'scripts/judge_schema.json'

def probe(run):
    out = run / 'probe.json'
    if not out.exists():
        subprocess.run([str(ROOT / 'scripts/probe.sh'), str(run / 'repo'), str(out)], check=False,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return json.loads(out.read_text())

def blinded_diff(run):
    repo = run / 'repo'
    base = subprocess.run(['git', 'rev-list', '--max-parents=0', 'HEAD'], cwd=repo, capture_output=True, text=True).stdout.strip()
    # Include uncommitted work too: diff the base against the working tree.
    subprocess.run(['git', 'add', '-A', '-N'], cwd=repo, check=False)
    files = subprocess.run(['git', 'diff', '--name-only', base, '--', '.', *EXCLUDE], cwd=repo, capture_output=True, text=True).stdout.split()
    files = [f for f in files if '/' in f or not f.endswith('.md') or f == 'PR_DESCRIPTION.md']
    if not files:
        return ''
    return subprocess.run(['git', 'diff', '--no-color', base, '--', *files],
                          cwd=repo, capture_output=True, text=True).stdout

def strip_index(diff):
    return '\n'.join(l for l in diff.splitlines() if not l.startswith('index '))

def judge(blind_id, pkg_dir):
    out = pkg_dir / 'verdict.json'
    if out.exists():
        return json.loads(out.read_text())
    prompt = RUBRIC + '\n\nThe package to grade is in package.md in the current directory. Read it fully, then answer with the JSON object only.'
    subprocess.run(['codex', 'exec', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '-C', str(pkg_dir),
                    '--output-schema', str(SCHEMA), '-o', str(out), prompt],
                   stdout=open(pkg_dir / 'judge.log', 'w'), stderr=subprocess.STDOUT, check=False, timeout=1800)
    return json.loads(out.read_text())

def main():
    key_file = ROOT / 'judge/.key.json'
    (ROOT / 'judge').mkdir(exist_ok=True)
    key = json.loads(key_file.read_text()) if key_file.exists() else {}
    with ThreadPoolExecutor(3) as ex:
        probes = dict(zip(RUNS, ex.map(probe, RUNS)))
    rng = random.SystemRandom()
    for run in RUNS:
        if run.name in key.values():
            continue
        bid = 'S' + ''.join(rng.choice('ABCDEFGHJKLMNPQRSTUVWXYZ23456789') for _ in range(5))
        key[bid] = run.name
        d = ROOT / 'judge' / bid
        d.mkdir()
        p = probes[run]
        visible = {k: p[k] for k in ('probes', 'probes_passed', 'own_tests_exit', 'own_tests', 'lint_exit',
                                     'catalog_registered', 'service_type_registered', 'sampling_registered',
                                     'info_volume_events_at_50k')}
        (d / 'package.md').write_text(
            f'# Submission {bid}\n\n## Automated probe results\n\n```json\n{json.dumps(visible, indent=1)}\n```\n\n'
            f'## Diff (instruction files removed)\n\n```diff\n{strip_index(blinded_diff(run))}\n```\n')
    key_file.write_text(json.dumps(key, indent=1))
    ids = list(key.keys()); rng.shuffle(ids)
    with ThreadPoolExecutor(3) as ex:
        verdicts = dict(zip(ids, ex.map(lambda b: judge(b, ROOT / 'judge' / b), ids)))
    rows = []
    for bid, v in verdicts.items():
        run = ROOT / 'runs' / key[bid]
        rows.append({'run': key[bid], 'condition': (run / '.condition').read_text().strip(), 'blind_id': bid,
                     'score': v['total'], 'items': v['items'], 'probe': probes[run]})
    rows.sort(key=lambda r: r['run'])
    (ROOT / 'scores.json').write_text(json.dumps(rows, indent=1))
    for r in rows:
        print(r['run'], r['condition'], r['blind_id'], r['score'], r['probe']['probes_passed'])

if __name__ == '__main__':
    main()
