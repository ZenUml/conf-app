// Confluence calls for diagram comments (#1047), made as the current user.
//
// A diagram comment is a footer comment on the page (or blog post) that holds
// the macro. Its last paragraph links back to the diagram; that link is how a
// comment is tied to one diagram (see commentBody.ts).
import { requestConfluenceJson } from '@/utils/byline/confluenceRequest';
import { readComment, replyText, type CommentReply, type DiagramComment } from './commentBody';

/** The page or blog post that holds the macro. An Embed's comments go on its host page too. */
export interface CommentHost {
  id: string;
  kind: 'page' | 'blogpost';
}

export function commentHostOf(context: { extension?: { content?: { id?: unknown; type?: unknown } } }): CommentHost {
  const content = context.extension?.content;
  if (!content?.id) throw new Error('diagram comments: the macro has no host content id');
  return { id: String(content.id), kind: content.type === 'blogpost' ? 'blogpost' : 'page' };
}

const collection = (host: CommentHost) => (host.kind === 'blogpost' ? 'blogposts' : 'pages');

export class ConfluenceStatusError extends Error {
  constructor(readonly status: number, url: string) {
    super(`Confluence answered ${status} for ${url}`);
    this.name = 'ConfluenceStatusError';
  }
}

async function getJson<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await requestConfluenceJson(url, method, body);
  if (!res.ok) throw new ConfluenceStatusError(res.status, url);
  return (await res.json()) as T;
}

/** What the current user may do on the host page. Read once, from one `operations` call. */
export interface CommentPermissions {
  /** Add comments and replies. */
  comment: boolean;
  /** Edit the page: resolve, reopen and move pins (they are kept in a page property). */
  edit: boolean;
}

export async function readPermissions(host: CommentHost): Promise<CommentPermissions> {
  const data = await getJson<{ operations: Array<{ operation: string; targetType: string }> }>(
    `/wiki/api/v2/${collection(host)}/${host.id}/operations`,
  );
  const has = (operation: string, targetType: string) =>
    data.operations.some(op => op.operation === operation && op.targetType === targetType);
  return { comment: has('create', 'comment'), edit: has('update', host.kind) };
}

/** One diagram comment and the Confluence replies under it. */
export interface DiagramThread {
  root: DiagramComment;
  replies: CommentReply[];
}

interface RawV1Comment {
  id: string;
  ancestors?: Array<{ id: string }>;
  extensions?: { location?: string };
  history?: { createdDate?: string; createdBy?: { accountId?: string } };
  version: { when: string; by?: { accountId?: string } };
  body: { atlas_doc_format: { value: string } };
}

/**
 * Every diagram thread on the host page, for all its diagrams, oldest first,
 * with replies. One request per 100 comments: Confluence's v1 child-comment
 * list returns top-level comments and replies together (depth=all). Footer
 * comments only; a top-level comment without a diagram link is not a thread.
 */
export async function readPageThreads(host: CommentHost): Promise<DiagramThread[]> {
  const raws: RawV1Comment[] = [];
  let url: string | undefined =
    `/wiki/rest/api/content/${host.id}/child/comment?depth=all&limit=100` +
    '&expand=body.atlas_doc_format,version,ancestors,history,extensions.location';
  while (url) {
    const data: { results: RawV1Comment[]; _links: { next?: string } } = await getJson(url);
    raws.push(...data.results);
    // v1 `next` is relative to /wiki.
    url = data._links.next ? `/wiki${data._links.next.replace(/^\/wiki/, '')}` : undefined;
  }
  const authorOf = (raw: RawV1Comment) => raw.history?.createdBy?.accountId ?? raw.version.by?.accountId ?? '';
  const createdOf = (raw: RawV1Comment) => raw.history?.createdDate ?? raw.version.when;
  const adfOf = (raw: RawV1Comment) => JSON.parse(raw.body.atlas_doc_format.value);

  const threads = new Map<string, DiagramThread>();
  for (const raw of raws) {
    if ((raw.extensions?.location ?? 'footer') !== 'footer' || raw.ancestors?.length) continue;
    const root = readComment({ id: raw.id, authorId: authorOf(raw), createdAt: createdOf(raw), adf: adfOf(raw) });
    if (root) threads.set(root.id, { root, replies: [] });
  }
  for (const raw of raws) {
    const rootId = raw.ancestors?.[0]?.id;
    const thread = rootId ? threads.get(rootId) : undefined;
    if (thread) thread.replies.push({ id: raw.id, authorId: authorOf(raw), createdAt: createdOf(raw), text: replyText(adfOf(raw)) });
  }
  const byTime = (a: { createdAt: string }, b: { createdAt: string }) => a.createdAt.localeCompare(b.createdAt);
  const list = [...threads.values()].sort((a, b) => byTime(a.root, b.root));
  for (const thread of list) thread.replies.sort(byTime);
  return list;
}

