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

import { diagramLink, linkRevealKey, readDiagramLink, revealFromDiagramLink } from './linkReveal';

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
    expect(readDiagramLink(href)).toEqual({ diagramId: '9', nonce: 'abc' });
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
