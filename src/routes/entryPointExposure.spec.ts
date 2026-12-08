import { beforeEach, describe, expect, it, vi } from 'vitest';

// Each entry-point route reports its exposure after the Forge context is ready
// (the account id comes from it) and before the UI mounts.
const h = vi.hoisted(() => ({ order: [] as string[] }));
vi.mock('@/utils/analytics/entryPointExposed', () => ({
  trackEntryPointExposed: vi.fn((s: string) => { h.order.push(`exposed:${s}`); return true; }),
}));
vi.mock('@/utils/window', () => ({ trackEvent: vi.fn() }));
vi.mock('@/model/globals', () => ({
  default: { apWrapper: { initializeContext: vi.fn(async () => { h.order.push('context'); }) } },
}));
const ctx = vi.hoisted(() => ({ value: {} as any }));
vi.mock('@/model/globals/forgeGlobal', () => ({ default: { get forgeContext() { return ctx.value; } } }));
vi.mock('vue', () => ({ createApp: () => ({ mount: () => h.order.push('mount') }) }));
vi.mock('@/components/GetStarted/GetStarted.vue', () => ({ default: {} }));
vi.mock('@/components/HomepageFeed/HomepageFeedCard.vue', () => ({ default: {} }));
vi.mock('@/components/AsyncApiDashboard/AsyncApiDashboard.vue', () => ({ default: {} }));

import { handleGetStartedRoute } from './getStarted';
import { handleHomepageFeedRoute } from './homepageFeed';
import { handleAsyncApiDashboardRoute } from './asyncApiDashboard';

describe('entry-point routes send entry_point_exposed', () => {
  beforeEach(() => {
    h.order = [];
    ctx.value = {};
    document.body.innerHTML = '<div id="app"></div>';
  });

  it.each([
    ['homepage feed', () => handleHomepageFeedRoute(), 'homepage_feed'],
    ['admin get started', () => { ctx.value = { extension: { type: 'confluence:globalSettings' } }; return handleGetStartedRoute(); }, 'admin_get_started'],
    ['apps page', () => { ctx.value = { extension: { type: 'confluence:globalPage' } }; return handleGetStartedRoute(); }, 'apps_page'],
    ['AsyncAPI space page', () => handleAsyncApiDashboardRoute(), 'space_page'],
  ])('%s', async (_label, run, surface) => {
    await run();
    expect(h.order).toEqual(['context', `exposed:${surface}`, 'mount']);
  });
});
