import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ForgeGraphViewerEmbed from './ForgeGraphViewerEmbed.vue';
import { reportDiagramReady } from '@/utils/fullscreenReady';
import { whenDrawioMathSettled } from '@/utils/drawio/loadDrawioViewer';

vi.mock('./GenericViewer.vue', () => ({ default: { template: '<div><slot /></div>' } }));
vi.mock('@/utils/window', () => ({ trackEvent: vi.fn() }));
vi.mock('@/utils/fullscreenReady', () => ({ reportDiagramReady: vi.fn() }));
vi.mock('@/utils/drawio/loadDrawioViewer', () => ({
  ensureDrawioMathForDocument: vi.fn(),
  ensureDrawioViewerLoaded: vi.fn(async () => undefined),
  whenDrawioMathSettled: vi.fn(async () => true),
}));

const graphXml = (label: string) => `<mxGraphModel math="1"><root><mxCell value="${label}"/></root></mxGraphModel>`;
let wrapper: VueWrapper | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('Graph', {});
  vi.stubGlobal('mxUtils', { parseXml: (source: string) => new DOMParser().parseFromString(source, 'application/xml') });
  vi.stubGlobal('GraphViewer', class {
    graph = { mathEnabled: true };

    constructor(container: HTMLElement) {
      container.innerHTML = '<svg></svg>';
    }
  });
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.unstubAllGlobals();
});

function holdMath() {
  let finish!: (settled: boolean) => void;
  const math = new Promise<boolean>(resolve => { finish = resolve; });
  vi.mocked(whenDrawioMathSettled).mockReturnValue(math);
  return finish;
}

describe('Draw.io embed render receipt', () => {
  it('reports a connected diagram only after its math labels are ready', async () => {
    const finish = holdMath();
    const source = graphXml('Equation');
    wrapper = mount(ForgeGraphViewerEmbed, { attachTo: document.body, props: { doc: { graphXml: source } } });
    await flushPromises();
    const canvas = wrapper.get('svg').element.parentElement!;
    expect(reportDiagramReady).not.toHaveBeenCalled();

    canvas.insertAdjacentHTML('beforeend', '<span>Equation x²</span>');
    finish(true);
    await flushPromises();
    expect(vi.mocked(reportDiagramReady).mock.calls).toEqual([[canvas, 'graph', source]]);
    expect(canvas.textContent).toContain('Equation x²');
  });

  it('does not report a superseded graph when shared MathJax startup completes', async () => {
    const finish = holdMath();
    const source = graphXml('Current');
    wrapper = mount(ForgeGraphViewerEmbed, { attachTo: document.body, props: { doc: { graphXml: graphXml('Previous') } } });
    await flushPromises();
    await wrapper.setProps({ doc: { graphXml: source } });
    finish(true);
    await flushPromises();
    expect(vi.mocked(reportDiagramReady).mock.calls).toEqual([[wrapper.get('svg').element.parentElement, 'graph', source]]);
  });

  it('does not report readiness if MathJax fails to finish', async () => {
    const finish = holdMath();
    wrapper = mount(ForgeGraphViewerEmbed, { attachTo: document.body, props: { doc: { graphXml: graphXml('Equation') } } });
    await flushPromises();
    finish(false);
    await flushPromises();
    expect(reportDiagramReady).not.toHaveBeenCalled();
  });
});
