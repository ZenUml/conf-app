/**
 * openEditorForType runs right after the byline modal opens, while it still says
 * "Reading this page...". On an empty page a type button only previews, so the
 * helper has to know which of the two layouts loaded before it clicks.
 */
import { describe, expect, it } from 'vitest';
import { openEditorForType } from '../e2e-tests/helpers/byline';

/** The byline panel: nothing but its loading line until something waits for it. */
function fakeByline(loaded: 'byline-empty' | 'byline-list') {
  const present = new Set(['byline-loading']);
  const clicked: string[] = [];
  const ids = (selector: string) => [...selector.matchAll(/data-testid="([^"]+)"/g)].map(m => m[1]);
  const load = () => {
    present.clear();
    for (const id of [loaded, 'byline-type-sequence']) present.add(id);
    if (loaded === 'byline-empty') present.add('byline-draw-example');
  };
  const locator = (selector: string) => {
    const self = {
      first: () => self,
      count: async () => ids(selector).filter(id => present.has(id)).length,
      waitFor: async () => {
        load();
        if (!ids(selector).some(id => present.has(id))) throw new Error(`timeout: ${selector}`);
      },
      click: async () => {
        // Playwright's click waits for the element to appear.
        if (!ids(selector).some(id => present.has(id))) load();
        clicked.push(...ids(selector));
      },
    };
    return self;
  };
  return { frame: { locator }, clicked };
}

describe('openEditorForType, called while the panel is still loading', () => {
  it('opens the editor from the preview on a page with no diagrams', async () => {
    const byline = fakeByline('byline-empty');
    await openEditorForType(byline.frame as never, '[data-testid="byline-type-sequence"]');
    expect(byline.clicked).toEqual(['byline-type-sequence', 'byline-draw-example']);
  });

  it('opens the editor from the type itself on a page with diagrams', async () => {
    const byline = fakeByline('byline-list');
    await openEditorForType(byline.frame as never, '[data-testid="byline-type-sequence"]');
    expect(byline.clicked).toEqual(['byline-type-sequence']);
  });
});
