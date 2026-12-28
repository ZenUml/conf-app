/**
 * Browser side of the page backup rule (src/lib/pageBackupRule.ts): where each
 * loaded diagram lives, and whether this page is open in the page editor.
 */
import forgeGlobal from '@/model/globals/forgeGlobal';
import { confirmPageBackup, isCurrentPublisher, pageBackupScope, type BackupHome } from '@/lib/pageBackupRule';

interface LoadedHome { home: BackupHome | undefined; contentId: string }

const homes = new Map<string, LoadedHome>();
const confirmed = new Map<string, Promise<boolean>>();

/**
 * Called by the loader. `macroContentId` is the id the macro refers to, which
 * names its backups; `contentId` is the record that was loaded for it, another
 * one after a deleted diagram was recovered from this page.
 */
export function rememberBackupHome(macroContentId: string, home: BackupHome | undefined, contentId = macroContentId): void {
  homes.set(String(macroContentId), { home, contentId: String(contentId) });
}

export function loadedBackupHome(macroContentId: string): BackupHome | undefined {
  return homes.get(String(macroContentId))?.home;
}

/** The loaded record's id when it is not the one the macro refers to. */
export function recoveredContentId(macroContentId: string): string | undefined {
  const id = homes.get(String(macroContentId))?.contentId;
  return id === String(macroContentId) ? undefined : id;
}

/**
 * Forge sets `extension.isEditing` for a macro shown inside the page editor and
 * for the dialogs opened from it, never on the published page (captured on both
 * in docs/superpowers/plans/2026-07-18-job-b-spike-findings.md, Q1). Confluence
 * opens that editor only for somebody who can edit the page.
 */
export function isEditingHostPage(): boolean {
  return forgeGlobal.forgeContext?.extension?.isEditing === true;
}

const publishers = new Map<string, Promise<boolean>>();

/** A blog post shows diagrams too, and Confluence has no /pages/{id} for one. */
function hostKind(): BackupHome['kind'] {
  return forgeGlobal.forgeContext?.extension?.content?.type === 'blogpost' ? 'blogpost' : 'page';
}

export function editingOrPublishing(hostPageId: string): boolean | Promise<boolean> {
  if (isEditingHostPage()) return true;
  const accountId = forgeGlobal.forgeContext?.accountId;
  if (!accountId) return false;
  const key = `${hostPageId}:${accountId}`;
  const known = publishers.get(key);
  if (known) return known;
  const answer = import('@forge/bridge').then(async ({ requestConfluence }) => {
    const collection = hostKind() === 'blogpost' ? 'blogposts' : 'pages';
    const response = await requestConfluence(`/wiki/api/v2/${collection}/${encodeURIComponent(hostPageId)}`);
    return response.ok && isCurrentPublisher(await response.json(), accountId);
  }).catch(() => false);
  publishers.set(key, answer);
  return answer;
}

export function pageBackupScopeHere(hostPageId: string, home: BackupHome | undefined) {
  return pageBackupScope({ hostPageId, home, editing: isEditingHostPage() });
}

/** The source and image backups of one macro share one answer per page load. */
export function mayWritePageBackup(hostPageId: string, contentId: string, home: BackupHome | undefined): Promise<boolean> {
  const key = `${hostPageId}:${contentId}`;
  const known = confirmed.get(key);
  if (known) return known;
  const answer = import('@forge/bridge').then(({ requestConfluence }) => confirmPageBackup({
    hostPageId, contentId, home, editing: () => editingOrPublishing(hostPageId),
    hostKind: hostKind(),
    read: (path) => requestConfluence(`/wiki${path}`),
  })).then((refusal) => {
    if (refusal) console.debug(`[page backup] not written: ${refusal}`);
    return !refusal;
  });
  confirmed.set(key, answer);
  return answer;
}

export function _resetForTesting(): void {
  publishers.clear();
  homes.clear();
  confirmed.clear();
}
