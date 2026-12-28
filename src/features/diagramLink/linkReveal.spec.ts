import { beforeEach, describe, expect, it, vi } from 'vitest';

const mode = vi.hoisted(() => ({ editor: false, fullscreen: false }));
const isEditorMode = vi.hoisted(() => vi.fn(async () => mode.editor));
const isFullscreenMode = vi.hoisted(() => vi.fn(async () => mode.fullscreen));
vi.mock('@/model/globals/forgeGlobal', () => ({ isEditorMode, isFullscreenMode }));

const reveal = vi.hoisted(() => ({
  loaded: 0,
  settled: vi.fn(async () => {}),
  revealThisMacro: vi.fn(),
  followThisMacro: vi.fn(),
}));
vi.mock('@/utils/byline/revealDiagram', () => {
  reveal.loaded += 1;
  return {
    settled: reveal.settled,
    revealThisMacro: reveal.revealThisMacro,
    followThisMacro: reveal.followThisMacro,
  };
});

import { diagramLink, linkedThreadNonce, linkRevealKey, readDiagramLink, readPinPosition, revealFromDiagramLink } from './linkReveal';

const PAGE = 'https://example.atlassian.net/wiki/spaces/SD/pages/123/Title';
const LOCAL = '084ea729-4599-4c7f-bc8e-3886998274b3';

describe('linkRevealKey', () => {
  it.each([
    ['no location', undefined, LOCAL],
    ['no localId', `${PAGE}?zenumlDiagram=9&zenumlLocal=${LOCAL}`, undefined],
    ['a plain page url', PAGE, LOCAL],
    ['other query parameters only', `${PAGE}?focusedCommentId=5`, LOCAL],
    ['zenumlLocal without zenumlDiagram (not our link)', `${PAGE}?zenumlLocal=${LOCAL}&zn=a`, LOCAL],
    ['an empty zenumlDiagram', `${PAGE}?zenumlDiagram=&zenumlLocal=${LOCAL}`, LOCAL],
    ['a link to another macro', `${PAGE}?zenumlDiagram=9&zenumlLocal=other`, LOCAL],
    ['a link with no zenumlLocal', `${PAGE}?zenumlDiagram=9`, LOCAL],
  ])('is null for %s', (_name, location, localId) => {
    expect(linkRevealKey(location, localId)).toBeNull();
  });

  it('matches this macro and keys on the nonce', () => {
    expect(linkRevealKey(`${PAGE}?zenumlDiagram=9&zenumlLocal=${LOCAL}&dv=3&zn=abc`, LOCAL)).toBe(`${LOCAL}|abc`);
  });

  it('keys on the diagram version when there is no nonce', () => {
    expect(linkRevealKey(`${PAGE}?zenumlLocal=${LOCAL}&zenumlDiagram=9&dv=3`, LOCAL)).toBe(`${LOCAL}|3`);
  });

  it('keys on the localId alone when the link has neither', () => {
    expect(linkRevealKey(`${PAGE}?zenumlDiagram=9&zenumlLocal=${LOCAL}`, LOCAL)).toBe(`${LOCAL}|`);
  });

  it('reads parameters after a hash-free titled url Confluence redirects to', () => {
    const url = 'https://lite-stg.atlassian.net/wiki/spaces/SD/pages/457934019/Smoke+Test?zenumlLocal=y1&zenumlDiagram=x1';
    expect(linkRevealKey(url, 'y1')).toBe('y1|');
  });
});

