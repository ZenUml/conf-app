import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SwaggerPane from '@/components/OpenApi/SwaggerPane.vue'
import store from '@/model/store2'

const validateMock = vi.hoisted(() => vi.fn())

vi.mock('@/utils/openapi/validate', () => ({ validateOpenApiSpec: validateMock }))
vi.mock('swagger-editor', () => ({
  default: () => ({ updateSpec: vi.fn() }),
}))
vi.mock('@/utils/openapi/editorSource', () => ({
  createEditorSourcePlugin: () => ({ plugin: {}, updateFromStore: vi.fn(), dispose: vi.fn() }),
}))

describe('SwaggerPane validation', () => {
  afterEach(() => vi.useRealTimers())

  it('reports no syntax error for a blank specification', async () => {
    vi.useFakeTimers()
    window.updateSpec = vi.fn()
    validateMock.mockResolvedValue({ valid: false, error: 'Cannot read properties of undefined', location: null })
    store.commit('updateCode2', '\n')
    store.commit('updateError', null)

    const wrapper = mount(SwaggerPane, { global: { plugins: [store] } })
    await vi.advanceTimersByTimeAsync(1_000)

    expect(validateMock).not.toHaveBeenCalled()
    expect(store.state.error).toBeNull()
    wrapper.unmount()
  })
})
