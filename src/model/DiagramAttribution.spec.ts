import { describe, expect, it } from 'vitest';
import { attributionFromCustomContent, editorsFromVersions } from './DiagramAttribution';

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
    })).toEqual({
      customContentId: 'cc-1', version: 1, createdByAccountId: 'sam', lastUpdatedByAccountId: 'sam',
      createdAt: '2026-12-10T01:08:00Z',
    });
  });

  it('reads the date of the last save after the first one', () => {
    expect(attributionFromCustomContent({
      id: 'cc-1', authorId: 'sam', version: { number: 2, authorId: 'maya', createdAt: '2026-12-12T00:00:00Z' },
    })).toMatchObject({ lastUpdatedByAccountId: 'maya', updatedAt: '2026-12-12T00:00:00Z' });
  });
});

describe('editorsFromVersions', () => {
  it('counts the saves after the first one per person, latest editor first', () => {
    const save = (number: number, authorId: string) => ({ number, authorId, createdAt: `2026-12-1${number}T00:00:00Z` });
    // Confluence does not promise an order.
    expect(editorsFromVersions([save(1, 'sam'), save(3, 'alex'), save(5, 'maya'), save(2, 'maya'), save(4, 'sam')])).toEqual([
      { accountId: 'maya', edits: 2, lastEditedAt: '2026-12-15T00:00:00Z' },
      { accountId: 'sam', edits: 1, lastEditedAt: '2026-12-14T00:00:00Z' },
      { accountId: 'alex', edits: 1, lastEditedAt: '2026-12-13T00:00:00Z' },
    ]);
  });

  describe('a diagram converted from Lite, which Confluence files under the app', () => {
    const liteSource = {
      contentId: '1', version: 3, authorId: 'maker', createdAt: '2026-01-02T00:00:00.000Z',
      versionAuthorId: 'editor', versionCreatedAt: '2026-03-04T00:00:00.000Z',
    };
    const copy = {
      id: '2', authorId: 'app', createdAt: '2026-05-06T00:00:00.000Z',
      version: { number: 1, authorId: 'app', createdAt: '2026-05-06T00:00:00.000Z' },
      value: { liteSource },
    };

    it('credits the people and dates of the Lite original', () => {
      expect(attributionFromCustomContent(copy)).toEqual({
        customContentId: '2', version: 1, createdByAccountId: 'maker', lastUpdatedByAccountId: 'editor',
        createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-03-04T00:00:00.000Z',
      });
    });

    it('has no update date when the original was saved once', () => {
      const once = { ...liteSource, version: 1, versionAuthorId: 'maker' };
      expect(attributionFromCustomContent({ ...copy, value: { liteSource: once } })).not.toHaveProperty('updatedAt');
    });

    it('keeps the original maker and takes the real editor after a save on Full', () => {
      expect(attributionFromCustomContent({
        ...copy, version: { number: 2, authorId: 'full-editor', createdAt: '2026-07-08T00:00:00.000Z' },
      })).toMatchObject({
        createdByAccountId: 'maker', lastUpdatedByAccountId: 'full-editor', updatedAt: '2026-07-08T00:00:00.000Z',
      });
    });

    it('uses Confluence for a copy made before the original author was recorded', () => {
      expect(attributionFromCustomContent({ ...copy, value: { liteSource: { contentId: '1', version: 3 } } }))
        .toMatchObject({ createdByAccountId: 'app', lastUpdatedByAccountId: 'app' });
    });
  });
});
