import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync(resolve(__dirname, '../../../../.github/workflows/mermaid-seq-loc-sync.yml'), 'utf8');
const published = ['12.4.0', '12.4.1', '12.10.0', '12.11.0-beta.1', '13.0.0-beta.8', '13.0.0', '13.1.0'];
const load = () => import('../../../../scripts/mermaid-seq-loc/build.mjs');

describe('weekly sync target version', () => {
  it('stays on the newest release that still ships the jison grammars', async () => {
    const { syncTarget } = await load();
    expect(syncTarget('13.0.0', published)).toEqual({ target: '12.10.0', removed: ['sequence', 'flowchart'] });
  });

  it('is the latest release while upstream still ships the grammars', async () => {
    const { syncTarget } = await load();
    expect(syncTarget('12.4.1', published)).toEqual({ target: '12.4.1', removed: [] });
  });

  it('fails when no published release has the grammars', async () => {
    const { syncTarget } = await load();
    expect(() => syncTarget('13.0.0', ['13.0.0'])).toThrow(/no published mermaid release/);
  });

  it('is what the workflow fetches, builds and installs', () => {
    expect(workflow).toContain('build.mjs --sync-target');
    for (const use of [
      '--fetch "${{ steps.versions.outputs.target }}"',
      'MERMAID_SEQ_LOC_VERSION: ${{ steps.versions.outputs.target }}',
      'pnpm add -w "mermaid@${{ steps.versions.outputs.target }}"',
    ]) expect(workflow).toContain(use);
  });
});
