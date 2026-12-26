import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { DiagramType } from '@/model/Diagram/Diagram'
import VersionDiagram from './VersionDiagram.vue'

// VersionDiagram.spec.ts replaces @zenuml/core with a mock. This file draws with
// the real one, so it sees what a core upgrade does to the version preview.
describe('VersionDiagram with the real ZenUML renderer', () => {
  it('shows the title of a ref frame, not its source', async () => {
    const wrapper = mount(VersionDiagram, {
      props: { diagram: { diagramType: DiagramType.Sequence, code: 'A->B: hi\nref("Login flow", A, B)' }, zoom: 100 },
    })
    const image = await vi.waitFor(() => wrapper.get('img'), { timeout: 20_000 })
    const svg = decodeURIComponent(image.attributes('src')!.split(',').slice(1).join(','))
    const texts = [...new DOMParser().parseFromString(svg, 'image/svg+xml').querySelectorAll('text')]
      .map((text) => text.textContent?.trim())
    expect(texts).toContain('Login flow')
    expect(texts.join('\n')).not.toMatch(/ref\s*\(/)
    wrapper.unmount()
  }, 30_000)
})
