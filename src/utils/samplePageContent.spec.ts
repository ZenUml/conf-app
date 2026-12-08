import { describe, expect, it } from 'vitest';
import { isSamplePageDiagram } from './samplePageContent';

describe('isSamplePageDiagram', () => {
  it.each([
    ['a sample macro on its sample page', { samplePageId: '900' }, '900', true],
    ['the same with numeric ids', { samplePageId: 900 }, 900, true],
    ['a sample diagram copied to another page', { samplePageId: '900' }, '901', false],
    ['a diagram the user created on the sample page', { diagramType: 'sequence' }, '900', false],
    ['an ordinary diagram', { diagramType: 'sequence' }, '42', false],
    ['custom content with no page', { samplePageId: '900' }, null, false],
    ['an empty marker', { samplePageId: '' }, '', false],
    ['no body', undefined, '900', false],
  ])('%s', (_name, body, pageId, expected) => {
    expect(isSamplePageDiagram(body, pageId)).toBe(expected);
  });
});
