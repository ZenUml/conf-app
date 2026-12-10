// Confluence calls for diagram comments (#1047), made as the current user.
//
// A diagram comment is a footer comment on the page (or blog post) that holds
// the macro. Its last paragraph links back to the diagram; that link is how a
// comment is tied to one diagram (see commentBody.ts).
import { requestConfluenceJson } from '@/utils/byline/confluenceRequest';
import { readComment, replyText, type AdfNode, type CommentReply, type DiagramComment } from './commentBody';

/** The page or blog post that holds the macro. An Embed's comments go on its host page too. */
export interface CommentHost {
  id: string;
  kind: 'page' | 'blogpost';
}

/** Null when the macro has no host content id: there is nothing to comment on. */
export function commentHostOf(context: { extension?: { content?: { id?: unknown; type?: unknown } } }): CommentHost | null {
  const content = context.extension?.content;
  if (!content?.id) return null;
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

interface RawComment {
  id: string;
  version: { createdAt: string; authorId: string };
  body: { atlas_doc_format: { value: string } };
}

/** Every page of a v2 list. v2 `next` links already start with /wiki. */
async function readAll(url: string): Promise<RawComment[]> {
  const raws: RawComment[] = [];
  let next: string | undefined = url;
  while (next) {
    const data: { results: RawComment[]; _links?: { next?: string } } = await getJson(next);
    raws.push(...data.results);
    next = data._links?.next;
  }
  return raws;
}

/**
 * Every diagram thread on the host page, for all its diagrams, oldest first.
 * Only v2 routes: through the Forge bridge, v1 /wiki/rest/api/content/*
 * answers 410 Gone (a direct REST call to the same URL answers 200).
 *
 * Top-level footer comments cost one request per 100. Replies cost one more
 * request per thread, so they are read only for the threads `withReplies`
 * accepts (this diagram's). Replies are one level deep: a reply to a reply,
 * written in Confluence, stays in Confluence. A top-level comment without a
 * diagram link is not a thread.
 */
export async function readPageThreads(
  host: CommentHost,
  withReplies: (root: DiagramComment) => boolean = () => false,
): Promise<DiagramThread[]> {
  // One malformed body (written outside ZenUML) skips that comment, not the whole load.
  const adfOf = (raw: RawComment): AdfNode | null => {
    try {
      return JSON.parse(raw.body.atlas_doc_format.value) as AdfNode;
    } catch {
      console.warn('[diagram comments] skipped a comment with an unreadable body', raw.id);
      return null;
    }
  };
  const roots = await readAll(`/wiki/api/v2/${collection(host)}/${host.id}/footer-comments?body-format=atlas_doc_format&limit=100`);
  const threads: DiagramThread[] = [];
  for (const raw of roots) {
    const adf = adfOf(raw);
    const root = adf && readComment({ id: raw.id, authorId: raw.version.authorId, createdAt: raw.version.createdAt, adf });
    if (root) threads.push({ root, replies: [] });
  }
  await Promise.all(threads.filter(t => withReplies(t.root)).map(async thread => {
    const raws = await readAll(`/wiki/api/v2/footer-comments/${thread.root.id}/children?body-format=atlas_doc_format&limit=100`);
    thread.replies = raws.flatMap(raw => {
      const adf = adfOf(raw);
      return adf ? [{ id: raw.id, authorId: raw.version.authorId, createdAt: raw.version.createdAt, text: replyText(adf) }] : [];
    });
  }));
  const byTime = (a: { createdAt: string }, b: { createdAt: string }) => a.createdAt.localeCompare(b.createdAt);
  threads.sort((a, b) => byTime(a.root, b.root));
  for (const thread of threads) thread.replies.sort(byTime);
  return threads;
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
 * read back: a reply by this author with the same text (both sides read
 * through replyText, so paragraphs compare equal) whose id is not in `knownIds`,
 * the thread's replies the reader already had. No clock is compared: the
 * reader's clock and Confluence's need not agree.
 */
export async function postReply(
  host: CommentHost,
  rootId: string,
  author: string,
  adf: AdfNode,
  knownIds: ReadonlySet<string>,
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
  const thread = (await readPageThreads(host, root => root.id === rootId)).find(t => t.root.id === rootId);
  const text = replyText(adf);
  const saved = thread?.replies.some(r => r.authorId === author && r.text === text && !knownIds.has(r.id));
  return saved ? { kind: 'posted', readBack: true } : { kind: 'not_saved', ...(status ? { status } : {}) };
}
