import { describe, expect, it } from 'vitest';
import { syncTooltip } from './syncStatus';

// ADR-0013 5.6 / GLOSSARY: exact copy; tooltips state the status only.
describe('syncTooltip', () => {
  it.each([
    [{ state: 'syncing', operation: 'create' }, { icon: 'syncing', title: 'Syncing…' }],
    [{ state: 'not_synced', operation: 'create' }, { icon: 'not-synced', title: 'Not synced yet', body: 'Only you can see this diagram. It is saved in this browser. Will retry later.' }],
    [{ state: 'not_synced', operation: 'update' }, { icon: 'not-synced', title: 'Not synced yet', body: 'Your latest changes are saved in this browser. Will retry later.' }],
    // Review item 3: its own state, not "Will retry later" (only the author can resolve it).
    // Copy: Figma 03.09 C1 (owner decision 2026-12-06).
    [{ state: 'conflict', operation: 'update' }, { icon: 'not-synced', title: 'Newer version on Confluence', body: 'Someone published this diagram after your change. Open it to keep yours or theirs.' }],
    [{ state: 'conflict', operation: 'create' }, { icon: 'not-synced', title: 'Newer version on Confluence', body: 'Someone published this diagram after your change. Open it to keep yours or theirs.' }],
    [{ state: 'failed', operation: 'create' }, { icon: 'not-synced', title: 'Not synced', body: 'Only you can see this diagram. Ask a space admin for the "Add attachments" permission, then open this page again in this browser.' }],
    // An edit that Failed: others still see the last synced version, so never "only you".
    [{ state: 'failed', operation: 'update' }, { icon: 'not-synced', title: 'Not synced', body: 'You don\'t have the "Add attachments" permission in this space. Ask a space admin.' }],
    // Unknown operation: do not claim "only you".
    [{ state: 'failed', operation: null }, { icon: 'not-synced', title: 'Not synced', body: 'You don\'t have the "Add attachments" permission in this space. Ask a space admin.' }],
    [{ state: 'not_synced', operation: null }, { icon: 'not-synced', title: 'Not synced yet', body: 'Your latest changes are saved in this browser. Will retry later.' }],
    [{ state: null, operation: null }, null],
    [{ state: 'synced', operation: 'create' }, null],
  ] as const)('%j', (status, expected) => {
    expect(syncTooltip(status as any)).toEqual(expected);
  });
});

describe('syncTooltip: refused', () => {
  // Copy: Figma 03.09 R2 (owner decision 2026-12-06).
  it("says Confluence didn't accept it and points to copy or feedback, not to publishing again (R1 says that will not help)", () => {
    expect(syncTooltip({ state: 'refused', operation: 'create' } as any)).toEqual({ icon: 'not-synced', title: 'Not synced', body: "Confluence didn't accept this version. Open the diagram to copy your changes or send feedback." });
  });
});

describe('syncTooltip: no page edit permission (#1604)', () => {
  it('says the user can no longer edit the page, that the change is kept here, and how to copy it; never "will retry"', () => {
    const t = syncTooltip({ state: 'no_edit_permission', operation: 'update' } as any);
    expect(t).toEqual({
      icon: 'not-synced',
      title: 'No edit permission',
      body: "You no longer have permission to edit this page. Your unsynced change is kept in this browser. Click to copy its source.",
      action: 'copy-source',
    });
    expect(JSON.stringify(t)).not.toMatch(/retry/i);
  });
});
