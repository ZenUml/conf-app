// Who may comment on the macro's host page (#1047, pins), read before any
// other comments code loads: a reader who cannot comment gets nothing more.
import { requestConfluenceJson } from '@/utils/byline/confluenceRequest';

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

export const collection = (host: CommentHost) => (host.kind === 'blogpost' ? 'blogposts' : 'pages');

export class ConfluenceStatusError extends Error {
  constructor(readonly status: number, url: string) {
    super(`Confluence answered ${status} for ${url}`);
    this.name = 'ConfluenceStatusError';
  }
}

export async function getJson<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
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
