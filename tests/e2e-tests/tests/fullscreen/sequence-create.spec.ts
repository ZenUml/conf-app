// sequence-create:0..9 — Create flow for the Diagram (Mermaid, PlantUML &
// ZenUML) macro inside the fullscreen Forge bridge modal. Source of truth
// is docs/fullscreen-test-rerun-data.json.

import { test, expect } from '../../fixtures/mixpanel-test.js';
import { testConfig } from '../../config/test-config.js';
import {
  expectModalVisible,
  expectFullscreenLayout,
  expectPublishButtonState,
  fillEditorTitle,
  clickEditorPublish,
  expectModalClosed,
  clickHeaderClose,
  switchEditorTab,
  modalContentFrame,
} from '../../helpers/FullscreenModalHelper.js';
import { insertMacro } from '../../helpers/MacroFlowHelper.js';
import {
  bridgeModalFrame,
  dispatchSyntheticBeforeunload,
  dirtyEditor,
  readPersistedDraft,
} from '../../helpers/CloseGuardHelper.js';
import { createPageAndSetup } from '../insert/insert-helpers.js';

// Each test builds its own page, so the planner may place tests of this
// file on different shards (scripts/test-selection/plan.mjs splits a
// file per test only when it declares parallel mode).
test.describe.configure({ mode: 'parallel' });

