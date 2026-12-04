// Lints the always-loaded agent text. Recurring failure modes of prose
// instructions become checks here instead of more prose:
// - AGENTS.md drifting from CLAUDE.md (Codex and Claude reading different rules)
// - the same section pasted twice
// - pointers to files that were moved or deleted
// - the root file growing back into a manual (see
//   docs/agents/instruction-ablation/RESULTS.md for why it was cut)
// - skills without the frontmatter that makes them discoverable
//
// Runs on every PR and every push to main (.github/workflows/agent-text.yml),
// including docs-only and skill-only changes that skip the unit job.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const claude = readFileSync(join(root, 'CLAUDE.md'), 'utf8');

/** Raise only with a reason in the PR: every line here is loaded into every agent session. */
const ROOT_CLAUDE_MD_MAX_BYTES = 12_000;

test('AGENTS.md is a symlink to CLAUDE.md', () => {
  const p = join(root, 'AGENTS.md');
  assert.ok(lstatSync(p).isSymbolicLink());
  assert.equal(readlinkSync(p), 'CLAUDE.md');
});

test(`root CLAUDE.md stays within ${ROOT_CLAUDE_MD_MAX_BYTES} bytes`, () => {
  assert.ok(Buffer.byteLength(claude) <= ROOT_CLAUDE_MD_MAX_BYTES, `${Buffer.byteLength(claude)} bytes`);
});

test('root CLAUDE.md has no duplicate headings', () => {
  const headings = claude.split('\n').filter((l) => /^#{1,6} /.test(l));
  assert.deepEqual(headings.filter((h, i) => headings.indexOf(h) !== i), []);
});

test('every repo path root CLAUDE.md points to exists', () => {
  const paths = new Set();
  for (const m of claude.matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)) if (!/^[a-z]+:/.test(m[1])) paths.add(m[1]);
  for (const m of claude.matchAll(/`((?:docs|scripts|src|functions|tests|\.claude|\.github|public)\/[^`*<>\s]+)`/g)) paths.add(m[1]);
  assert.deepEqual([...paths].filter((p) => !existsSync(join(root, p))), []);
});

test('no nested CLAUDE.md or AGENTS.md outside vendored drawio', () => {
  // functions/CLAUDE.md was removed: its one rule is tests/unit/pagesRoutesAllowlist.spec.ts.
  const nested = execFileSync('git', ['ls-files', '*/CLAUDE.md', '*/AGENTS.md'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter((f) => f && !f.startsWith('public/drawio/'));
  assert.deepEqual(nested, []);
});

test('every .claude/skills directory has a SKILL.md with name and description', () => {
  const dir = join(root, '.claude/skills');
  // Directories that hold shared data for several skills, not a skill.
  const SHARED_DATA = new Set(['customer-data']);
  const problems = [];
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory() || SHARED_DATA.has(d.name)) continue;
    const file = ['SKILL.md', 'skill.md'].map((f) => join(dir, d.name, f)).find((f) => existsSync(f));
    if (!file) { problems.push(`${d.name}: no SKILL.md`); continue; }
    const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(file, 'utf8'))?.[1] ?? '';
    if (!/^name:\s*\S/m.test(fm)) problems.push(`${d.name}: no name`);
    if (!/^description:\s*\S/m.test(fm)) problems.push(`${d.name}: no description`);
  }
  assert.deepEqual(problems, []);
});
