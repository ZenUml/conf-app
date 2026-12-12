import { describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { followViewerView, requestGraphPage, viewerView } from './viewerView'

describe('what the viewer shows, for the pins (#1047)', () => {
  it('a Refined layout shown before the comments start is seen when they start', () => {
    // GenericViewer turns Refined on as soon as the artifact validates; the
    // comments start later, after permissions and the diagram's identity.
    viewerView.refined = true
    viewerView.graphPage = 2
    const setup = followViewerView(reactive({ refined: false, graphPage: 0 }))
    expect(setup.refined).toBe(true)
    expect(setup.graphPage).toBe(2)
  })

  it('follows later changes', () => {
    viewerView.refined = true
    const setup = followViewerView(reactive({ refined: false, graphPage: 0 }))
    viewerView.refined = false
    viewerView.graphPage = 1
    expect(setup.refined).toBe(false)
    expect(setup.graphPage).toBe(1)
  })
})

describe('asking the viewer for a draw.io page (back-link to a pin on another page)', () => {
  it('records the request and resolves once the viewer shows that page', async () => {
    viewerView.graphPage = 0
    const shown = requestGraphPage(1)
    expect(viewerView.requestedGraphPage).toBe(1)
    viewerView.graphPage = 1
    await expect(shown).resolves.toBe(true)
  })

  it('gives up when the viewer never shows it (no such page)', async () => {
    vi.useFakeTimers()
    viewerView.graphPage = 0
    const shown = requestGraphPage(5, 1000)
    vi.advanceTimersByTime(1000)
    await expect(shown).resolves.toBe(false)
    expect(viewerView.requestedGraphPage).toBeNull()
    vi.useRealTimers()
  })
})