test.describe('Sequence — Create flow', { tag: ['@test:sequence-create', '@variant:lite', '@variant:full', '@variant:diagramly', '@fullscreen', '@sequence', '@feature:create-diagram', '@interface:editor', '@scenario:create-diagram:editor', '@feature:publishing', '@scenario:publishing:editor'] }, () => {
  test.skip(!testConfig.isForge && !testConfig.isLite, 'Forge-only chrome');
  test.skip(!testConfig.macros.includes('sequence'), 'sequence not in profile');

  // sequence-create:0 — Slash menu finds the macro.
  // The act of inserting the macro proves it's findable; if the macro browser
  // returned 0 options or didn't include this macro, insertMacro() throws
  // immediately with the available-options diagnostic.
  test('sequence-create:0 — macro is findable in the element browser', async ({ page }) => {
    const { macroName } = await insertMacro(page, 'sequence');
    expect(macroName).toMatch(/Diagram \(Mermaid, PlantUML & ZenUML\)/);
  });

  // sequence-create:1 — Modal opens at fullscreen viewport.
  test('sequence-create:1 — modal opens at fullscreen viewport (header 70px)', async ({ page }) => {
    await insertMacro(page, 'sequence');
    await expectFullscreenLayout(page, 'edit');
  });

  // sequence-create:2 — a new user's first new diagram is Mermaid.
  // Each test starts with a fresh browser context, so no type is remembered.
  // Fails on a version from before the Mermaid default.
  test('sequence-create:2 — Mermaid tab selected by default with sample code', async ({ page }) => {
    await insertMacro(page, 'sequence', { productDefault: true });
    const frame = modalContentFrame(page, 'edit');
    await expect(frame.getByRole('tab', { name: 'Mermaid' })).toHaveAttribute('aria-selected', 'true');
    await expect(frame.locator('.cm-content, .CodeMirror').first()).toContainText('flowchart TD');
  });

  // sequence-create:2b — a user whose last tab was Sequence still opens in it.
  test('sequence-create:2b — remembered Sequence tab is selected with sample code', async ({ page }) => {
    await insertMacro(page, 'sequence');
    const frame = modalContentFrame(page, 'edit');
    const sequenceTab = frame.getByRole('tab', { name: 'Sequence' });
    // aria-selected="true" is the canonical signal.
    await expect(sequenceTab).toHaveAttribute('aria-selected', 'true');
    await expect(frame.locator('.cm-content, .CodeMirror').first()).toContainText('OrderController');
  });

  // sequence-create:3 — Tab switch to Mermaid.
  // Manual run noted Mermaid preview fails in dev (vendor not bundled);
  // the TAB SWITCH itself works. We verify only the editor mode changes —
  // not preview rendering — to keep the test stable across environments.
  test('sequence-create:3 — Mermaid tab switches editor mode', async ({ page }) => {
    await insertMacro(page, 'sequence');
    await switchEditorTab(page, 'Mermaid');
    const frame = modalContentFrame(page, 'edit');
    const mermaidTab = frame.getByRole('tab', { name: 'Mermaid' });
    await expect(mermaidTab).toHaveAttribute('aria-selected', 'true');
    // Editor should reflect Mermaid-syntax baseline (sequenceDiagram is
    // Mermaid's keyword for sequence diagrams).
    await expect(frame.locator('.cm-content, .CodeMirror').first()).toContainText(/sequenceDiagram|flowchart|graph/i);
  });

  // sequence-create:4 — Tab switch to PlantUML.
  test('sequence-create:4 — PlantUML tab switches editor mode', async ({ page }) => {
    await insertMacro(page, 'sequence');
    await switchEditorTab(page, 'PlantUML');
    const frame = modalContentFrame(page, 'edit');
    const plantTab = frame.getByRole('tab', { name: 'PlantUML' });
    await expect(plantTab).toHaveAttribute('aria-selected', 'true');
    // PlantUML syntax marker.
    await expect(frame.locator('.cm-content, .CodeMirror').first()).toContainText(/@startuml|@enduml/);
  });

  // sequence-create:5 — Publish stays disabled while the title is empty.
  //
  // In normal operation an empty title is transient: useAutoTitle fires on
  // editor mount and fills it within ~1.5s, and DiagramTitleInput.onClear()
  // re-triggers generation, so the product never leaves a diagram untitled.
  // The gate (`!this.$store.state.diagram.title` in Header.vue's
  // isPublishDisabled) is what prevents an untitled publish when the AI title
  // service is unavailable, which is the scenario this test pins: fail
  // /ai-generate-title, then assert the gate holds and releases on input.
  // This is release 2, which stays in force while local-first-sync-enabled is
  // OFF (division decision 2026-12-05); the override pins OFF on every site.
  test('sequence-create:5 — Publish stays disabled while the title is empty (AI title unavailable)', async ({ page }) => {
    test.skip(testConfig.isProd, 'production follows the Forge flag; the override is ignored there');
    await page.context().addInitScript(() => {
      try { localStorage.setItem('zenuml.localFirstSync', 'off'); } catch { /* storage blocked */ }
    });
    await page.route('**/ai-generate-title*', route =>
      route.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' }));
    await insertMacro(page, 'sequence');
    await expectPublishButtonState(page, 'disabled');
    await fillEditorTitle(page, `seq-title-${Date.now()}`);
    await expectPublishButtonState(page, 'enabled');
  });

  // ADR-0013 batch 1 (G3), local-first-sync-enabled ON: Publish is never
  // refused for a missing title; Publish names the diagram from its content
  // (model/sync/autoTitle.ts, unit-tested in Header.publishWithoutTitle.spec.ts).
  // The override is ignored in production, so the case runs only off production.
  test('sequence-create:5b — with local-first-sync-enabled ON, Publish stays enabled while the title is empty', async ({ page }) => {
    test.skip(testConfig.isProd, 'the local-first-sync override is ignored in production');
    await page.context().addInitScript(() => {
      try { localStorage.setItem('zenuml.localFirstSync', 'on'); } catch { /* storage blocked */ }
    });
    await page.route('**/ai-generate-title*', route =>
      route.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' }));
    await insertMacro(page, 'sequence');
    await expectPublishButtonState(page, 'enabled');
    await fillEditorTitle(page, `seq-title-${Date.now()}`);
    await expectPublishButtonState(page, 'enabled');
  });

  // sequence-create:6 — Title non-empty → Publish enabled.
  test('sequence-create:6 — non-empty title enables Publish', async ({ page }) => {
    await insertMacro(page, 'sequence');
    await fillEditorTitle(page, 'Test PlantUML Diagram');
    await expectPublishButtonState(page, 'enabled');
  });

  // sequence-create:7 — Publish persists macro on page.
  test('sequence-create:7 — Publish closes modal and inserts the macro', async ({ page }) => {
    await insertMacro(page, 'sequence');
    await fillEditorTitle(page, `seq-${Date.now()}`);
    await clickEditorPublish(page);
    await expectModalClosed(page, 'edit');
    // Forge extension container appears in the editor canvas.
    const inserted = page.locator('[data-testid="ForgeExtensionContainer"]').first();
    await expect(inserted).toBeVisible({ timeout: 30_000 });
  });

  // sequence-create:8 — Close clean.
  test('sequence-create:8 — clean editor: synthetic beforeunload is false', async ({ page }) => {
    await insertMacro(page, 'sequence');
    const result = await dispatchSyntheticBeforeunload(bridgeModalFrame(page));
    expect(result).toBe(false);
  });

  // sequence-create:9 — Close dirty.
  test('sequence-create:9 — dirty draft survives header close', async ({ page }) => {
    const { editorPage, macroName } = await insertMacro(page, 'sequence');
    await dirtyEditor(page, 'sequence');
    // view.onClose replaced beforeunload; the draft protects unsaved work.
    await expect.poll(async () => (await readPersistedDraft(bridgeModalFrame(page)))?.code ?? '', { timeout: 15_000 }).toContain('// dirty');
    await clickHeaderClose(page, 'edit');
    await expectModalClosed(page, 'edit');
    await editorPage.clickInsertElements();
    await editorPage.searchAndSelectMacro('diagram', macroName);
    await expect.poll(async () => (await readPersistedDraft(bridgeModalFrame(page)))?.code ?? '', { timeout: 15_000 }).toContain('// dirty');
  });
});
