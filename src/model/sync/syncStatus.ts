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
  // Figma 03.09 C1 and R2 (owner decision 2026-12-06).
  conflictTitle: 'Newer version on Confluence',
  conflict: 'Someone published this diagram after your change. Open it to keep yours or theirs.',
  refused: "Confluence didn't accept this version. Open the diagram to copy your changes or send feedback.",
} as const;

// The two P3 interruptions and the refusal at Publish are the editor notice
// in utils/saveFailureNotice.ts (Figma 03.09 R1, P3a, P3b).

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
      return { icon: 'not-synced', title: SYNC_COPY.conflictTitle, body: SYNC_COPY.conflict };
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
