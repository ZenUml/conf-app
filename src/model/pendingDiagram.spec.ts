import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  PENDING_FLAG_KEY,
  DRAFT_KEY_CONFIG_KEY,
  newPendingDraftKey,
  pendingMacroConfig,
  readPendingMacro,
  pendingDraftScope,
} from './pendingDiagram';

// Option D (owner 2026-12-05): a NEW diagram whose custom content could not be
// created is committed to the page as a flagged macro. Its config carries a
// random draftKey (never config.uuid, which is the Connect-era key that sends
// viewers into the legacy content-property lookup) and the flag.
describe('pending macro config', () => {
  it('builds a config with the flag and a draftKey and nothing that names content', () => {
    const key = newPendingDraftKey();
    const config = pendingMacroConfig(key, { graphEditorMode: 'board' });
    expect(config[PENDING_FLAG_KEY]).toBe('true');
    expect(config[DRAFT_KEY_CONFIG_KEY]).toBe(key);
    expect(config.graphEditorMode).toBe('board');
    expect(typeof config.updatedAt).toBe('string');
    expect(Object.keys(config)).not.toContain('uuid');
    expect(Object.keys(config)).not.toContain('customContentId');
  });

  it('generates distinct, safe draft keys', () => {
    const a = newPendingDraftKey();
    const b = newPendingDraftKey();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9-]{16,64}$/);
  });

  it('reads a flagged config back, with who added it and when', () => {
    const key = newPendingDraftKey();
    const config = pendingMacroConfig(key, { addedBy: '557058:abc', addedAt: '2026-12-05T01:02:03.000Z' });
    expect(readPendingMacro(config)).toEqual({ draftKey: key, addedBy: '557058:abc', addedAt: '2026-12-05T01:02:03.000Z' });
    expect(readPendingMacro(pendingMacroConfig(key))).toEqual({ draftKey: key });
  });

  it('ignores configs that are not flagged, carry a content id, or a malformed key', () => {
    expect(readPendingMacro(undefined)).toBeNull();
    expect(readPendingMacro({})).toBeNull();
    expect(readPendingMacro({ uuid: 'abc', contentNotSaved: 'true' })).toBeNull();
    expect(readPendingMacro({ contentNotSaved: 'false', draftKey: 'abcdefabcdefabcdef' })).toBeNull();
    expect(readPendingMacro({ contentNotSaved: 'true', draftKey: 'abcdefabcdefabcdef', customContentId: '123' })).toBeNull();
    expect(readPendingMacro({ contentNotSaved: 'true', draftKey: '../x' })).toBeNull();
  });

  it('keys the local draft by the macro, not by the page', () => {
    expect(pendingDraftScope('k-1234567890abcdef')).toBe('pending:k-1234567890abcdef');
  });
});

// A flagged macro must never reach the legacy content-property lookup
// (getContentPropertyV2 keyed by config.uuid) or orphan recovery: both viewer
// entries return through the pending branch before either runs.
describe('viewer routing order', () => {
  for (const file of ['src/forgeIndex.ts', 'src/forge-graph-viewer.ts']) {
    it(`${file} handles a flagged macro before the legacy and orphan paths`, () => {
      const src = readFileSync(resolve(process.cwd(), file), 'utf8');
      const pending = src.indexOf('mountPendingViewerIfFlagged(');
      expect(pending).toBeGreaterThan(-1);
      for (const later of ['getContentPropertyV2(', 'loadCustomContentWithOrphanRecovery(']) {
        const at = src.indexOf(later);
        if (at >= 0) expect(pending).toBeLessThan(at);
      }
    });
  }
});
