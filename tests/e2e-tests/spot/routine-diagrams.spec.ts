// Routine cloud spot checks: an existing Mermaid, PlantUML and Graph (DrawIO)
// diagram is viewed, edited, published and checked again after a reload.
// Each test makes its own page through the API, so it needs no parent page.
import { test, expect } from '../fixtures/mixpanel-test.js';
import type { FrameLocator, Locator, Page } from '@playwright/test';
import { testConfig, TIMEOUTS } from '../config/test-config.js';
import { MacroPage } from '../pages/MacroPage.js';
import { openEditModal } from '../helpers/MacroFlowHelper.js';
import { clickEditorPublish, expectModalClosed } from '../helpers/FullscreenModalHelper.js';
import { PageCreator } from '../utils/page-creator.js';
import { moveToPvt } from '../tests/insert/insert-helpers.js';
import { screenshot } from './fixture.js';

async function openNewPage(page: Page, options: Parameters<PageCreator['createTestPage']>[0]) {
  const pageId = await new PageCreator(page).createTestPage(options);
  expect(pageId, 'the test page was created').toMatch(/^\d+$/);
  if (testConfig.isProd) {
    await moveToPvt(page.request, pageId).catch((e) => console.warn(`PVT move failed for ${pageId}: ${e.message}`));
  }
  await page.goto(testConfig.pageUrl(pageId));
  const macroPage = new MacroPage(page);
  await macroPage.dismissSpotlightModal();
  return macroPage;
}

const shows = (frame: FrameLocator | Locator, text: string) =>
  expect(frame.getByText(text).first()).toBeVisible({ timeout: TIMEOUTS.FRAME_LOAD });

/** Replace the source of a text diagram, wait for the preview, publish. */
async function retype(page: Page, code: string, expected: string, shot: string) {
  const editor = await openEditModal(page, 'sequence');
  await editor.locator('.cm-content[contenteditable="true"]').first().click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(code);
  // The preview pane only: the code editor holds the same text.
  await shows(editor.locator('#workspace-right'), expected);
  await screenshot(page, shot);
  await clickEditorPublish(page);
  await expectModalClosed(page, 'edit', TIMEOUTS.FRAME_LOAD);
}

test.describe('Routine diagrams', { tag: ['@routine'] }, () => {
  test('Mermaid: view, edit, and still there after a reload', async ({ page }) => {
    const macroPage = await openNewPage(page, { mermaid: true });
    const viewer = macroPage.getSequenceMacroFrame();
    await shows(viewer, 'A Gantt Diagram');
    await screenshot(page, 'mermaid-01-view');

    const saved = `saved ${Date.now().toString(36)}`;
    await retype(page, `graph TD\n  A[Start] --> B[${saved}]`, saved, 'mermaid-02-edited');

    await page.reload();
    await macroPage.dismissSpotlightModal();
    await shows(viewer, saved);
    await screenshot(page, 'mermaid-03-after-reload');
  });

  test('PlantUML: view, edit, and still there after a reload', async ({ page }) => {
    const macroPage = await openNewPage(page, { plantuml: true });
    const viewer = macroPage.getSequenceMacroFrame();
    await shows(viewer, 'Demo request');
    await screenshot(page, 'plantuml-01-view');

    const saved = `saved ${Date.now().toString(36)}`;
    await retype(page, `@startuml\nAlice -> Bob: ${saved}\n@enduml`, saved, 'plantuml-02-edited');

    await page.reload();
    await macroPage.dismissSpotlightModal();
    await shows(viewer, saved);
    await screenshot(page, 'plantuml-03-after-reload');
  });

  test('Graph: view, edit, and still there after a reload', async ({ page }) => {
    const macroPage = await openNewPage(page, { graph: true });
    const viewer = macroPage.getGraphMacroFrame();
    await shows(viewer, "Lamp doesn't work");
    await screenshot(page, 'graph-01-view');

    const saved = `saved ${Date.now().toString(36)}`;
    const editor = await openEditModal(page, 'graph');
    const drawio = editor.locator('iframe').contentFrame();
    const canvas = drawio.locator('.geDiagramContainer');
    // Rename the one shape the way a user does: double-click, type, Ctrl+Enter.
    await canvas.getByText("Lamp doesn't work").dblclick({ timeout: TIMEOUTS.FRAME_LOAD });
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(saved);
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(canvas).toContainText(saved);
    await screenshot(page, 'graph-02-edited');
    await clickEditorPublish(page, { nested: 'drawio' });
    await expectModalClosed(page, 'edit', TIMEOUTS.FRAME_LOAD);

    await page.reload();
    await macroPage.dismissSpotlightModal();
    await shows(viewer, saved);
    await screenshot(page, 'graph-03-after-reload');
  });
});
