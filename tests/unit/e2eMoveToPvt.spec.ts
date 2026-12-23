import { describe, expect, it, vi } from 'vitest';

vi.mock('../e2e-tests/config/test-config.js', () => ({
  testConfig: { domain: 'test.example', spaceKey: 'SD', parentPageId: '100' },
  TIMEOUTS: {},
}));

import { moveToPvt } from '../e2e-tests/tests/insert/insert-helpers';

type Page = { id: string; title: string; parentId?: string; spaceId: string; status: string; version: { number: number }; body?: any };
const page = (id: string, title: string, parentId?: string, version = 1): Page =>
  ({ id, title, parentId, spaceId: '7', status: 'current', version: { number: version }, body: { storage: { value: `<p>${title}</p>` } } });

const now = new Date();
const YEAR = String(now.getFullYear());
const MONTH = `${YEAR}-${String(now.getMonth() + 1).padStart(2, '0')}`;

/** Answers the v2 page routes from `pages`; anything else, v1 included, is 410. */
function confluence(pages: Page[], opts: { putStatus?: number } = {}) {
  const calls: string[] = [];
  const answer = (status: number, body: unknown) => ({ ok: () => status < 400, status: () => status, json: async () => body, text: async () => JSON.stringify(body) });
  const handle = async (method: string, url: string, init?: any) => {
    const u = new URL(url);
    const path = u.pathname.replace('/wiki', '');
    calls.push(`${method} ${path}`);
    if (method === 'GET' && path === '/api/v2/pages') {
      const title = u.searchParams.get('title');
      return answer(200, { results: pages.filter((p) => p.title === title && p.spaceId === u.searchParams.get('space-id')) });
    }
    const found = pages.find((p) => path === `/api/v2/pages/${p.id}`);
    if (method === 'GET' && found) return answer(200, found);
    if (method === 'POST' && path === '/api/v2/pages') {
      const created = page(String(900 + pages.length), init.data.title, init.data.parentId);
      pages.push(created);
      return answer(200, created);
    }
    if (method === 'PUT' && found) {
      if (opts.putStatus) return answer(opts.putStatus, { errors: [] });
      Object.assign(found, { parentId: init.data.parentId, title: init.data.title, version: init.data.version });
      return answer(200, found);
    }
    return answer(410, { message: 'gone' });
  };
  const request = {
    get: (url: string, init?: any) => handle('GET', url, init),
    post: (url: string, init?: any) => handle('POST', url, init),
    put: (url: string, init?: any) => handle('PUT', url, init),
  };
  return { request: request as any, pages, calls };
}

const folders = () => [page('100', 'Test pages'), page('200', 'PVT', '100'), page('201', YEAR, '200'), page('202', MONTH, '201')];

describe('moveToPvt', () => {
  it('moves the page into the existing month folder over v2 only', async () => {
    const c = confluence([...folders(), page('300', 'Smoke Test', '100', 4)]);
    await moveToPvt(c.request, '300');
    expect(c.pages.find((p) => p.id === '300')).toMatchObject({ parentId: '202', title: 'Smoke Test', version: { number: 5 } });
    expect(c.calls.filter((x) => !x.includes(' /api/v2/'))).toEqual([]);
    expect(c.calls.filter((x) => x.startsWith('POST'))).toEqual([]);
  });

  it('creates the folders that are missing', async () => {
    const c = confluence([page('100', 'Test pages'), page('300', 'Smoke Test', '100')]);
    await moveToPvt(c.request, '300');
    const byId = (id?: string) => c.pages.find((p) => p.id === id)!;
    const month = byId(byId('300').parentId);
    expect([month.title, byId(month.parentId).title, byId(byId(month.parentId).parentId).title]).toEqual([MONTH, YEAR, 'PVT']);
  });

  // The callers catch and warn. A refused move used to be logged as moved.
  it('throws when Confluence refuses the move', async () => {
    const c = confluence([...folders(), page('300', 'Smoke Test', '100')], { putStatus: 403 });
    await expect(moveToPvt(c.request, '300')).rejects.toThrow(/403/);
  });
});
