import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as htmlToImage from 'html-to-image';
import { captureBlob, inlineCaptureSvgImages, prepareSequenceCaptureSvg, TRANSPARENT_PIXEL } from './captureBlob';
import { getDiagramFontFaceCss } from '@zenuml/core';
import { CaptureStageError } from './captureFailure';
import { setExternalIconState, clearExternalIconState } from '../utils/graph/externalIconState';
import { setDiagramFontState, _resetDiagramFontStateForTesting } from '../utils/fonts/diagramFontState';

vi.mock('@/utils/requestUtil', () => ({ callRemote: vi.fn() }));
vi.mock('@zenuml/core', () => ({
  getDiagramFontFaceCss: vi.fn(async () => undefined),
}));

// The defect these tests pin down: html-to-image's own toBlob() resolves ONLY
// from inside a requestAnimationFrame callback, and Chrome runs no animation
// frames in an offscreen cross-origin iframe — which is every Forge macro
// below the fold. `captureBlob` must produce a Blob under exactly those
// conditions.

const SVG_URL = 'data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E';

type ImageStub = {
  onload: (() => void) | null;
  onerror: (() => void) | null;
  decode?: () => Promise<void>;
  naturalWidth: number;
  naturalHeight: number;
  crossOrigin?: string;
  decoding?: string;
  src: string;
};

function stubImage(decodeBehaviour: 'ok' | 'reject' | 'absent') {
  const created: ImageStub[] = [];
  class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 300;
    naturalHeight = 120;
    crossOrigin?: string;
    decoding?: string;
    #src = '';
    constructor() {
      if (decodeBehaviour !== 'absent') {
        (this as unknown as ImageStub).decode = () =>
          decodeBehaviour === 'ok'
            ? Promise.resolve()
            : Promise.reject(new DOMException('bad image', 'EncodingError'));
      }
      created.push(this as unknown as ImageStub);
    }
    get src() { return this.#src; }
    set src(v: string) { this.#src = v; queueMicrotask(() => this.onload?.()); }
  }
  vi.stubGlobal('Image', FakeImage as unknown as typeof Image);
  return created;
}

function makeNode(): HTMLElement {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: 300, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: 120, configurable: true });
  document.body.appendChild(el);
  return el;
}

function stubCanvas() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement, cb: BlobCallback,
  ) { cb(new Blob(['png'], { type: 'image/png' })); } as HTMLCanvasElement['toBlob']);
}

function settlesWithin<T>(p: Promise<T>, ms: number): Promise<T | 'timeout'> {
  return Promise.race([p, new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), ms))]);
}

