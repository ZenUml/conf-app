#!/usr/bin/env python3
"""Build the three condition bases from the parent commit of PR #1372.

Each base is a fresh `git init` repo with exactly one commit (no history, no
remote), so a runner cannot `git show` the merged answer. Bases differ only in
the instruction text under test.
"""
import os, re, shutil, subprocess, sys
from pathlib import Path

REPO = Path('/Users/pengxiao/orca/workspaces/conf-app/cory')
ROOT = Path('/Users/pengxiao/tmp/instruction-ablation-20261204')
PARENT = '624a5b84b57de130d2289f7e6dca38dd091dcd5d'

# Root markdown files that are data read by code/CI: kept in every condition.
KEEP_ROOT_MD = {'ReadMe.md', 'CHANGELOG.md', 'DESIGN.md', 'IMPACT-MAP.md'}

def sh(cmd, cwd=None, **kw):
    return subprocess.run(cmd, cwd=cwd, check=True, shell=isinstance(cmd, str), **kw)

def claude_sections(text, wanted_h2, wanted_h3=None):
    """Keep only the named H2 sections (and optionally named H3s inside other H2s)."""
    lines = text.splitlines(keepends=True)
    out, keep_h2, keep_h3, cur_h2 = [], False, False, None
    for ln in lines:
        if ln.startswith('## '):
            cur_h2 = ln[3:].strip(); keep_h2 = cur_h2 in wanted_h2; keep_h3 = False
            if keep_h2: out.append(ln)
            continue
        if ln.startswith('### ') and not keep_h2 and wanted_h3:
            keep_h3 = ln[4:].strip() in wanted_h3
            if keep_h3: out.append(ln)
            continue
        if ln.startswith('### ') and not keep_h2:
            keep_h3 = False
            continue
        if keep_h2 or keep_h3:
            out.append(ln)
    return '# CLAUDE.md\n\n' + ''.join(out)

B_H2 = {'Project orientation', 'Architecture', 'Local development'}
B_H3 = {'Analytics & observability'}
C_TEXT = """# CLAUDE.md

ZenUML Confluence Cloud add-on (Atlassian Forge app). Frontend: `src/` (Vue 3, TypeScript).
Backend: Cloudflare Pages Functions in `functions/` (D1 database).

- Unit tests: `pnpm test:unit` (Vitest). Run one file: `pnpm exec vitest --run <path>`.
- Lint: `pnpm lint` (oxlint).
"""

def strip_text(d: Path, keep_functions_claude: bool):
    for p in ['.claude/skills', '.agents']:
        shutil.rmtree(d / p, ignore_errors=True)
    for md in d.glob('docs/**/*.md'):
        md.unlink()
    for md in d.glob('*.md'):
        if md.name not in KEEP_ROOT_MD and md.name not in ('CLAUDE.md', 'AGENTS.md'):
            md.unlink()
    if not keep_functions_claude:
        (d / 'functions/CLAUDE.md').unlink()

def build(cond):
    d = ROOT / 'bases' / cond
    if d.exists():
        shutil.rmtree(d)
    d.mkdir(parents=True)
    sh(f'git -C {REPO} archive {PARENT} | tar -x -C {d}')
    full = (d / 'CLAUDE.md').read_text()
    if cond == 'B':
        strip_text(d, keep_functions_claude=True)
        (d / 'CLAUDE.md').write_text(claude_sections(full, B_H2, B_H3))
    elif cond == 'C':
        strip_text(d, keep_functions_claude=False)
        (d / 'CLAUDE.md').write_text(C_TEXT)
    env = dict(os.environ, GIT_AUTHOR_DATE='2026-11-30T03:36:26Z', GIT_COMMITTER_DATE='2026-11-30T03:36:26Z',
               GIT_AUTHOR_NAME='base', GIT_AUTHOR_EMAIL='base@example.invalid',
               GIT_COMMITTER_NAME='base', GIT_COMMITTER_EMAIL='base@example.invalid')
    sh('git init -q -b work && git add -A && git commit -q -m base', cwd=d, env=env)
    # node_modules: APFS clones, not tracked (.gitignore covers them)
    for nm in ['node_modules']:
        sh(['cp', '-c', '-R', str(REPO / nm), str(d / nm)])
    sz = sum(p.stat().st_size for p in d.rglob('*') if p.is_file() and '.git/' not in str(p) and 'node_modules' not in str(p)
             and (p.suffix == '.md') and ('public/drawio' not in str(p)))
    print(cond, 'md bytes (excl drawio/node_modules):', sz, 'CLAUDE.md', (d / 'CLAUDE.md').stat().st_size)

if __name__ == '__main__':
    for c in sys.argv[1:] or ['A', 'B', 'C']:
        build(c)
