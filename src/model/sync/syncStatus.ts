// The author-visible sync state of the macro in this iframe (ADR-0013 5.6,
// GLOSSARY "Sync state"). Set only from the author's own local copy, so other
// viewers never see anyone's unsynced state (P4). Tooltips state the status
// and, for a new diagram, that only the author can see it; Failed (E1) alone
// names a cause and who can fix it.
import { reactive } from 'vue';
import type { SyncState } from './backgroundSync';
import type { LocalCopyOperation } from './localCopy';

export interface SyncStatus {
  state: SyncState | null;
  operation: LocalCopyOperation | null;
  /** Source text of the kept copy, for the copy action of no_edit_permission. */
  source?: string | null;
}

export const syncStatus = reactive<SyncStatus>({ state: null, operation: null, source: null });

export function setSyncStatus(
  state: SyncState | null,
  operation: LocalCopyOperation | null = syncStatus.operation,
  source: string | null | undefined = syncStatus.source,
): void {
  syncStatus.state = state === 'synced' ? null : state;
  syncStatus.operation = syncStatus.state ? operation : null;
  syncStatus.source = syncStatus.state ? (source ?? null) : null;
}

/** The text a person would paste back into the editor: the diagram source. */
export function localCopySource(body: Record<string, any> | null | undefined): string {
  if (!body) return '';
  for (const key of ['code', 'mermaidCode', 'graphXml']) {
    if (typeof body[key] === 'string' && body[key]) return body[key];
  }
  return JSON.stringify(body, null, 2);
}

export const SYNC_COPY = {
  syncing: 'Syncing…',
  notSyncedTitle: 'Not synced yet',
  // A new diagram that is not on Confluence shows nothing to other people
  // (ADR-0013 5.4), so the author is told. Only for operation `create`: after a
  // failed edit they still see the last synced version.
  notSyncedCreate: 'Only you can see this diagram. It is saved in this browser. Will retry later.',
  notSyncedEdit: 'Your latest changes are saved in this browser. Will retry later.',
  failedTitle: 'Not synced',
  failedNoPermissionCreate: 'Only you can see this diagram. Ask a space admin for the "Add attachments" permission, then open this page again in this browser.',
  failedNoPermission: 'You don\'t have the "Add attachments" permission in this space. Ask a space admin.',
  // Figma 03.09 C1 and R2 (owner decision 2026-12-06).
  conflictTitle: 'Newer version on Confluence',
  conflict: 'Someone published this diagram after your change. Open it to keep yours or theirs.',
  refused: "Confluence didn't accept this version. Open the diagram to copy your changes or send feedback.",
  // #1604: the write gate answered "cannot update" for this page.
  noEditPermissionTitle: 'No edit permission',
  noEditPermission: 'You no longer have permission to edit this page. Your unsynced change is kept in this browser. Click to copy its source.',
  copied: 'Source copied',
} as const;

// The two P3 interruptions and the refusal at Publish are the editor notice
// in utils/saveFailureNotice.ts (Figma 03.09 R1, P3a, P3b).

export interface SyncTooltip {
  icon: 'syncing' | 'not-synced';
  title: string;
  body?: string;
  /** A click on the icon runs this. */
  action?: 'copy-source';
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
        body: status.operation === 'create' ? SYNC_COPY.notSyncedCreate : SYNC_COPY.notSyncedEdit,
      };
    case 'failed':
      return {
        icon: 'not-synced',
        title: SYNC_COPY.failedTitle,
        body: status.operation === 'create' ? SYNC_COPY.failedNoPermissionCreate : SYNC_COPY.failedNoPermission,
      };
    case 'no_edit_permission':
      return { icon: 'not-synced', title: SYNC_COPY.noEditPermissionTitle, body: SYNC_COPY.noEditPermission, action: 'copy-source' };
    default:
      return null;
  }
}
