import { requestConfluence } from '@forge/bridge'
import { expect, it, vi } from 'vitest'
import { checkWelcomeCreator } from './creatorEligibility'

vi.mock('@forge/bridge', () => ({ requestConfluence: vi.fn() }))

it.each([
  { id: '91' },
  { id: '91', pageId: '42', body: { raw: { value: '{"samplePageId":' } } },
  { id: '91', pageId: '42', body: { raw: { value: '{"samplePageId":{}}' } } },
])('keeps incomplete or damaged details inconclusive', async detail => {
  vi.mocked(requestConfluence)
    .mockResolvedValueOnce(Response.json({ results: [{ content: { id: '91' } }], size: 1, totalSize: 1 }))
    .mockResolvedValueOnce(Response.json(detail))
  expect(await checkWelcomeCreator('example-types')).toBe('creator_inconclusive')
})
