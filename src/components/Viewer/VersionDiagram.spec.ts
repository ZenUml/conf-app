import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DiagramType } from '@/model/Diagram/Diagram'
import VersionDiagram from './VersionDiagram.vue'

const { plant, sequence, mermaid, loadDrawio } = vi.hoisted(() => ({
  plant: vi.fn(),
  sequence: vi.fn(),
  mermaid: vi.fn(),
  loadDrawio: vi.fn(async () => {}),
}))

vi.mock('@/utils/plantuml/engine', () => ({ renderPlantUmlLocally: plant }))
vi.mock('@/utils/mermaid/renderMermaid', () => ({ renderMermaid: mermaid }))
vi.mock('@/utils/drawio/loadDrawioViewer', () => ({ ensureDrawioViewerLoaded: loadDrawio }))
vi.mock('@zenuml/core', () => ({
  default: { setDiagramFontUrl: vi.fn() },
  ensureDiagramFontsLoaded: vi.fn(async () => {}),
  ensureDiagramIconsLoaded: vi.fn(async () => {}),
  renderToSvg: sequence,
}))

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 60" width="100%"><text x="2" y="12">Preview</text></svg>'
const imageSvg = (src: string) => decodeURIComponent(src.split(',')[1])

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('VersionDiagram', () => {
  it('renders Sequence from the supplied version with the pure SVG renderer and updates zoom independently', async () => {
    sequence.mockReturnValue({ svg })
    const wrapper = mount(VersionDiagram, {
      props: { diagram: { diagramType: DiagramType.Sequence, code: 'Alice->Bob: saved', title: 'Handshake' }, zoom: 120 },
    })
    await flushPromises()
    await vi.waitFor(() => expect(sequence).toHaveBeenCalledWith('Alice->Bob: saved'))
    expect(wrapper.get('img').attributes('alt')).toBe('Handshake')
    expect(imageSvg(wrapper.get('img').attributes('src')!)).toContain('width="720"')
    expect(wrapper.get('.drawing').attributes('style')).toContain('120%')
    await wrapper.setProps({ zoom: 80 })
    expect(wrapper.get('.drawing').attributes('style')).toContain('80%')
    expect(sequence).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('uses the local PlantUML engine and ignores a render that finishes after a version switch', async () => {
    let resolve!: (svg: string) => void
    plant.mockReturnValueOnce(new Promise((done) => { resolve = done }))
    mermaid.mockResolvedValue({ svg })
    const wrapper = mount(VersionDiagram, {
      props: { diagram: { diagramType: DiagramType.PlantUml, plantUmlCode: '@startuml\nA -> B\n@enduml' }, zoom: 100 },
    })
    await flushPromises()
    expect(plant).toHaveBeenCalledWith('@startuml\nA -> B\n@enduml')
    await wrapper.setProps({ diagram: { diagramType: DiagramType.Mermaid, mermaidCode: 'graph TD\nA-->B' } })
    await flushPromises()
    expect(mermaid).toHaveBeenCalledWith(expect.stringMatching(/^macro-version-/), 'graph TD\nA-->B')
    resolve(svg.replace('Preview', 'Stale'))
    await flushPromises()
    expect(imageSvg(wrapper.get('img').attributes('src')!)).toContain('Preview')
    wrapper.unmount()
  })

  it('keeps Markdown HTML escaped, linked assets inert, and Mermaid output inside image markup', async () => {
    mermaid.mockResolvedValue({ svg: svg.replace('</svg>', '<script>unsafe()</script></svg>') })
    const wrapper = mount(VersionDiagram, {
      props: {
        diagram: {
          diagramType: DiagramType.Markdown,
          markdownCode: [
            '# Saved Markdown',
            '<iframe src="https://example.invalid"></iframe>',
            '![Remote image](https://example.invalid/logo.png)',
            '[Document](https://example.invalid/document)',
            '```mermaid\ngraph TD\nA-->B\n```',
          ].join('\n\n'),
        },
        zoom: 100,
      },
    })
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Saved Markdown'))
    expect(wrapper.find('iframe, script, a, link').exists()).toBe(false)
    expect(wrapper.text()).toContain('Remote image')
    expect(wrapper.findAll('img')).toHaveLength(1)
    expect(wrapper.get('img').attributes('src')!).toMatch(/^data:image\/svg\+xml/)
    wrapper.unmount()
  })

  it('keeps rich Graph text while excluding live resources and leaving plain labels alone', async () => {
    const destroy = vi.fn()
    const decode = vi.fn()
    let decodedDocument: Document | undefined
    const shape = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
    const label = '<h1 style="margin-top: 0px;">Heading</h1><div>Order &amp; delivery<br><b>Approved</b></div>'
    const untrusted = '<img src="https://example.invalid/icon"><script>unsafe()</script>'
      + '<a href="https://example.invalid/"><i style="background-image:url(https://example.invalid/)" onclick="unsafe()">Read</i></a>'
    const graphInstance = {
      getModel: vi.fn(), setEnabled: vi.fn(), getSvg: () => shape, destroy,
      getLabel: (cell: { value: string, html: string }) => cell.value,
      getCurrentCellStyle: (cell: { html: string }) => ({ html: cell.html }),
    }
    let graph!: typeof graphInstance
    vi.stubGlobal('Graph', function GraphMock(this: object) { graph = Object.assign(this, graphInstance) })
    vi.stubGlobal('mxCodec', function CodecMock(this: { decode: typeof decode }, doc: Document) {
      decodedDocument = doc
      this.decode = decode
    })
    const wrapper = mount(VersionDiagram, {
      props: {
        diagram: {
          diagramType: DiagramType.Graph,
          graphEditorMode: 'board',
          graphXml: 'diagram',
          boardGraphXml: '<mxfile><diagram id="1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"'
            + ' style="shape=image;image=https://example.invalid/icon.png;fillColor=red"/></root></mxGraphModel></diagram>'
            + '<diagram id="2"><mxGraphModel><root><mxCell id="0"/></root></mxGraphModel></diagram></mxfile>',
        },
        zoom: 100,
      },
    })
    await flushPromises()
    expect(loadDrawio).toHaveBeenCalledTimes(1)
    const model = decode.mock.calls[0][0]
    expect(decodedDocument?.documentElement).toBe(model)
    expect(model.ownerDocument.querySelectorAll('mxCell')).toHaveLength(2)
    expect(model.querySelector('mxCell[style]')?.getAttribute('style')).toBe('shape=image;fillColor=red')
    const rich = graph.getLabel({ value: label + untrusted, html: '1' })
    expect(rich).toBe(label + '<i>Read</i>')
    expect(graph.getLabel({ value: '<b>literal</b>', html: '0' })).toBe('<b>literal</b>')
    expect(graphInstance.setEnabled).toHaveBeenCalledWith(false)
    expect(destroy).toHaveBeenCalledOnce()
    expect(wrapper.find('img').exists()).toBe(true)
    wrapper.unmount()
  })

  it('renders local outlines for both API formats without following remote references', async () => {
    const wrapper = mount(VersionDiagram, {
      props: {
        diagram: {
          diagramType: DiagramType.OpenApi,
          code: 'openapi: 3.0.0\ninfo:\n  title: Saved OpenAPI\npaths:\n  /health:\n    get:\n      summary: Health report\n  /other:\n    $ref: https://example.invalid/path.yml',
        },
        zoom: 100,
      },
    })
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.get('h2').text()).toBe('Saved OpenAPI'))
    expect(wrapper.get('li').text()).toContain('Health report')
    expect(wrapper.text()).not.toContain('https://example.invalid')
    await wrapper.setProps({
      diagram: {
        diagramType: DiagramType.AsyncApi,
        code: 'asyncapi: 3.0.0\ninfo:\n  title: Saved AsyncAPI\nchannels:\n  events:\n    address: account.events',
      },
    })
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Saved AsyncAPI'))
    expect(wrapper.text()).toContain('account.events')
    wrapper.unmount()
  })

  it('shows generic errors for unsupported Mermaid assets without passing those assets to the renderer', async () => {
    const wrapper = mount(VersionDiagram, {
      props: {
        diagram: {
          diagramType: DiagramType.Mermaid,
          mermaidCode: 'flowchart TD\n  A@{ img: "https://example.invalid/logo.png" }',
        },
        zoom: 100,
      },
    })
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toContain('Unable to render this version')
    expect(wrapper.text()).not.toContain('example.invalid')
    expect(mermaid).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
