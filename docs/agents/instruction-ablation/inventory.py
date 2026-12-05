#!/usr/bin/env python3
"""Per-file byte inventory of agent-facing text. Usage: python3 inventory.py [rev] > inventory.tsv"""
import subprocess, sys, re
rev = sys.argv[1] if len(sys.argv) > 1 else 'HEAD'
files = subprocess.run(['git', 'ls-tree', '-r', '-l', rev], capture_output=True, text=True, check=True).stdout.splitlines()
def group(p):
    if p in ('CLAUDE.md', 'AGENTS.md'): return 'root-instructions'
    if p.endswith('/CLAUDE.md') and p.startswith('public/drawio/'): return 'vendored-drawio'
    if p.endswith('CLAUDE.md') or p.endswith('AGENTS.md'): return 'nested-instructions'
    if p.startswith('.claude/skills/'):
        return 'skill-body' if p.endswith('SKILL.md') else ('skill-reference' if p.endswith('.md') else 'skill-script')
    if p.startswith('.agents/'): return 'agents-skill'
    if p.startswith('docs/') and p.endswith('.md'): return 'docs'
    if '/' not in p and p.endswith('.md'): return 'root-md'
    if p.endswith('.mdc') or '.cursor' in p: return 'cursor'
    return None
print('group\tbytes\tpath')
for ln in files:
    meta, path = ln.split('\t', 1)
    mode, typ, sha, size = meta.split()
    g = group(path)
    if g and typ == 'blob':
        print(f'{g}\t{0 if size == "-" else size}\t{path}')
