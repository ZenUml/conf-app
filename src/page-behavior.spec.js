import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { describe, expect, it, vi } from 'vitest';

const { invokeRemote } = vi.hoisted(() => ({ invokeRemote: vi.fn() }));
vi.mock('@forge/api', () => ({ invokeRemote }));

const event = {
  eventType: 'avi:confluence:updated:page',
  atlassianId: 'user-1',
  eventCreatedDate: '2026-12-11T00:00:00Z',
  suppressNotifications: false,
  updateTrigger: 'page_updated',
  content: {
    id: 'page-1',
    type: 'page',
    status: 'current',
    title: 'Synthetic page title',
    space: { id: 4, key: 'TEST', name: 'Test space', description: 'unused' },
    version: { number: 2, when: '2026-12-11T00:00:00Z', by: { accountId: 'user-1', email: 'not-forwarded@example.com' } },
  },
};

describe('page-update telemetry trigger', () => {
  it('routes through a function and forwards only mapped metadata', async () => {
    const manifest = load(readFileSync('manifest.yml', 'utf8'));
    const trigger = manifest.modules.trigger.find(({ key }) => key === 'remote-page-behavior-trigger');
    expect(trigger).not.toHaveProperty('endpoint');
    expect(manifest.modules.function.find(({ key }) => key === trigger.function)?.handler).toBe('page-behavior.handler');

    const { handler } = await import('./page-behavior.js');
    invokeRemote.mockResolvedValueOnce({ ok: true });
    await handler(event);

    expect(invokeRemote).toHaveBeenCalledOnce();
    const [remote, request] = invokeRemote.mock.calls[0];
    expect(remote).toBe('connect');
    expect(request).toMatchObject({
      method: 'POST',
      path: '/forge-user-behavior',
      headers: { 'Content-Type': 'application/json' },
    });
    expect(JSON.parse(request.body)).toEqual({
      eventType: event.eventType,
      atlassianId: event.atlassianId,
      eventCreatedDate: event.eventCreatedDate,
      suppressNotifications: false,
      updateTrigger: event.updateTrigger,
      content: {
        id: 'page-1',
        type: 'page',
        status: 'current',
        space: { id: 4, key: 'TEST', name: 'Test space' },
        version: { number: 2, when: event.eventCreatedDate, by: { accountId: 'user-1' } },
      },
    });
  });
});