describe('revealFromDiagramLink', () => {
  const linked = (extra = '') => ({
    localId: LOCAL,
    extension: { location: `${PAGE}?zenumlDiagram=9&zenumlLocal=${LOCAL}${extra}` },
  });

  beforeEach(() => {
    window.sessionStorage.clear();
    mode.editor = false;
    mode.fullscreen = false;
    vi.clearAllMocks();
  });

  it('does nothing on a normal load: no mode checks, no storage, no reveal import', async () => {
    const before = reveal.loaded;
    await revealFromDiagramLink({ localId: LOCAL, extension: { location: PAGE } });
    expect(isEditorMode).not.toHaveBeenCalled();
    expect(isFullscreenMode).not.toHaveBeenCalled();
    expect(window.sessionStorage.length).toBe(0);
    expect(reveal.loaded).toBe(before);
  });

  it('does nothing in the macro the link does not name', async () => {
    await revealFromDiagramLink({ localId: 'other', extension: linked().extension });
    expect(isEditorMode).not.toHaveBeenCalled();
    expect(reveal.revealThisMacro).not.toHaveBeenCalled();
  });

  it('reveals the named macro after the page settles, and follows it', async () => {
    await revealFromDiagramLink(linked('&zn=n1'));
    expect(reveal.settled).toHaveBeenCalledTimes(1);
    expect(reveal.revealThisMacro).toHaveBeenCalledTimes(1);
    expect(reveal.followThisMacro).toHaveBeenCalledTimes(1);
  });

  it('reveals once per tab for the same link', async () => {
    await revealFromDiagramLink(linked('&zn=n1'));
    await revealFromDiagramLink(linked('&zn=n1'));
    expect(reveal.revealThisMacro).toHaveBeenCalledTimes(1);
  });

  it('reveals again for a different link to the same macro', async () => {
    await revealFromDiagramLink(linked('&zn=n1'));
    await revealFromDiagramLink(linked('&zn=n2'));
    expect(reveal.revealThisMacro).toHaveBeenCalledTimes(2);
  });

  it('F1: a same-tab click on the same link again reveals again (an explicit navigation)', async () => {
    await revealFromDiagramLink(linked('&zn=n1'));
    await revealFromDiagramLink(linked('&zn=n1'), { navigated: true });
    expect(reveal.revealThisMacro).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['the editor', 'editor'],
    ['Fullscreen', 'fullscreen'],
  ] as const)('does not move %s', async (_name, key) => {
    mode[key] = true;
    await revealFromDiagramLink(linked('&zn=n1'));
    expect(reveal.revealThisMacro).not.toHaveBeenCalled();
    expect(window.sessionStorage.length).toBe(0);
  });
});

describe('diagramLink / readDiagramLink', () => {
  it('builds the page url without its query or hash, then reads the diagram and nonce back', () => {
    const href = diagramLink(`${PAGE}?focusedCommentId=5#comment-5`, { diagramId: '9', localId: LOCAL, nonce: 'abc' });
    expect(href).toBe(`${PAGE}?zenumlDiagram=9&zenumlLocal=${LOCAL}&zn=abc`);
    expect(readDiagramLink(href)).toEqual({ diagramId: '9', nonce: 'abc', pin: null });
    // The link the comment carries is the one this macro reveals from.
    expect(linkRevealKey(href, LOCAL)).toBe(`${LOCAL}|abc`);
  });

  it.each([
    ['a plain link', 'https://example.com/page'],
    ['an empty diagram id', `${PAGE}?zenumlDiagram=&zn=a`],
    ['text that is not a url', 'not a url zenumlDiagram=9'],
  ])('is null for %s', (_name, href) => {
    expect(readDiagramLink(href)).toBeNull();
  });
});