export interface ConfluenceUser {
  accountId: string;
  displayName: string;
  /** 'app' for an app account: a diagram written asApp (sample page, Lite-to-Full conversion). */
  accountType: string;
}

export async function readUsers(accountIds: string[]): Promise<Map<string, ConfluenceUser>> {
  const unique = [...new Set(accountIds)];
  if (!unique.length) return new Map();
  const data = await getJson<{ results: ConfluenceUser[] }>('/wiki/api/v2/users-bulk', 'POST', { accountIds: unique });
  return new Map(data.results.map(u => [u.accountId, u]));
}

/**
 * How a post ended.
 * - posted: Confluence saved it. `readBack` is true when we only know that from reading the comments back.
 * - rejected: Confluence refused it with a 4xx; nothing was saved.
 * - not_saved: the answer was uncertain (5xx or no answer) and the comments read back do not hold it.
 */
export type PostOutcome =
  | { kind: 'posted'; readBack: boolean }
  | { kind: 'rejected'; status: number }
  | { kind: 'not_saved'; status?: number };

/**
 * Post a top-level footer comment. On an uncertain answer, read the comments
 * back and look for this comment's nonce before saying it was not saved, so a
 * retry never makes a second comment (or a second mention). If the read-back
 * itself fails, that error is thrown: the caller cannot tell the user to retry.
 */
export async function postDiagramComment(
  host: CommentHost,
  diagramId: string,
  nonce: string,
  adf: unknown,
): Promise<PostOutcome> {
  const body = {
    ...(host.kind === 'blogpost' ? { blogPostId: host.id } : { pageId: host.id }),
    body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) },
  };
  let status: number | undefined;
  try {
    const res = await requestConfluenceJson('/wiki/api/v2/footer-comments', 'POST', body);
    if (res.ok) return { kind: 'posted', readBack: false };
    if (res.status < 500) return { kind: 'rejected', status: res.status };
    status = res.status;
  } catch (error) {
    // No answer (the bridge failed or timed out): the comment may or may not exist. Read back below.
    console.warn('[diagram comments] post got no answer; reading back', error);
  }
  const saved = (await readPageThreads(host)).some(t => t.root.diagramId === diagramId && t.root.nonce === nonce);
  return saved ? { kind: 'posted', readBack: true } : { kind: 'not_saved', ...(status ? { status } : {}) };
}

/**
 * Post a reply to a thread. A reply has no link, so an uncertain answer is
 * read back by its author and exact text among the thread's replies that are
 * newer than `since`.
 */
export async function postReply(
  host: CommentHost,
  rootId: string,
  author: string,
  text: string,
  adf: unknown,
  since: string,
): Promise<PostOutcome> {
  let status: number | undefined;
  try {
    const res = await requestConfluenceJson('/wiki/api/v2/footer-comments', 'POST', {
      parentCommentId: rootId,
      body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) },
    });
    if (res.ok) return { kind: 'posted', readBack: false };
    if (res.status < 500) return { kind: 'rejected', status: res.status };
    status = res.status;
  } catch (error) {
    console.warn('[diagram comments] reply got no answer; reading back', error);
  }
  const thread = (await readPageThreads(host)).find(t => t.root.id === rootId);
  const saved = thread?.replies.some(r => r.authorId === author && r.text === text.trim() && r.createdAt >= since);
  return saved ? { kind: 'posted', readBack: true } : { kind: 'not_saved', ...(status ? { status } : {}) };
}
