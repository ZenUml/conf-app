// A new diagram opens on sample code, and auto-title names it within seconds.
// That title must follow the user's own code; a typed title must never change.
// The title service is mocked, so the assertions do not depend on model output.

import { test, expect } from '../../fixtures/mixpanel-test.js';
import { testConfig } from '../../config/test-config.js';
import { fillEditorTitle, modalContentFrame } from '../../helpers/FullscreenModalHelper.js';
import { insertMacro } from '../../helpers/MacroFlowHelper.js';
import type { Page } from '@playwright/test';

test.describe.configure({ mode: 'parallel' });

const SAMPLE_TITLE = 'Request Review Process';
const OWN_TITLE = 'Checkout Stock Check';
// 1.5 s debounce, the request, then 40 ms per typed character.
const TITLE_TIMEOUT = 20_000;

/** Answers with a title for the sample or for the user's code, and records the code sent. */
async function mockTitleService(page: Page): Promise<string[]> {
  const sent: string[] = [];
  await page.route('**/ai-generate-title*', async (route) => {
    const dsl: string = route.request().postDataJSON()?.dsl ?? '';
    sent.push(dsl);
    await route.fulfill({
      status: 200,
      contentType: 'text/plain',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: dsl.includes('Request submitted') ? SAMPLE_TITLE : OWN_TITLE,
    });
  });
  return sent;
}

const titleInput = (page: Page) => modalContentFrame(page, 'edit').getByPlaceholder('Untitled diagram');

async function replaceCode(page: Page, code: string): Promise<void> {
  const editor = modalContentFrame(page, 'edit').locator('.cm-content[contenteditable="true"]').first();
  await editor.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(code);
  await expect(editor).not.toContainText('Request submitted');
}

test.describe('Auto-title of a new diagram', { tag: ['@test:mermaid', '@variant:lite', '@variant:full', '@variant:diagramly', '@editor', '@fullscreen', '@mermaid', '@ai', '@feature:titles', '@interface:editor', '@scenario:titles:editor'] }, () => {
  test.skip(!testConfig.macros.includes('sequence'), 'diagram macro not in profile');

  test('a title made from the sample is replaced after the sample is replaced', async ({ page }) => {
    await mockTitleService(page);
    await insertMacro(page, 'sequence', { productDefault: true });
    await expect(titleInput(page)).toHaveValue(SAMPLE_TITLE, { timeout: TITLE_TIMEOUT });

    await replaceCode(page, 'flowchart LR\n  Cart --> Stock\n  Stock --> Ship');
    await expect(titleInput(page)).toHaveValue(OWN_TITLE, { timeout: TITLE_TIMEOUT });
  });

  test('a typed title is kept after the sample is replaced', async ({ page }) => {
    const sent = await mockTitleService(page);
    await insertMacro(page, 'sequence', { productDefault: true });
    await expect(titleInput(page)).toHaveValue(SAMPLE_TITLE, { timeout: TITLE_TIMEOUT });

    await fillEditorTitle(page, 'My own title');
    await replaceCode(page, 'flowchart LR\n  Cart --> Stock\n  Stock --> Ship');
    // No event marks "nothing happened": wait well past the 1.5 s debounce.
    await page.waitForTimeout(5_000);
    await expect(titleInput(page)).toHaveValue('My own title');
    expect(sent.filter((dsl) => dsl.includes('Cart')), 'no title request for the new code').toEqual([]);
  });
});
