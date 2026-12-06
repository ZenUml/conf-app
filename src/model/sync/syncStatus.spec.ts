import { describe, expect, it } from 'vitest';
import { syncTooltip } from './syncStatus';

// ADR-0013 5.6 / GLOSSARY: exact copy; tooltips state the status only.
describe('syncTooltip', () => {
  it.each([
    [{ state: 'syncing', operation: 'create' }, { icon: 'syncing', title: 'Syncing…' }],
    [{ state: 'not_synced', operation: 'create' }, { icon: 'not-synced', title: 'Not synced yet', body: 'This diagram is saved in this browser. Will retry later.' }],
    [{ state: 'not_synced', operation: 'update' }, { icon: 'not-synced', title: 'Not synced yet', body: 'Your latest changes are saved in this browser. Will retry later.' }],
    // Review item 3: its own state, not "Will retry later" (only the author can resolve it).
    [{ state: 'conflict', operation: 'update' }, { icon: 'not-synced', title: 'Not synced', body: 'A newer version was published. Open the diagram to choose.' }],
    [{ state: 'conflict', operation: 'create' }, { icon: 'not-synced', title: 'Not synced', body: 'A newer version was published. Open the diagram to choose.' }],
    [{ state: 'failed', operation: 'create' }, { icon: 'not-synced', title: 'Not synced', body: 'You don\'t have the "Add attachments" permission in this space. Ask a space admin.' }],
    [{ state: null, operation: null }, null],
    [{ state: 'synced', operation: 'create' }, null],
  ] as const)('%j', (status, expected) => {
    expect(syncTooltip(status as any)).toEqual(expected);
  });
});

describe('syncTooltip: refused', () => {
  it('says Confluence refused it and that only the author can publish again', () => {
    expect(syncTooltip({ state: 'refused', operation: 'create' } as any)).toEqual({ icon: 'not-synced', title: 'Not synced', body: 'Confluence refused this version. Open the diagram to publish it again.' });
  });
});
