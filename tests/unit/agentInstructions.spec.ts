import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Lints the always-loaded agent text. Recurring failure modes of prose
// instructions become checks here instead of more prose:
// - AGENTS.md drifting from CLAUDE.md (Codex and Claude reading different rules)
// - the same section pasted twice
// - pointers to files that were moved or deleted
// - the root file growing back into a manual (see
//   docs/agents/instruction-ablation/RESULTS.md for why it was cut)
// - skills without the frontmatter that makes them discoverable

const root = resolve(__dirname, '..', '..');
const claude = readFileSync(join(root, 'CLAUDE.md'), 'utf8');

/** Raise only with a reason in the PR: every line here is loaded into every agent session. */
const ROOT_CLAUDE_MD_MAX_BYTES = 12_000;

describe('root CLAUDE.md / AGENTS.md', () => {
  it('AGENTS.md is a symlink to CLAUDE.md', () => {
    const p = join(root, 'AGENTS.md');
    expect(lstatSync(p).isSymbolicLink()).toBe(true);
    expect(readlinkSync(p)).toBe('CLAUDE.md');
  });

  it(`stays within ${ROOT_CLAUDE_MD_MAX_BYTES} bytes`, () => {
    expect(Buffer.byteLength(claude)).toBeLessThanOrEqual(ROOT_CLAUDE_MD_MAX_BYTES);
  });

  it('has no duplicate headings', () => {
    const headings = claude.split('\n').filter((l) => /^#{1,6} /.test(l));
    const dupes = headings.filter((h, i) => headings.indexOf(h) !== i);
    expect(dupes).toEqual([]);
  });

  it('every repo path it points to exists', () => {
    const paths = new Set<string>();
    for (const m of claude.matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)) if (!/^[a-z]+:/.test(m[1])) paths.add(m[1]);
    for (const m of claude.matchAll(/`((?:docs|scripts|src|functions|tests|\.claude|\.github|public)\/[^`*<>\s]+)`/g)) paths.add(m[1]);
    const missing = [...paths].filter((p) => !existsSync(join(root, p)));
    expect(missing).toEqual([]);
  });
});

describe('no nested CLAUDE.md outside vendored code', () => {
  // functions/CLAUDE.md was removed: its one rule is tests/unit/pagesRoutesAllowlist.spec.ts.
  it('only public/drawio carries nested CLAUDE.md files', () => {
    const nested = execFileSync('git', ['ls-files', '*/CLAUDE.md', '*/AGENTS.md'], { cwd: root, encoding: 'utf8' })
      .split('\n')
      .filter((f) => f && !f.startsWith('public/drawio/'));
    expect(nested).toEqual([]);
  });
});

describe('.claude/skills', () => {
  const dir = join(root, '.claude/skills');
  // Directories that hold shared data for several skills, not a skill.
  const SHARED_DATA = new Set(['customer-data']);
  const skills = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !SHARED_DATA.has(d.name))
    .map((d) => d.name);

  it.each(skills)('%s has a SKILL.md with name and description frontmatter', (name) => {
    const file = ['SKILL.md', 'skill.md'].map((f) => join(dir, name, f)).find((f) => existsSync(f));
    expect(file, `${name} has no SKILL.md`).toBeTruthy();
    const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(file!, 'utf8'))?.[1] ?? '';
    expect(fm).toMatch(/^name:\s*\S/m);
    expect(fm).toMatch(/^description:\s*\S/m);
  });
});