describe('pin data in the link', () => {
  const base = { diagramId: '9', localId: LOCAL, nonce: 'abc' };

  it('round-trips the position, version, Graph page and layout', () => {
    const href = diagramLink(PAGE, { ...base, pin: { x: 12.345, y: 67.891, dv: 4, graphPage: 2, refined: true } });
    expect(readDiagramLink(href)).toEqual({
      diagramId: '9', nonce: 'abc', pin: { x: 12.35, y: 67.89, dv: 4, graphPage: 2, refined: true },
    });
  });

  it('writes no pin parameters for a list-only comment', () => {
    const href = diagramLink(PAGE, base);
    expect(new URL(href).searchParams.has('px')).toBe(false);
    expect(readDiagramLink(href)?.pin).toBeNull();
  });

  it('ignores parameters it does not know: a later element pin still reads as a position pin', () => {
    const href = `${PAGE}?zenumlDiagram=9&zenumlLocal=${LOCAL}&zn=abc&px=10&py=20&dv=3&et=message&eid=m-7&future=1`;
    expect(readDiagramLink(href)).toEqual({ diagramId: '9', nonce: 'abc', pin: { x: 10, y: 20, dv: 3 } });
  });

  it('round-trips an element anchor, any text in its key included', () => {
    const anchor = { kind: 'zs', key: '{"p":[[-1,"async","A","B","A->B: ping & 100% /x?#",0]],"c":1,"g":0,"gc":1}', ox: 12.345, oy: 50 };
    const href = diagramLink(PAGE, { ...base, pin: { x: 10, y: 20, dv: 3, anchor } });
    expect(readDiagramLink(href)?.pin).toEqual({ x: 10, y: 20, dv: 3, anchor: { ...anchor, ox: 12.35 } });
  });

  it('reads a pin without an anchor, or with an incomplete one, as a position pin', () => {
    const at = `${PAGE}?zenumlDiagram=9&zenumlLocal=${LOCAL}&zn=abc&px=10&py=20&dv=3`;
    expect(readDiagramLink(at)?.pin).toEqual({ x: 10, y: 20, dv: 3 });
    expect(readDiagramLink(`${at}&ek=zp&ea=B`)?.pin).toEqual({ x: 10, y: 20, dv: 3 });
    expect(readDiagramLink(`${at}&ek=zp&eo=5,5`)?.pin).toEqual({ x: 10, y: 20, dv: 3 });
    expect(readDiagramLink(`${at}&ek=zp&ea=B&eo=5`)?.pin).toEqual({ x: 10, y: 20, dv: 3 });
    expect(readDiagramLink(`${at}&ek=zp&ea=B&eo=5,5`)?.pin).toEqual({ x: 10, y: 20, dv: 3, anchor: { kind: 'zp', key: 'B', ox: 5, oy: 5 } });
  });

  it('reads parameters in any order', () => {
    const href = `${PAGE}?py=20&zn=abc&dv=3&zenumlLocal=${LOCAL}&px=10&zenumlDiagram=9`;
    expect(readDiagramLink(href)?.pin).toEqual({ x: 10, y: 20, dv: 3 });
  });

  it.each([
    ['x missing', 'py=20'],
    ['y out of range', 'px=10&py=120'],
    ['x negative', 'px=-1&py=20'],
    ['x not a number', 'px=abc&py=20'],
    ['x empty', 'px=&py=20'],
  ])('is a list-only comment (still a diagram comment) when %s', (_name, query) => {
    const link = readDiagramLink(`${PAGE}?zenumlDiagram=9&zn=a&${query}`);
    expect(link).toEqual({ diagramId: '9', nonce: 'a', pin: null });
  });

  it('drops a malformed version instead of rejecting the pin', () => {
    expect(readDiagramLink(`${PAGE}?zenumlDiagram=9&px=1&py=2&dv=v3`)?.pin).toEqual({ x: 1, y: 2 });
  });

  it('drops a negative version or Graph page', () => {
    expect(readDiagramLink(`${PAGE}?zenumlDiagram=9&px=1&py=2&dv=-3&gp=-1`)?.pin).toEqual({ x: 1, y: 2 });
  });

  it('reads the Refined layout only from ml=r', () => {
    expect(readDiagramLink(`${PAGE}?zenumlDiagram=9&px=1&py=2&ml=x`)?.pin).toEqual({ x: 1, y: 2 });
    expect(readDiagramLink(`${PAGE}?zenumlDiagram=9&px=1&py=2&ml=r`)?.pin).toEqual({ x: 1, y: 2, refined: true });
  });

  it('writes no zn for a comment without a nonce', () => {
    const href = diagramLink(PAGE, { ...base, nonce: null });
    expect(new URL(href).searchParams.has('zn')).toBe(false);
  });
});

describe('linkedThreadNonce', () => {
  it('names the thread for this macro only', () => {
    const url = `${PAGE}?zenumlDiagram=9&zenumlLocal=${LOCAL}&zn=abc&px=1&py=2`;
    expect(linkedThreadNonce(url, LOCAL)).toBe('abc');
    expect(linkedThreadNonce(url, 'other')).toBeNull();
    expect(linkedThreadNonce(PAGE, LOCAL)).toBeNull();
    expect(linkedThreadNonce(undefined, LOCAL)).toBeNull();
  });
});

// A moved pin is stored in the page property and read back through
// readPinPosition; an element pin must keep its anchor there, or it stops
// following its element after the first Move pin.
describe('readPinPosition: element anchor', () => {
  const anchor = { kind: 'zs', key: '{"p":[[0,"sync","A","B","",0]],"c":1,"g":0,"gc":1}', ox: 40, oy: 55 };

  it('keeps a valid anchor', () => {
    expect(readPinPosition({ x: 10, y: 20, dv: 3, anchor })).toEqual({ x: 10, y: 20, dv: 3, anchor });
  });

  it('drops an anchor that is incomplete or out of range', () => {
    expect(readPinPosition({ x: 10, y: 20, anchor: { kind: 'zs', key: 'k', ox: 140, oy: 5 } })).toEqual({ x: 10, y: 20 });
    expect(readPinPosition({ x: 10, y: 20, anchor: { kind: 'zs', ox: 1, oy: 5 } })).toEqual({ x: 10, y: 20 });
    expect(readPinPosition({ x: 10, y: 20, anchor: 'zs' })).toEqual({ x: 10, y: 20 });
  });
});
