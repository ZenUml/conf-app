import { expect, it } from 'vitest';
import { leakedWork } from './leaks';

it('gets a frame and none of the work the file before left', async () => {
  leakedWork.length = 0;
  await new Promise(requestAnimationFrame);
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(leakedWork).toEqual([]);
});
