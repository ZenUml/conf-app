// Confluence calls for diagram comments (#1047), made as the current user.
//
// A diagram comment is a footer comment on the page (or blog post) that holds
// the macro. Its last paragraph links back to the diagram; that link is how a
// comment is tied to one diagram (see commentBody.ts).
import { requestConfluenceJson } from '@/utils/byline/confluenceRequest';
import { readComment, type DiagramComment } from './commentBody';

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

/** Whether the current user may add a comment to the host. Decided before the entry renders. */
export async function canCommentOn(host: CommentHost): Promise<boolean> {
  const data = await getJson<{ operations: Array<{ operation: string; targetType: string }> }>(
    `/wiki/api/v2/${collection(host)}/${host.id}/operations`,
  );
  return data.operations.some(op => op.operation === 'create' && op.targetType === 'comment');
}

interface RawComment {
  id: string;
  version: { authorId: string; createdAt: string };
  body: { atlas_doc_format: { value: string } };
}

/** The host's top-level footer comments that link to this diagram, newest first. Reads every page of results. */
export async function readDiagramComments(host: CommentHost, diagramId: string): Promise<DiagramComment[]> {
  const comments: DiagramComment[] = [];
  let url: string | undefined =
    `/wiki/api/v2/${collection(host)}/${host.id}/footer-comments?body-format=atlas_doc_format&sort=-created-date&limit=100`;
  while (url) {
    const data: { results: RawComment[]; _links: { next?: string } } = await getJson(url);
    for (const raw of data.results) {
      const comment = readComment({
        id: raw.id,
        authorId: raw.version.authorId,
        createdAt: raw.version.createdAt,
        adf: JSON.parse(raw.body.atlas_doc_format.value),
      });
      if (comment?.diagramId === diagramId) comments.push(comment);
    }
    url = data._links.next;
  }
  return comments;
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
  const saved = (await readDiagramComments(host, diagramId)).some(c => c.nonce === nonce);
  return saved ? { kind: 'posted', readBack: true } : { kind: 'not_saved', ...(status ? { status } : {}) };
}
