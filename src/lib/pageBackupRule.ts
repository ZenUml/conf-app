/**
 * When may a page keep a backup (source snapshot or image) of a diagram?
 *
 * | The diagram lives on | Who, doing what | Space | Its page and the pages above | Backup |
 * |---|---|---|---|---|
 * | this page | anyone | not asked | not asked | written, as before |
 * | another page | other readers | not asked | not asked | not written |
 * | another page | editor or current publisher | same as this page | all open to view | written |
 * | another page | editor or current publisher | same as this page | one limits who can view | not written |
 * | another page | editor or current publisher | another one | not asked | not written |
 * | another page | editor or current publisher | cannot be determined | not asked | not written |
 * | another page | editor or current publisher | same as this page | cannot be determined | not written |
 *
 * The one rule for both kinds of backup, in the browser and in the backend
 * (functions/forge-upload-attachment.ts). It has no imports, so both can run
 * it; each passes its own `read` and its own answer to "editing". Existing
 * backups are left alone.
 */

export interface BackupHome { id: string; kind: 'page' | 'blogpost' }

export function isCurrentPublisher(page: { version?: { authorId?: string } } | undefined, accountId?: string): boolean {
  return !!accountId && page?.version?.authorId === accountId;
}

export type PageBackupRefusal = 'home_unknown' | 'not_editing' | 'other_space' | 'source_restricted' | 'source_unknown';

/** Path under the Confluence context, for example `/api/v2/pages/1`. */
type Read = (path: string) => Promise<Response>;

/** The page or blog post that holds a custom content record. */
export function backupHomeOf(content: { pageId?: unknown; blogPostId?: unknown } | null | undefined): BackupHome | undefined {
  if (content?.pageId) return { id: String(content.pageId), kind: 'page' };
  if (content?.blogPostId) return { id: String(content.blogPostId), kind: 'blogpost' };
  return undefined;
}

/**
 * The part of the rule that needs no request. `confirm`: a backup may be
 * written, but call `confirmPageBackup` first, and only once there is
 * something to write.
 */
export function pageBackupScope(p: { hostPageId: string; home: BackupHome | undefined; editing: boolean }): 'here' | 'not_editing' | 'confirm' {
  if (!p.home) return 'confirm';
  if (p.home.id === String(p.hostPageId)) return 'here';
  return p.editing ? 'confirm' : 'not_editing';
}

/** The whole rule. Resolves to undefined when the backup may be written; never throws. */
export async function confirmPageBackup(p: {
  hostPageId: string;
  /** What shows the diagram: a page unless said otherwise. */
  hostKind?: BackupHome['kind'];
  contentId: string;
  home: BackupHome | undefined;
  editing: () => boolean | Promise<boolean>;
  read: Read;
}): Promise<PageBackupRefusal | undefined> {
  const json = async (path: string): Promise<any> => {
    try {
      const response = await p.read(path);
      return response.ok ? await response.json() : undefined;
    } catch {
      return undefined;
    }
  };
  const home = p.home ?? backupHomeOf(await json(`/api/v2/custom-content/${encodeURIComponent(p.contentId)}`));
  if (!home) return 'home_unknown';
  if (home.id === String(p.hostPageId)) return undefined;
  if (!(await p.editing())) return 'not_editing';
  const host: BackupHome = { id: String(p.hostPageId), kind: p.hostKind ?? 'page' };
  return (await spaceRefusal(host, home, json)) ?? sourceRefusal(home, json);
}

/**
 * Backend only: the diagram record an attachment is named after. `contentId` is
 * accepted in its place only when the named record cannot be read and the other
 * one says it stands in for it (`body.id`, see ApWrapper2.probeOrphanRecovery).
 */
export async function readBackupSource(
  attachmentName: string,
  contentId: string | undefined,
  read: Read,
): Promise<{ id: string; content: any; home: BackupHome | undefined } | undefined> {
  const id = /^zenuml-(\d+)\.(?:png|json)$/.exec(attachmentName)?.[1];
  if (!id) return undefined;
  const load = async (recordId: string): Promise<any> => {
    try {
      const response = await read(`/api/v2/custom-content/${recordId}?body-format=raw`);
      return response.ok ? await response.json() : undefined;
    } catch {
      return undefined;
    }
  };
  const named = await load(id);
  if (named) return { id, content: named, home: backupHomeOf(named) };
  if (!contentId || !/^\d+$/.test(contentId)) return undefined;
  const standIn = await load(contentId);
  try {
    if (String(JSON.parse(standIn.body.raw.value).id) !== id) return undefined;
  } catch {
    return undefined;
  }
  return { id: contentId, content: standIn, home: backupHomeOf(standIn) };
}

// `embed` (a Smart Link in the page tree) has no restriction lookup.
const COLLECTION: Record<string, string> = {
  page: 'pages', blogpost: 'blogposts', folder: 'folders', whiteboard: 'whiteboards', database: 'databases',
};

async function spaceRefusal(host: BackupHome, home: BackupHome, json: (path: string) => Promise<any>): Promise<PageBackupRefusal | undefined> {
  const [here, there] = await Promise.all([host, home].map(async ({ id, kind }) =>
    (await json(`/api/v2/${COLLECTION[kind]}/${encodeURIComponent(id)}`))?.spaceId));
  if (!here || !there) return 'source_unknown';
  return String(here) === String(there) ? undefined : 'other_space';
}

/**
 * `restriction-state` answers for one item only ("Inherited restrictions are
 * not included"), so every ancestor is asked too.
 */
async function sourceRefusal(home: BackupHome, json: (path: string) => Promise<any>): Promise<PageBackupRefusal | undefined> {
  const stateOf = async (item: { id?: unknown; type?: unknown }): Promise<PageBackupRefusal | undefined> => {
    const collection = COLLECTION[String(item?.type)];
    if (!collection || !item?.id) return 'source_unknown';
    const state = (await json(`/api/v2/${collection}/${encodeURIComponent(String(item.id))}/restriction-state`))?.state;
    if (state === 'OPEN' || state === 'EDIT_RESTRICTED') return undefined;
    return state === 'VIEW_RESTRICTED' ? 'source_restricted' : 'source_unknown';
  };
  const above = async (): Promise<Array<PageBackupRefusal | undefined>> => {
    if (home.kind === 'blogpost') return [];
    const limit = 250;
    const answer = await json(`/api/v2/pages/${encodeURIComponent(home.id)}/ancestors?limit=${limit}`);
    // A full answer may have left ancestors out, with or without a next link.
    if (!Array.isArray(answer?.results) || answer.results.length >= limit || answer._links?.next) return ['source_unknown'];
    return Promise.all(answer.results.map(stateOf));
  };
  const [own, ancestors] = await Promise.all([stateOf({ id: home.id, type: home.kind }), above()]);
  const refusals = [own, ...ancestors];
  return refusals.find((r) => r === 'source_restricted') ?? refusals.find(Boolean);
}
