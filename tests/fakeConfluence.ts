/**
 * An in-memory Confluence site: pages with drafts, and custom content with its
 * authors. It answers the REST calls of the Lite to Full conversion (as the app)
 * and of the editors and viewers (as a person).
 */
export interface Content {
  id: string; type: string; status: string; title: string; pageId: string; version: number; body: string;
  authorId?: string; createdAt?: string; versionAuthorId?: string; versionCreatedAt?: string;
}
export interface Page { status: string; spaceId: string; title: string; version: number; adf: string; draft: { title: string; adf: string } | null }

export const reply = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body });

export class FakeConfluence {
  pages: Record<string, Page> = {};
  contents: Record<string, Content> = {};
  /** Content that is not a page but shows a Lite macro, e.g. a blog post. */
  blogPostIds: string[] = [];
  private nextId = 9000;
  /** Older versions of custom content, by content id and version number. */
  private history: Record<string, Record<number, Content>> = {};

  answer(method: string, path: string, body?: any, accountId = 'app', now = '2026-05-06T00:00:00.000Z') {
    const { pages, contents, history } = this;
    const url = new URL(`https://site${path}`);
    const page = /^\/wiki\/api\/v2\/pages\/(\d+)$/.exec(url.pathname);
    if (page) {
      const stored = pages[page[1]];
      if (!stored) return reply(404);
      if (method === 'GET') {
        const isDraft = url.searchParams.get('get-draft') === 'true';
        if (isDraft && (!stored.draft || stored.status === 'archived')) return reply(404);
        const source = isDraft ? stored.draft! : stored;
        return reply(200, {
          id: page[1], status: isDraft ? 'draft' : stored.status, title: source.title, spaceId: stored.spaceId,
          version: { number: isDraft ? 1 : stored.version }, body: { atlas_doc_format: { value: source.adf } },
        });
      }
      // Confluence refuses to write an archived page; its API docs say this PUT restores a trashed one.
      if (stored.status === 'archived') return reply(404);
      if (body.version.number !== stored.version + 1) return reply(409);
      const adf = body.body.value;
      pages[page[1]] = { status: 'current', spaceId: stored.spaceId, title: body.title, version: body.version.number, adf, draft: { title: body.title, adf } };
      return reply(200, {});
    }
    if (url.pathname === '/wiki/api/v2/spaces') {
      return reply(200, { results: url.searchParams.get('keys') === 'DEMO' ? [{ id: '9', key: 'DEMO' }] : [] });
    }
    if (url.pathname === '/wiki/rest/api/content/search') {
      const keys = [...url.searchParams.get('cql')!.matchAll(/"(zenuml-[a-z-]+)"/g)].map((m) => m[1]);
      const hits = [
        ...Object.keys(pages).filter((id) => keys.some((k) => pages[id].adf.includes(k))).map((id) => ({ id, type: 'page' })),
        ...this.blogPostIds.map((id) => ({ id, type: 'blogpost' })),
      ];
      // Consecutive responses overlap by one hit, as a live search index can.
      const at = Number(url.searchParams.get('cursor') ?? 0);
      return reply(200, {
        results: hits.slice(Math.max(0, at - 1), at + 2),
        _links: at + 2 < hits.length ? { next: `${url.pathname}?cursor=${at + 2}` } : {},
      });
    }
    const view = (c: Content) => ({
      ...c, version: { number: c.version, authorId: c.versionAuthorId, createdAt: c.versionCreatedAt }, body: { raw: { value: c.body } },
    });
    const children = /^\/wiki\/api\/v2\/pages\/(\d+)\/custom-content$/.exec(url.pathname);
    if (children) {
      // One record per response, so a reader that ignores the cursor misses copies.
      const all = Object.values(contents).filter((c) => c.pageId === children[1] && c.type === url.searchParams.get('type'));
      const at = Number(url.searchParams.get('cursor') ?? 0);
      return reply(200, {
        results: all.slice(at, at + 1).map(view),
        _links: at + 1 < all.length ? { next: `${url.pathname}?cursor=${at + 1}` } : {},
      });
    }
    const versions = /^\/wiki\/api\/v2\/custom-content\/(\d+)\/versions$/.exec(url.pathname);
    if (versions) {
      const all = [contents[versions[1]], ...Object.values(history[versions[1]] ?? {}).reverse()];
      return reply(200, { results: all.map((c) => view(c).version) });
    }
    const one = /^\/wiki\/api\/v2\/custom-content\/(\d+)$/.exec(url.pathname);
    if (one) {
      const stored = contents[one[1]];
      if (!stored) return reply(404, { errors: [{ status: 404, code: 'NOT_FOUND' }] });
      if (method === 'GET') {
        const version = Number(url.searchParams.get('version') ?? stored.version);
        return reply(200, view(version === stored.version ? stored : history[stored.id][version]));
      }
      if (body.version.number !== stored.version + 1) return reply(409, { errors: [{ status: 409, title: 'Version must be incremented' }] });
      (history[stored.id] ??= {})[stored.version] = stored;
      contents[stored.id] = {
        ...stored, title: body.title, version: body.version.number, body: body.body.value, versionAuthorId: accountId, versionCreatedAt: now,
      };
      return reply(200, view(contents[stored.id]));
    }
    if (url.pathname === '/wiki/api/v2/custom-content' && method === 'POST') {
      const id = String(this.nextId++);
      // Confluence files new content under the caller, whatever author the body names.
      contents[id] = {
        id, type: body.type, status: 'current', title: body.title, pageId: body.pageId, version: 1, body: body.body.value,
        authorId: accountId, createdAt: now, versionAuthorId: accountId, versionCreatedAt: now,
      };
      return reply(200, view(contents[id]));
    }
    throw new Error(`unexpected ${method} ${path}`);
  }
}
