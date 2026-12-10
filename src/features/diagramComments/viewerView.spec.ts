import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import { followViewerView, viewerView } from './viewerView'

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
