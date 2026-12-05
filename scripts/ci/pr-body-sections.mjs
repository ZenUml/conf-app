#!/usr/bin/env node
// Fails a PR whose description lacks a required section. Replaces the prose
// rule "every PR description must have a Persisted data changes section"
// (formerly in CLAUDE.md). Bots are exempt.
//
// Usage (CI): PR_BODY="$BODY" PR_AUTHOR="$LOGIN" node scripts/ci/pr-body-sections.mjs

export const REQUIRED_SECTIONS = [
  {
    heading: /^#{2,3}\s+Persisted data changes\s*$/im,
    name: 'Persisted data changes',
    hint: 'list each change to data stored in Confluence or Cloudflare (D1, KV, R2), whether it needs migration, and whether a revert is safe; write "None" when nothing persisted changes',
  },
];

/** Returns the list of problems; empty means the body passes. */
export function checkPrBody(body, author = '') {
  if (/\[bot\]$/.test(author)) return [];
  const text = (body ?? '').replace(/<!--[\s\S]*?-->/g, '');
  const problems = [];
  for (const s of REQUIRED_SECTIONS) {
    const m = s.heading.exec(text);
    if (!m) {
      problems.push(`missing "## ${s.name}" section: ${s.hint}`);
      continue;
    }
    const rest = text.slice(m.index + m[0].length);
    const next = rest.search(/^#{1,3}\s/m);
    const content = (next === -1 ? rest : rest.slice(0, next)).trim();
    if (!content) problems.push(`"## ${s.name}" is empty: ${s.hint}`);
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = checkPrBody(process.env.PR_BODY, process.env.PR_AUTHOR);
  for (const p of problems) console.log(`::error title=PR body::${p}`);
  process.exit(problems.length ? 1 : 0);
}