describe('captureBlob failure stages (#1061)', () => {
  let node: HTMLElement;
  beforeEach(() => {
    node = makeNode();
    stubCanvas();
    vi.spyOn(htmlToImage, 'toSvg').mockResolvedValue(SVG_URL);
  });
  afterEach(() => { node.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  async function rejection(p: Promise<unknown>): Promise<CaptureStageError> {
    const err = await p.then(() => undefined, (e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(CaptureStageError);
    return err as CaptureStageError;
  }

  it('tags a toSvg rejection with a raw DOM Event as dom_to_svg and keeps the Event as cause', async () => {
    stubImage('ok');
    const ev = new Event('error');
    vi.spyOn(htmlToImage, 'toSvg').mockRejectedValue(ev);
    const err = await rejection(captureBlob(node));
    expect(err.stage).toBe('dom_to_svg');
    expect(err.cause).toBe(ev);
  });

  it('tags an icon that cannot be embedded as inline_images', async () => {
    stubImage('ok');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="https://icons.example.com/a.svg"/></svg>';
    vi.spyOn(htmlToImage, 'toSvg').mockResolvedValue(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    expect((await rejection(captureBlob(node))).stage).toBe('inline_images');
  });

  it('tags an SVG that will not load as svg_load', async () => {
    class FailingImage {
      onload: (() => void) | null = null;
      onerror: ((e?: unknown) => void) | null = null;
      #src = '';
      get src() { return this.#src; }
      set src(v: string) { this.#src = v; queueMicrotask(() => this.onerror?.(new Event('error'))); }
    }
    vi.stubGlobal('Image', FailingImage as unknown as typeof Image);
    const err = await rejection(captureBlob(node));
    expect(err.stage).toBe('svg_load');
    expect(err.message).toMatch(/failed to load/);
  });

  it('tags a missing 2d context as canvas', async () => {
    stubImage('ok');
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect((await rejection(captureBlob(node))).stage).toBe('canvas');
  });

  it('distinguishes a missing capture node from an icon proxy failure', async () => {
    const err = await rejection(captureBlob(undefined as unknown as HTMLElement));
    expect(err.stage).toBe('capture_target');
    expect(err.cause).toBeInstanceOf(TypeError);
  });

  it('tags a failed icon proxy as external_icons', async () => {
    stubImage('ok');
    const root = document.createElement('div');
    root.setAttribute('data-diagram-capture-root', '');
    node.appendChild(root);
    setExternalIconState(root, Promise.resolve({ ok: false, code: 'timeout' }));
    try {
      expect((await rejection(captureBlob(node))).stage).toBe('external_icons');
    } finally {
      clearExternalIconState(root);
    }
  });
});

describe('captureBlob', () => {
  let node: HTMLElement;
  beforeEach(() => {
    node = makeNode();
    stubCanvas();
    vi.spyOn(htmlToImage, 'toSvg').mockResolvedValue(SVG_URL);
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  });
  afterEach(() => { node.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('produces a PNG blob when requestAnimationFrame never fires (offscreen Forge iframe)', async () => {
    stubImage('ok');
    const blob = await settlesWithin(captureBlob(node, { backgroundColor: 'white', skipFonts: true }), 2000);
    expect(blob).toBeInstanceOf(Blob);
    expect((blob as Blob).type).toBe('image/png');
  });

  it('still produces a blob when img.decode() rejects', async () => {
    stubImage('reject');
    const blob = await settlesWithin(captureBlob(node, { backgroundColor: 'white' }), 2000);
    expect(blob).toBeInstanceOf(Blob);
  });

  it('still produces a blob when the browser has no img.decode()', async () => {
    stubImage('absent');
    const blob = await settlesWithin(captureBlob(node, { backgroundColor: 'white' }), 2000);
    expect(blob).toBeInstanceOf(Blob);
  });

  it('rejects (rather than hanging) when the capture SVG fails to load', async () => {
    class FailingImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 0;
      naturalHeight = 0;
      #src = '';
      get src() { return this.#src; }
      set src(v: string) { this.#src = v; queueMicrotask(() => this.onerror?.()); }
    }
    vi.stubGlobal('Image', FailingImage as unknown as typeof Image);
    await expect(settlesWithin(captureBlob(node), 2000)).rejects.toThrow(/failed to load/);
  });

  it('passes the caller options straight through to html-to-image toSvg', async () => {
    stubImage('ok');
    await captureBlob(node, { backgroundColor: 'white', skipFonts: true });
    expect(htmlToImage.toSvg).toHaveBeenCalledWith(node, { backgroundColor: 'white', skipFonts: true });
  });

  it('adds the hosted-font fontEmbedCSS to toSvg when available, keeping the caller options', async () => {
    stubImage('ok');
    const css = '@font-face{font-family:"IBM Plex Sans"}';
    setDiagramFontState('plex');
    vi.mocked(getDiagramFontFaceCss).mockResolvedValueOnce(css);
    await captureBlob(node, { backgroundColor: 'white', skipFonts: true });
    expect(htmlToImage.toSvg).toHaveBeenCalledWith(node, { backgroundColor: 'white', skipFonts: true, fontEmbedCSS: css });
  });

  it('does not override a caller-supplied fontEmbedCSS', async () => {
    stubImage('ok');
    setDiagramFontState('plex');
    vi.mocked(getDiagramFontFaceCss).mockResolvedValueOnce('hosted');
    await captureBlob(node, { fontEmbedCSS: 'mine' });
    expect(htmlToImage.toSvg).toHaveBeenCalledWith(node, { fontEmbedCSS: 'mine' });
  });

  it('DOCUMENTS THE DEFECT: html-to-image createImage() never settles without animation frames', async () => {
    stubImage('ok');
    const createImage = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => { img.decode!().then(() => { requestAnimationFrame(() => resolve(img)); }); };
      img.onerror = reject; img.crossOrigin = 'anonymous'; img.decoding = 'async'; img.src = url;
    });
    expect(await settlesWithin(createImage(SVG_URL), 500)).toBe('timeout');
  });

  it('DOCUMENTS THE DEFECT: html-to-image createImage() never settles when decode() rejects', async () => {
    stubImage('reject');
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { queueMicrotask(() => cb(0)); return 1; });
    const createImage = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => { const derived = img.decode!().then(() => { requestAnimationFrame(() => resolve(img)); }); derived.catch(() => undefined); };
      img.onerror = reject; img.src = url;
    });
    expect(await settlesWithin(createImage(SVG_URL), 500)).toBe('timeout');
  });
});

describe('prepareSequenceCaptureSvg', () => {
  it('clears only ZenUML canvas/frame surfaces in the serialized clone', () => {
    const source = document.createElement('div');
    source.innerHTML = '<div class="zenuml"><div /></div>';
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div class="bg-skin-canvas" style="background-color: rgb(255, 255, 255);"><div class="frame bg-skin-frame" style="background-color: rgb(255, 255, 255);"><div class="participant" style="background-color: rgb(238, 238, 238);" /></div></div></foreignObject></svg>';
    const prepared = prepareSequenceCaptureSvg(svg, source);
    expect(prepared).toContain('class="bg-skin-canvas" style="background-color: transparent;"');
    expect(prepared).toContain('class="frame bg-skin-frame" style="background-color: transparent;"');
    expect(prepared).toContain('class="participant" style="background-color: rgb(238, 238, 238);"');
  });
  it('leaves non-Sequence captures unchanged', () => {
    const source = document.createElement('div');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="white" /></svg>';
    expect(prepareSequenceCaptureSvg(svg, source)).toBe(svg);
  });
});

// The PNG must match the page. Each test runs html-to-image's real clone, drops the
// page stylesheet, and reads what the clone paints on its own, as the PNG does.
describe('prepareSequenceCaptureSvg keeps what the page paints', () => {
  const RED = 'rgb(255, 0, 0)';
  const WHITE = 'rgb(255, 255, 255)';
  const CSS = `
    .zenuml .fill-none { fill: none } .zenuml .stroke-current { stroke: currentColor }
    .zenuml .stroke-skin-group { stroke: ${RED} }
    .zenuml .bg-skin-canvas, .zenuml .bg-skin-frame { background-color: ${WHITE} }`;
  let mounted: Element[] = [];

  async function paintedClone(markup: string): Promise<HTMLElement> {
    vi.stubGlobal('SVGImageElement', class {}); // jsdom has none; html-to-image checks it
    const { toSvg } = await vi.importActual<typeof import('html-to-image')>('html-to-image');
    const style = document.createElement('style');
    style.textContent = CSS;
    const source = document.createElement('div');
    source.innerHTML = `<div class="zenuml">${markup}</div>`;
    document.head.appendChild(style);
    document.body.appendChild(source);
    mounted = [style, source];
    const prepared = prepareSequenceCaptureSvg(await toSvg(source, { skipFonts: true, width: 30, height: 24 }), source);
    mounted.forEach((element) => element.remove());
    const host = document.createElement('div');
    host.innerHTML = decodeURIComponent(prepared.slice(prepared.indexOf(',') + 1));
    // jsdom applies only HTML <style> elements; a browser also applies the clone's SVG one.
    const paint = document.createElement('style');
    paint.textContent = [...host.querySelectorAll('style')].map((element) => element.textContent).join('\n');
    document.body.appendChild(host);
    document.body.appendChild(paint);
    mounted = [host, paint];
    return host;
  }

  afterEach(() => {
    mounted.forEach((element) => element.remove());
    vi.unstubAllGlobals();
  });

  it('draws a self-call loop as an outline, not a filled black block', async () => {
    const clone = await paintedClone('<svg class="arrow"><path class="stroke-current stroke-1 fill-none" d="M0,2 L26,2 L26,15 L14,15"></path></svg>');
    const loop = getComputedStyle(clone.querySelector('path')!);
    expect(loop.getPropertyValue('fill')).toBe('none');
    expect(loop.getPropertyValue('stroke').toLowerCase()).toBe('currentcolor');
  });

  it('draws the dashed outline of a participant group', async () => {
    const clone = await paintedClone('<svg><rect fill="none" class="stroke-skin-group" stroke-width="1" stroke-dasharray="4 4"></rect></svg>');
    expect(getComputedStyle(clone.querySelector('rect')!).getPropertyValue('stroke')).toBe(RED);
  });

  it('hides the scrollbars of the diagram, which a PNG would show as a grey bar', async () => {
    const clone = await paintedClone('<div class="sequence-diagram" style="overflow: auto; scrollbar-width: auto;"></div>');
    const rules = [...clone.querySelectorAll('style')].map((element) => element.textContent).join('\n');
    expect(rules).toContain('.zenuml, .zenuml * { scrollbar-width: none !important; }');
  });

  it('keeps the REF box and its label opaque while the canvas and frame turn transparent', async () => {
    const clone = await paintedClone('<div class="bg-skin-canvas"><div class="frame bg-skin-frame"><div class="fragment-ref bg-skin-frame"><div class="polygon-content bg-skin-frame">Ref</div></div></div></div>');
    const background = (selector: string) => clone.querySelector<HTMLElement>(selector)!.style.backgroundColor;
    expect(background('.polygon-content')).toBe(WHITE);
    expect(background('.fragment-ref')).toBe(WHITE);
    expect(background('.frame')).toBe('transparent');
    expect(background('.bg-skin-canvas')).toBe('transparent');
  });
});

describe('inlineCaptureSvgImages', () => {
  const asDataUrl = (markup: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  const fromDataUrl = (url: string) => decodeURIComponent(url.slice(url.indexOf(',') + 1));
  const iconSvg = (hrefs: string[]) => asDataUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${
      hrefs.map((href) => `<image xlink:href="${href}" x="1" y="2" width="60" height="60"/>`).join('')
    }</svg>`,
  );

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('replaces an xlink:href icon URL with a data URL, because an SVG drawn as an image cannot load it', async () => {
    const fetchIcon = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['<svg/>'], { type: 'image/svg+xml' }) }));
    vi.stubGlobal('fetch', fetchIcon);

    const result = fromDataUrl(await inlineCaptureSvgImages(iconSvg(['https://cdn.example/drawio/img/lib/a.svg'])));

    expect(fetchIcon).toHaveBeenCalledWith('https://cdn.example/drawio/img/lib/a.svg');
    expect(result).toContain('data:image/svg+xml;base64,');
    expect(result).not.toContain('https://cdn.example/drawio/img/lib/a.svg');
    expect(result).toContain('width="60"');
  });

  it('fetches a repeated icon once', async () => {
    const fetchIcon = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['<svg/>'], { type: 'image/svg+xml' }) }));
    vi.stubGlobal('fetch', fetchIcon);
    const url = 'https://cdn.example/drawio/img/lib/a.svg';

    const result = fromDataUrl(await inlineCaptureSvgImages(iconSvg([url, url, url])));

    expect(fetchIcon).toHaveBeenCalledTimes(1);
    expect(result).not.toContain(url);
  });

  it('leaves an SVG with only data URLs or no images byte for byte', async () => {
    const fetchIcon = vi.fn();
    vi.stubGlobal('fetch', fetchIcon);
    const embedded = iconSvg(['data:image/png;base64,AAAA']);
    const plain = asDataUrl('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>');

    expect(await inlineCaptureSvgImages(embedded)).toBe(embedded);
    expect(await inlineCaptureSvgImages(plain)).toBe(plain);
    expect(fetchIcon).not.toHaveBeenCalled();
  });

  it('rejects when an icon cannot be fetched, so no PNG with a broken icon is saved', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));

    await expect(inlineCaptureSvgImages(iconSvg(['https://cdn.example/missing.svg']))).rejects.toThrow('missing.svg');
  });

  it('with skipUnloadable, blanks an icon that cannot be fetched and reports how many it blanked', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('missing')
      ? Promise.reject(new TypeError('Failed to fetch'))
      : { ok: true, blob: async () => new Blob(['<svg/>'], { type: 'image/svg+xml' }) })));
    const onSkipped = vi.fn();

    const result = fromDataUrl(await inlineCaptureSvgImages(
      iconSvg(['https://blocked.example/missing.png', 'https://cdn.example/ok.svg']),
      { skipUnloadable: true, onSkipped },
    ));

    expect(result).not.toContain('https://blocked.example/missing.png');
    expect(result).toContain(TRANSPARENT_PIXEL);
    expect(result).not.toContain('https://cdn.example/ok.svg');
    expect(onSkipped).toHaveBeenCalledWith(1);
  });
});

describe('captureBlob and graph icons that the proxy could not load', () => {
  it('rejects before any rendering, so no PNG is produced, when the icon proxy failed', async () => {
    const { startExternalIconProxy } = await import('@/utils/graph/externalIcons');
    const requestUtil = await import('@/utils/requestUtil');
    vi.mocked(requestUtil.callRemote).mockRejectedValue(Object.assign(new Error('HTTP 500'), { status: 500 }));
    (window as any).mxUtils = { getXml: () => 'image=https://icons.diagrams.net/assets/a.svg;' };
    const node = document.createElement('div');
    const root = document.createElement('div');
    root.setAttribute('data-diagram-capture-root', '');
    node.appendChild(root);
    await startExternalIconProxy({ viewer: { xmlNode: {}, getImageUrl: (u: string) => u, graph: { refresh() {} } } as any, container: root, track: () => {} });
    const toSvg = vi.spyOn(htmlToImage, 'toSvg');
    await expect(captureBlob(node)).rejects.toThrow(/icon proxy/i);
    expect(toSvg).not.toHaveBeenCalled();
  });
});

describe('captureBlob skipUnloadableImages (Export PNG dialog)', () => {
  beforeEach(() => {
    stubImage('ok');
    stubCanvas();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('gives html-to-image a transparent placeholder, so an image it cannot fetch does not reject the capture', async () => {
    const toSvg = vi.spyOn(htmlToImage, 'toSvg').mockResolvedValue(SVG_URL);

    await captureBlob(makeNode(), { skipFonts: true, skipUnloadableImages: true });

    expect(toSvg).toHaveBeenCalledWith(expect.any(HTMLElement), {
      skipFonts: true,
      imagePlaceholder: TRANSPARENT_PIXEL,
      // Needed as well: the library caches a failed fetch as '' per URL, so a
      // strict capture earlier on the page defeats the placeholder.
      onImageErrorHandler: expect.any(Function),
    });
  });

  it('reports the images it blanked in the inlining step', async () => {
    const svg = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="https://blocked.example/a.png"/></svg>',
    )}`;
    vi.spyOn(htmlToImage, 'toSvg').mockResolvedValue(svg);
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    const onSkippedImages = vi.fn();

    const blob = await captureBlob(makeNode(), { skipUnloadableImages: true, onSkippedImages });

    expect(blob).toBeInstanceOf(Blob);
    expect(onSkippedImages).toHaveBeenCalledWith(1);
  });

  it('keeps the strict default for the backup PNG: no placeholder', async () => {
    const toSvg = vi.spyOn(htmlToImage, 'toSvg').mockResolvedValue(SVG_URL);

    await captureBlob(makeNode(), { skipFonts: true });

    expect(toSvg).toHaveBeenCalledWith(expect.any(HTMLElement), { skipFonts: true });
  });
});
