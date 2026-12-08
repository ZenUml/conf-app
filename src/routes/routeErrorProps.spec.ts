import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/window', () => ({ trackEvent: vi.fn() }));
vi.mock('react-dom', () => ({ flushSync: () => { throw new Error('render exploded'); } }));
vi.mock('react-dom/client', () => ({ createRoot: vi.fn() }));
vi.mock('@/components/react/AiAide', () => ({ default: {} }));
vi.mock('@/components/GetStarted/GetStarted.vue', () => ({ default: {} }));
vi.mock('@/model/globals', () => ({
  default: { apWrapper: { initializeContext: vi.fn(async () => { throw new Error('no context'); }) } },
}));

import { trackEvent } from '@/utils/window';
import { handleAiAideRoute } from './aiAide';
import { handleGetStartedRoute } from './getStarted';

// docs/analytics/property-naming.md G4: route errors send error_message, not error.
describe('route error events', () => {
  beforeEach(() => {
    vi.mocked(trackEvent).mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    document.body.innerHTML = '<div id="app"></div>';
  });

  function propsOf(action: string): Record<string, unknown> {
    const call = vi.mocked(trackEvent).mock.calls.find(([, a]) => a === action);
    expect(call, action).toBeTruthy();
    return call![3] as Record<string, unknown>;
  }

  it('ai_aide_render_error', async () => {
    await handleAiAideRoute();
    const props = propsOf('ai_aide_render_error');
    expect(props).toEqual({ error_message: 'render exploded' });
    expect(props).not.toHaveProperty('error');
  });

  it('get_started_route_error', async () => {
    await handleGetStartedRoute();
    const props = propsOf('get_started_route_error');
    expect(props).toEqual({ error_message: 'no context' });
    expect(props).not.toHaveProperty('error');
  });
});
