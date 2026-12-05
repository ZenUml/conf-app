// The author-visible sync state of the macro in this iframe (ADR-0013 5.6,
// GLOSSARY "Sync state"). Set only from the author's own local copy, so other
// viewers never see anyone's unsynced state (P4). Tooltips state the status
// only; Failed (E1) alone names a cause and who can fix it.
import { reactive } from 'vue';
import type { SyncState } from './backgroundSync';
import type { LocalCopyOperation } from './localCopy';

export interface SyncStatus {
  state: SyncState | null;
  operation: LocalCopyOperation | null;
}

export const syncStatus = reactive<SyncStatus>({ state: null, operation: null });

export function setSyncStatus(state: SyncState | null, operation: LocalCopyOperation | null = syncStatus.operation): void {
  syncStatus.state = state === 'synced' ? null : state;
  syncStatus.operation = syncStatus.state ? operation : null;
}

export const SYNC_COPY = {
  syncing: 'Syncing…',
  notSyncedTitle: 'Not synced yet',
  notSyncedCreate: 'This diagram is saved in this browser. Will retry later.',
  notSyncedEdit: 'Your latest changes are saved in this browser. Will retry later.',
  failedTitle: 'Not synced',
  failedNoPermission: 'You don\'t have the "Add attachments" permission in this space. Ask a space admin.',
  conflict: 'A newer version was published. Open the diagram to choose.',
  refused: 'Confluence refused this version. Open the diagram to publish it again.',
} as const;

/**
 * P3, the one interruption: Publish could not keep even a local copy, so the
 * editor stays open with the work in it.
 */
export const LOCAL_COPY_FAILED_MESSAGE =
  "Couldn't save your changes to Confluence or in this browser. Keep this editor open and publish again, or copy your changes.";

/** P3 (G1): the typing draft could not be written; shown once per editor session. */
export const DRAFT_WRITE_FAILED_MESSAGE =
  "This browser isn't keeping a copy of your changes (its storage is full or blocked). Publish to save them.";

export interface SyncTooltip {
  icon: 'syncing' | 'not-synced';
  title: string;
  body?: string;
}

export function syncTooltip(status: SyncStatus): SyncTooltip | null {
  switch (status.state) {
    case 'syncing':
      return { icon: 'syncing', title: SYNC_COPY.syncing };
    case 'conflict':
      // Review item 3: only the author can resolve it, so it says so.
      return { icon: 'not-synced', title: SYNC_COPY.failedTitle, body: SYNC_COPY.conflict };
    case 'refused':
      return { icon: 'not-synced', title: SYNC_COPY.failedTitle, body: SYNC_COPY.refused };
    case 'not_synced':
      return {
        icon: 'not-synced',
        title: SYNC_COPY.notSyncedTitle,
        body: status.operation === 'update' ? SYNC_COPY.notSyncedEdit : SYNC_COPY.notSyncedCreate,
      };
    case 'failed':
      return { icon: 'not-synced', title: SYNC_COPY.failedTitle, body: SYNC_COPY.failedNoPermission };
    default:
      return null;
  }
}
