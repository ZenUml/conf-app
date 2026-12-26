import { it } from 'vitest';
import { leakedWork } from './leaks';

it('leaves a frame, a timeout and an interval', () => {
  requestAnimationFrame(() => leakedWork.push('frame'));
  setTimeout(() => leakedWork.push('timeout'), 300);
  setInterval(() => leakedWork.push('interval'), 50);
});
