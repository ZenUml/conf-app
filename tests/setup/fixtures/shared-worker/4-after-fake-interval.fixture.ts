import { it } from 'vitest';

it('gets a frame', async () => {
  await new Promise(requestAnimationFrame);
});
