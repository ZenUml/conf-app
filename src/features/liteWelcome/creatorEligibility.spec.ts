import { requestConfluence } from '@forge/bridge'
import { expect, it, vi } from 'vitest'
import { checkWelcomeCreator } from './creatorEligibility'

vi.mock('@forge/bridge', () => ({ requestConfluence: vi.fn() }))

it.each([
  { id: '91', pageId: '42', body: { raw: { value: '{' } } },
  { id: '91', pageId: '42', body: { raw: { value: '[]' } } },
  { id: '91', pageId: '42', body: { raw: { value: 'null' } } },
  { id: '91', pageId: '42', body: { raw: { value: '"diagram"' } } },
  { id: '91', pageId: '42', body: { raw: { value: '{}' } } },
  { id: '91', pageId: null, body: { raw: { value: '{"title":"Diagram"}' } } },
  { id: '91' },
  { id: '91', pageId: '42', body: { raw: { value: '{"samplePageId":' } } },
  { id: '91', pageId: '42', body: { raw: { value: '{"samplePageId":{}}' } } },
])('keeps incomplete or damaged details inconclusive', async detail => {
  vi.mocked(requestConfluence)
    .mockResolvedValueOnce(Response.json({ results: [{ content: { id: '91' } }], size: 1, totalSize: 1 }))
    .mockResolvedValueOnce(Response.json(detail))
  expect(await checkWelcomeCreator('example-types')).toBe('creator_inconclusive')
})

it('keeps a malformed detail response inconclusive', async () => {
  vi.mocked(requestConfluence)
    .mockResolvedValueOnce(Response.json({ results: [{ content: { id: '91' } }], size: 1, totalSize: 1 }))
    .mockResolvedValueOnce(new Response('{'))
  expect(await checkWelcomeCreator('example-types')).toBe('creator_inconclusive')
})

it.each([
  [{ title: 'Saved diagram' }, 'already_created'],
  [{ samplePageId: 42 }, 'eligible'],
  [{ samplePageId: '43' }, 'already_created'],
])('preserves the classification for a valid creator detail %j', async (content, reason) => {
  vi.mocked(requestConfluence)
    .mockResolvedValueOnce(Response.json({ results: [{ content: { id: '91' } }], size: 1, totalSize: 1 }))
    .mockResolvedValueOnce(Response.json({ id: '91', pageId: '42', body: { raw: { value: JSON.stringify(content) } } }))
  expect(await checkWelcomeCreator('example-types')).toBe(reason)
})
