import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DiagramType } from '../src/model/Diagram/Diagram';

// The viewer's backfill of a diagram on this page, run through the real backend
// (functions/forge-upload-attachment.ts): the viewer's own write is denied, so
// the app writes after the backend has read the diagram record.
const { mockGetAttachmentsV2, mockRequestConfluence, mockCallRemote, mockTrackAnalyticsEvent } = vi.hoisted(() => ({
  mockGetAttachmentsV2: vi.fn(),
  mockRequestConfluence: vi.fn(),
  mockCallRemote: vi.fn(),
  mockTrackAnalyticsEvent: vi.fn(),
}));

vi.mock('@/model/globals', () => ({ default: { apWrapper: { getAttachmentsV2: mockGetAttachmentsV2 } } }));
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: { accountId: 'acc-viewer', extension: {} } },
}));
vi.mock('@forge/bridge', () => ({ requestConfluence: mockRequestConfluence }));
vi.mock('@/utils/requestUtil', () => ({ callRemote: mockCallRemote, forgeRequest: vi.fn() }));
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: mockTrackAnalyticsEvent }));

import { onRequest } from './forge-upload-attachment';
import { maybeBackfillSnapshot } from '../src/model/SnapshotAttachment';

const API = 'https://api.atlassian.com/ex/confluence/cloud-1';
const diagram = { diagramType: DiagramType.Mermaid, mermaidCode: 'graph TD; A-->B', title: 'T' } as any;
const view = () => maybeBackfillSnapshot({
  hostPageId: '100', ccId: '456', home: { id: '100', kind: 'page' }, diagram, ccVersion: 5, isDisplayMode: true,
});

describe('same-page backfill through the backend', () => {
  let recordStatus: number;
  let appStatus: number;
  // What the backend's read check of this page answers; an Error is a network failure.
  let readCheck: number | Error;
  const appPosts: string[] = [];

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    appPosts.length = 0;
    recordStatus = 200;
    appStatus = 200;
    readCheck = 200;
    mockGetAttachmentsV2.mockResolvedValue([]);
    mockRequestConfluence.mockReset();
    mockRequestConfluence.mockImplementation(async () => new Response('{}', { status: 403 }));
    mockCallRemote.mockReset();
    mockCallRemote.mockImplementation(async (path: string, method: string, body: unknown) => {
      const response = await onRequest({
        request: new Request(`https://example.com${path}`, {
          method,
          headers: { 'x-forge-oauth-system': 'sys-token', 'x-forge-oauth-user': 'user-token' },
          body: JSON.stringify(body),
        }),
        data: { forgeContext: { accountId: 'acc-viewer', apiBaseUrl: API } },
      } as any);
      return response.json();
    });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') {
        appPosts.push(url);
        return appStatus === 200 ? Response.json({ results: [{ id: 'att-1' }] }) : new Response('{}', { status: appStatus });
      }
      if (url.includes('/custom-content/')) {
        return recordStatus === 200 ? Response.json({ pageId: '100' }) : new Response('{}', { status: recordStatus });
      }
      if (readCheck instanceof Error) throw readCheck;
      if (readCheck !== 200) return new Response('{}', { status: readCheck });
      return Response.json({ status: 'current' });
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([429, 503])('a %s on the backend lookup is not remembered as a denial', async (status) => {
    recordStatus = status;
    await view();
    expect(appPosts).toHaveLength(0);
    recordStatus = 200;
    await view();
    expect(appPosts).toHaveLength(1);
  });

  it('the app writes for a reader whose own write is refused', async () => {
    await view();
    expect(mockRequestConfluence.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    expect(appPosts).toHaveLength(1);
  });

  it.each([429, 503])('a %s on the app write is not remembered as a denial', async (status) => {
    appStatus = status;
    await view();
    appStatus = 200;
    await view();
    expect(appPosts).toHaveLength(2);
  });

  it.each([429, 503])('a %s on the reader\'s own write is not remembered as a denial', async (status) => {
    mockRequestConfluence.mockImplementationOnce(async () => new Response('{}', { status }));
    await view();
    await view();
    expect(appPosts).toHaveLength(1);
  });

  it('a 403 for the app too is remembered, and the next view writes nothing', async () => {
    appStatus = 403;
    await view();
    appStatus = 200;
    await view();
    expect(appPosts).toHaveLength(1);
  });

  it.each([
    ['429', 429],
    ['500', 500],
    ['503', 503],
    ['network error', new Error('fetch failed')],
  ])('a %s on the backend read check is not remembered as a denial', async (_name, answer) => {
    readCheck = answer;
    await view();
    expect(appPosts).toHaveLength(0);
    readCheck = 200;
    await view();
    expect(appPosts).toHaveLength(1);
  });

  it.each([401, 403, 404])('a %s on the backend read check writes nothing and is remembered', async (status) => {
    readCheck = status;
    await view();
    readCheck = 200;
    await view();
    expect(appPosts).toHaveLength(0);
  });
});
