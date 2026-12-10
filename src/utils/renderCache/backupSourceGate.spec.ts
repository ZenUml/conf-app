import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  holdBackupForCachedRender,
  isBackupSourceConfirmed,
  _resetForTesting,
} from './backupSourceGate';

// Reproduced on full-stg (page 337772622, 2026-12-10): the macro editor modal
// primes the content-SWR cache with the PRE-edit doc when it opens. After
// Publish, the inline preview behind it reloads, renders that cached doc and
// emits diagramLoaded with the OLD source; the view-time backup then overwrote
// the PNG the save had just written. A plain viewer whose cache is older than
// someone else's save did the same.
const OLD = 'graph TD\n  A --> B';
const NEW = 'graph TD\n  A --> B\n  B --> C';

describe('backupSourceGate (view-time PNG backup vs the content-SWR cache)', () => {
  beforeEach(() => _resetForTesting());

  it('a render from a fetched doc (no cache hit) may be backed up', async () => {
    expect(await isBackupSourceConfirmed(NEW)).toBe(true);
  });

  it('a cache-hit render of an old doc is never backed up once the fetch returns newer content', async () => {
    const confirm = holdBackupForCachedRender();
    const oldRender = isBackupSourceConfirmed(OLD);
    confirm(NEW);
    expect(await oldRender).toBe(false);
    // the revalidate's re-mount of the fresh doc is still backed up
    expect(await isBackupSourceConfirmed(NEW)).toBe(true);
  });

  it('a cache-hit render waits for the revalidate instead of writing what it shows', async () => {
    const confirm = holdBackupForCachedRender();
    let settled = false;
    const pending = isBackupSourceConfirmed(OLD).then((v) => { settled = true; return v; });
    await Promise.resolve();
    expect(settled).toBe(false);
    confirm(OLD);
    expect(await pending).toBe(true);
  });

  it('a cache-hit render that the fetch confirms unchanged is still backed up (#212 backfill)', async () => {
    const confirm = holdBackupForCachedRender();
    confirm(OLD);
    expect(await isBackupSourceConfirmed(OLD)).toBe(true);
  });

  it('a cache-hit render whose revalidate fetch failed is not backed up', async () => {
    const confirm = holdBackupForCachedRender();
    confirm(undefined);
    expect(await isBackupSourceConfirmed(OLD)).toBe(false);
  });
});

describe('forgeIndex wiring', () => {
  const src = readFileSync(resolve(__dirname, '../../forgeIndex.ts'), 'utf8');

  it('holds the backup on the content-SWR cache-hit render', () => {
    const cacheHit = src.slice(src.indexOf('const cached = getCachedContent(customContentId);'));
    expect(cacheHit.indexOf('holdBackupForCachedRender(')).toBeGreaterThan(-1);
    expect(cacheHit.indexOf('holdBackupForCachedRender(')).toBeLessThan(cacheHit.indexOf('await mountSequenceViewer(viewerDoc'));
  });

  it('checks the rendered source before the diagramLoaded backup', () => {
    const fn = src.slice(src.indexOf('async function createAttachment('));
    expect(fn.indexOf('isBackupSourceConfirmed(')).toBeGreaterThan(-1);
    expect(fn.indexOf('isBackupSourceConfirmed(')).toBeLessThan(fn.indexOf('await createAttachmentIfContentChanged(code'));
  });
});
