// Sample cloud spot check: view an existing diagram, then edit and save it.
// Copy this file for the change under test; keep each check independent.
import { test, expect } from '../fixtures/mixpanel-test.js';
import { testConfig, TIMEOUTS } from '../config/test-config.js';
import { MacroPage } from '../pages/MacroPage.js';
import { openEditModal } from '../helpers/MacroFlowHelper.js';
import { clickEditorPublish, expectModalClosed } from '../helpers/FullscreenModalHelper.js';
import { fixturePageId, screenshot } from './fixture.js';

async function openFixture(page: import('@playwright/test').Page): Promise<MacroPage> {
  await page.goto(testConfig.pageUrl(fixturePageId()));
  await expect(page.locator('#title-text')).toBeVisible({ timeout: TIMEOUTS.FRAME_LOAD });
  const macroPage = new MacroPage(page);
  await macroPage.dismissSpotlightModal();
  return macroPage;
}

test.describe('Existing diagram', { tag: ['@view-edit'] }, () => {
  test('view shows the saved diagram', async ({ page }) => {
    const macroPage = await openFixture(page);
    await macroPage.assertMacroContent(macroPage.getSequenceMacroFrame(), 'Order Service (Demonstration only)');
    await screenshot(page, '01-view');
  });

  test('edit and save is still there after a reload', async ({ page }) => {
    const stamp = Date.now().toString(36);
    const message = `saved ${stamp}`;
    const macroPage = await openFixture(page);

    const editor = await openEditModal(page, 'sequence');
    await editor.locator('.cm-content[contenteditable="true"]').first().click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText(`title Spot check ${stamp}\nClient->Server: ${message}`);
    // The preview pane only: the code editor on the left holds the same text.
    await expect(editor.locator('#workspace-right').getByText(message).first()).toBeVisible({ timeout: TIMEOUTS.FRAME_LOAD });
    await screenshot(page, '02-edited');
    await clickEditorPublish(page);
    await expectModalClosed(page, 'edit', TIMEOUTS.FRAME_LOAD);

    await page.reload();
    await macroPage.dismissSpotlightModal();
    await macroPage.assertMacroContent(macroPage.getSequenceMacroFrame(), message);
    await screenshot(page, '03-after-reload');
  });
});
