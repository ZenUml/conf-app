import { it, vi } from 'vitest';

it('leaves a frame that jsdom put on a fake interval', () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  requestAnimationFrame(() => {});
});
