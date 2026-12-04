import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Replaces the manual "pre-commit discovery check" in
// docs/policies/client-privacy.md: no real Confluence tenant hostname may appear
// in a file tracked by this public repo. Real tenant data belongs in the
// private/ submodule. A new *.atlassian.net name must be one of ours or an
// obvious placeholder; add a placeholder below only if it is invented.

const root = resolve(__dirname, '..', '..');

// Our own sites and generic placeholders.
const ALLOWED_PREFIX = /^(example|tenant|your|zenuml|whimet|lite-|full-|dia-|asyncapi-|auth-state-|peng-dev|diagramly)/;
// Invented names used in tests and docs, plus one team member's internal dev site.
const ALLOWED = new Set(
  `1024 a a-b a1 acme alias alpha b badtype beta big broken c contoso-demo customer d danshuitaihejie e early ecosystem
   edge-in edge-out editor-preview-harness evil evil-zenuml examplecorp fabrikam-demo foo fresh gamma gone grow k m
   marketplace n new nobody nodate northwind-demo old old1 old2 one other other-site override real s site test
   trial-only two unknown x xxx z`.split(/\s+/),
);

const SKIP = /^(private\/|public\/drawio\/|vendor\/|pnpm-lock\.yaml$)|\.(png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|zip|gz|mp4|webm)$/i;

describe('client privacy: no real tenant hostnames in the public repo', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter((f) => f && !SKIP.test(f));

  it('scans the tracked files', () => {
    expect(files.length).toBeGreaterThan(1000);
  });

  it('every *.atlassian.net subdomain is ours or a placeholder', () => {
    const offenders: string[] = [];
    for (const f of files) {
      let text: string;
      try {
        text = readFileSync(resolve(root, f), 'utf8');
      } catch {
        continue; // deleted in the working tree, or a submodule directory
      }
      for (const m of text.matchAll(/([a-z0-9][a-z0-9-]*)\.atlassian\.net/gi)) {
        const sub = m[1].toLowerCase();
        if (!ALLOWED.has(sub) && !ALLOWED_PREFIX.test(sub)) offenders.push(`${f}: ${sub}`);
      }
    }
    expect(offenders, 'replace with a placeholder (example-tenant) or move to private/; see docs/policies/client-privacy.md').toEqual([]);
  });
});
