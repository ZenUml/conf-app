import { describe, expect, it } from 'vitest';
import { attributionFromCustomContent } from './DiagramAttribution';

describe('attributionFromCustomContent', () => {
  it('extracts immutable creator and current updater IDs without changing diagram content', () => {
    expect(attributionFromCustomContent({
      id: 123,
      authorId: ' creator-a ',
      version: { authorId: ' updater-a ' },
    })).toEqual({
      customContentId: '123',
      createdByAccountId: 'creator-a',
      lastUpdatedByAccountId: 'updater-a',
    });
  });

  it('keeps same creator/updater IDs for the view layer to collapse', () => {
    expect(attributionFromCustomContent({
      id: 'cc-1', authorId: 'person-a', version: { authorId: 'person-a' },
    })).toEqual({ customContentId: 'cc-1', createdByAccountId: 'person-a', lastUpdatedByAccountId: 'person-a' });
  });

  it('omits missing people and refuses an empty content identity', () => {
    expect(attributionFromCustomContent({ id: 'cc-1', authorId: '', version: {} })).toEqual({ customContentId: 'cc-1' });
    expect(attributionFromCustomContent({ id: '', authorId: 'person-a', version: {} })).toBeNull();
  });

  it('reads the creation date and stops there for a diagram saved once', () => {
    expect(attributionFromCustomContent({
      id: 'cc-1', authorId: 'sam', createdAt: '2026-12-10T01:08:00Z',
      version: { number: 1, authorId: 'sam', createdAt: '2026-12-10T01:08:01Z' },
      versions: { results: [{ number: 1, authorId: 'sam', createdAt: '2026-12-10T01:08:01Z' }], meta: { hasMore: false } },
    })).toEqual({
      customContentId: 'cc-1', createdByAccountId: 'sam', lastUpdatedByAccountId: 'sam',
      createdAt: '2026-12-10T01:08:00Z',
    });
  });

  it('counts the saves after the first one per person, latest editor first', () => {
    const save = (number: number, authorId: string) => ({ number, authorId, createdAt: `2026-12-1${number}T00:00:00Z` });
    expect(attributionFromCustomContent({
      id: 'cc-1', authorId: 'sam', createdAt: '2026-12-11T00:00:00Z',
      version: save(5, 'maya'),
      // Confluence does not promise an order.
      versions: { results: [save(1, 'sam'), save(3, 'alex'), save(5, 'maya'), save(2, 'maya'), save(4, 'sam')], meta: { hasMore: false } },
    })).toMatchObject({
      createdAt: '2026-12-11T00:00:00Z',
      updatedAt: '2026-12-15T00:00:00Z',
      editors: [
        { accountId: 'maya', edits: 2, lastEditedAt: '2026-12-15T00:00:00Z' },
        { accountId: 'sam', edits: 1, lastEditedAt: '2026-12-14T00:00:00Z' },
        { accountId: 'alex', edits: 1, lastEditedAt: '2026-12-13T00:00:00Z' },
      ],
    });
  });

  it('says when Confluence returned only the latest versions', () => {
    const latest = { number: 80, authorId: 'maya', createdAt: '2026-12-12T00:00:00Z' };
    expect(attributionFromCustomContent({
      id: 'cc-1', authorId: 'sam', version: latest, versions: { results: [latest], meta: { hasMore: true } },
    })).toMatchObject({ olderEditsOmitted: true });
  });

  it('keeps the date without a list when a save response carries no versions', () => {
    const result = attributionFromCustomContent({
      id: 'cc-1', authorId: 'sam', version: { number: 2, authorId: 'maya', createdAt: '2026-12-12T00:00:00Z' },
    });
    expect(result).toMatchObject({ updatedAt: '2026-12-12T00:00:00Z' });
    expect(result).not.toHaveProperty('editors');
  });
});
