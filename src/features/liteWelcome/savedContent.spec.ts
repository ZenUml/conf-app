import { describe, expect, it } from 'vitest'
import { containsOnlyInstallSamples } from './savedContent'

const original = { pageId: '41', body: { raw: { value: '{"samplePageId":"41"}' } } }

describe('Lite welcome Confluence content gate', () => {
  it('admits an empty listing or a complete listing containing only original install samples', () => {
    expect(containsOnlyInstallSamples({ results: [] })).toBe(true)
    expect(containsOnlyInstallSamples({ results: Array(4).fill(original) })).toBe(true)
  })

  it('suppresses a user diagram on the sample page and a copy off the sample page', () => {
    const authored = { ...original, body: { raw: { value: '{}' } } }
    expect(containsOnlyInstallSamples({ results: [original, authored] })).toBe(false)
    expect(containsOnlyInstallSamples({ results: [original, { ...original, pageId: '42' }] })).toBe(false)
  })

  it('fails closed for incomplete, unavailable and ambiguous listings', () => {
    expect(containsOnlyInstallSamples({ results: [original], _links: { next: '/next' } })).toBe(false)
    expect(containsOnlyInstallSamples({ results: [original] }, '</next>; rel="next"')).toBe(false)
    expect(containsOnlyInstallSamples({ results: Array(5).fill(original) })).toBe(false)
    expect(containsOnlyInstallSamples({ results: [{ ...original, pageId: undefined }] })).toBe(false)
    expect(containsOnlyInstallSamples({ results: [{ pageId: '41', body: {} }] })).toBe(false)
    expect(containsOnlyInstallSamples(null)).toBe(false)
  })
})
