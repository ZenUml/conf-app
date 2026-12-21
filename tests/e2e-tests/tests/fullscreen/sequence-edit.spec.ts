// sequence-edit:0..7 — Edit flow for an existing Diagram (Sequence) macro.
// Each test seeds the macro by running the create+publish flow, then opens
// the Edit modal. This is intentionally stateful within a test (not across
// tests) — Confluence pages are heavyweight to set up.

import { test, expect } from '../../fixtures/mixpanel-test.js';
import { testConfig } from '../../config/test-config.js';
import {
  expectFullscreenLayout,
  fillEditorTitle,
  clickEditorPublish,
  expectModalClosed,
  clickHeaderClose,
  modalContentFrame,
} from '../../helpers/FullscreenModalHelper.js';
import { insertAndPublishMacro, insertMacro, openEditModal } from '../../helpers/MacroFlowHelper.js';
import { MacroPage } from '../../pages/MacroPage.js';
import {
  bridgeModalFrame,
  dispatchSyntheticBeforeunload,
  dirtyEditor,
  listDraftKeys,
  readPersistedDraft,
} from '../../helpers/CloseGuardHelper.js';

// Each test builds its own page, so the planner may place tests of this
// file on different shards (scripts/test-selection/plan.mjs splits a
// file per test only when it declares parallel mode).
test.describe.configure({ mode: 'parallel' });

test.describe('Sequence — Edit flow', { tag: ['@test:sequence-edit', '@variant:lite', '@variant:full', '@variant:diagramly', '@fullscreen', '@sequence', '@feature:editing', '@interface:fullscreen-editor', '@scenario:editing:fullscreen-editor', '@feature:publishing', '@scenario:publishing:fullscreen-editor', '@interface:inline-viewer', '@scenario:editing:inline-viewer'] }, () => {
  test.skip(!testConfig.isForge && !testConfig.isLite, 'Forge-only chrome');
  test.skip(!testConfig.macros.includes('sequence'), 'sequence not in profile');

  async function seed(page: import('@playwright/test').Page, title: string) {
    return insertAndPublishMacro(page, 'sequence', { title });
  }

  // sequence-edit:0 — Edit button opens fullscreen modal.
  test('sequence-edit:0 — Edit button opens fullscreen modal with existing source', async ({ page }) => {
    await seed(page, `seq-edit-${Date.now()}`);
    await openEditModal(page, 'sequence');
    await expectFullscreenLayout(page, 'edit');
  });

  // sequence-edit:1 — Editor shows existing source.
  test('sequence-edit:1 — editor mounts with the saved source', async ({ page }) => {
    const title = `seq-src-${Date.now()}`;
    await seed(page, title);
    await openEditModal(page, 'sequence');
    const frame = modalContentFrame(page, 'edit');
    // Title input is preloaded with the saved title.
    const titleInput = frame.locator('input[type="text"]').first();
    await expect(titleInput).toHaveValue(title);
    // Editor body has non-empty content.
    const cm = frame.locator('.cm-content, .CodeMirror').first();
    const text = (await cm.textContent()) ?? '';
    expect(text.length).toBeGreaterThan(0);
  });

  // sequence-edit:2 — Edits update preview.
  // We assert the editor content changes after typing — verifying the live
  // preview pixel rendering is too fragile to reproduce reliably in CI.
  test('sequence-edit:2 — typing in editor changes the buffer', async ({ page }) => {
    await seed(page, `seq-edits-${Date.now()}`);
    await openEditModal(page, 'sequence');
    const frame = modalContentFrame(page, 'edit');
    const before = (await frame.locator('.cm-content, .CodeMirror').first().textContent()) ?? '';
    await dirtyEditor(page, 'sequence');
    const after = (await frame.locator('.cm-content, .CodeMirror').first().textContent()) ?? '';
    expect(after).not.toBe(before);
  });

  // sequence-edit:3 — Publish persists edit.
  test('sequence-edit:3 — Publish closes the modal after editing', async ({ page }) => {
    await seed(page, `seq-publish-${Date.now()}`);
    await openEditModal(page, 'sequence');
    await dirtyEditor(page, 'sequence');
    await clickEditorPublish(page);
    await expectModalClosed(page, 'edit');
  });

  // sequence-edit:4 — Close clean.
  test('sequence-edit:4 — re-open clean: synthetic beforeunload is false', async ({ page }) => {
    await seed(page, `seq-clean-${Date.now()}`);
    await openEditModal(page, 'sequence');
    const result = await dispatchSyntheticBeforeunload(bridgeModalFrame(page));
    expect(result).toBe(false);
  });

  // sequence-edit:5 — Close dirty.
  test('sequence-edit:5 — dirty draft survives header close', async ({ page }) => {
    await seed(page, `seq-dirty-${Date.now()}`);
    await openEditModal(page, 'sequence');
    await dirtyEditor(page, 'sequence');
    // view.onClose replaced beforeunload; the draft protects unsaved work.
    await expect.poll(async () => (await readPersistedDraft(bridgeModalFrame(page)))?.code ?? '', { timeout: 15_000 }).toContain('// dirty');
    await clickHeaderClose(page, 'edit');
    await expectModalClosed(page, 'edit');
    await openEditModal(page, 'sequence');
    await expect.poll(async () => (await readPersistedDraft(bridgeModalFrame(page)))?.code ?? '', { timeout: 15_000 }).toContain('// dirty');
  });

  // sequence-edit:6 — Publish clears the create draft. Under Playwright
  // view.submit tears the editor iframe down before its promise settles; the
  // draft used to be cleared only after that await, so the published diagram
  // stayed behind as a `new:diagram` draft and the next new macro offered it
  // back in the "Unsaved changes" banner. A new macro's draft key is
  // `new:diagram:page:<pageId>` (site-wide `new:diagram` before it), and only
  // a content change writes one — a title alone does not.
  test('sequence-edit:6 — Publish leaves no new:diagram draft behind', async ({ page }) => {
    const isNewDiagramDraft = (key: string) => /\.new:diagram(:page:[^.]+)?$/.test(key);
    const { editorPage } = await insertMacro(page, 'sequence');
    await fillEditorTitle(page, `seq-draft-clear-${Date.now()}`);
    await dirtyEditor(page, 'sequence');

    await test.step('positive control: the create draft exists before Publish', async () => {
      await expect
        .poll(async () => (await listDraftKeys(modalContentFrame(page, 'edit'))).some(isNewDiagramDraft), { timeout: 15_000 })
        .toBe(true);
    });

    await clickEditorPublish(page);
    await expectModalClosed(page, 'edit');
    await editorPage.publishPage();
    const macroPage = new MacroPage(page);
    await macroPage.dismissSpotlightModal();

    await test.step('after Publish: the rendered viewer sees no new:diagram draft', async () => {
      const viewer = macroPage.getSequenceMacroFrame();
      await expect(viewer.locator('body')).toBeVisible({ timeout: 30_000 });
      const keys = await listDraftKeys(viewer);
      expect(keys.filter(isNewDiagramDraft)).toEqual([]);
    });
  });
});

// Keep the review assertions on their actual editing surface; they do not
// assert publishing, inline-viewer behavior, or the other shared DSL tabs.
test.describe('Sequence — document review', { tag: ['@test:sequence-edit', '@variant:lite', '@variant:full', '@variant:diagramly', '@fullscreen', '@sequence', '@feature:editing', '@interface:fullscreen-editor', '@scenario:editing:fullscreen-editor'] }, () => {
  test.skip(!testConfig.isForge && !testConfig.isLite, 'Forge-only chrome');
  test.skip(!testConfig.macros.includes('sequence'), 'sequence not in profile');

  test('sequence-edit:7 — review preserves edits and confirmed discard restores saved source', async ({ page }) => {
    await insertAndPublishMacro(page, 'sequence', { title: `seq-review-${Date.now()}` });
    await openEditModal(page, 'sequence');
    const frame = modalContentFrame(page, 'edit');
    const source = frame.locator('.cm-content, .CodeMirror').first();
    const status = frame.locator('.document-status');
    const feedback = frame.getByTestId('feedback-trigger');
    await expect(feedback).toBeVisible();
    await expect(source).toBeVisible();
    await expect(source).not.toHaveText('');
    await expect(status).toHaveText('No changes');
    const original = await source.textContent();

    await dirtyEditor(page, 'sequence');
    await expect(source).not.toHaveText(original ?? '');
    const edited = await source.textContent();
    await frame.locator('button[data-testid="document-review"]').click();
    const review = frame.locator('.code-diff-overlay');
    await expect(review).toBeVisible();
    await expect(feedback).toBeHidden();
    await expect(review.getByTestId('code-diff-right-pane')).toContainText('// dirty');
    await expect(review.getByTestId('code-diff-left-pane')).not.toContainText('// dirty');
    const undo = review.getByTestId('undo-change');
    await expect(undo).toHaveCount(1);
    await review.getByTestId('code-diff-left-pane').locator('.current-change').first().hover();
    await expect(undo).toHaveCSS('opacity', '1');
    await undo.click();
    await expect(review).toBeHidden();
    await expect(status).toHaveText('No changes');
    await expect(source).toHaveText(original ?? '');

    await dirtyEditor(page, 'sequence');
    await expect(source).toHaveText(edited ?? '');
    await frame.getByTestId('document-review').click();
    await review.getByRole('button', { name: 'Back to editing', exact: true }).click();
    await expect(review).toBeHidden();
    await expect(feedback).toBeVisible();
    await expect(source).toHaveText(edited ?? '');

    await frame.locator('button[data-testid="document-review"]').click();
    await review.getByRole('button', { name: 'Discard all changes', exact: true }).click();
    await frame.getByRole('button', { name: 'Keep changes', exact: true }).click();
    await expect(review).toBeVisible();
    await expect(review.getByTestId('code-diff-right-pane')).toContainText('// dirty');

    await review.getByRole('button', { name: 'Discard all changes', exact: true }).click();
    await frame.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(review).toBeHidden();
    await expect(source).toHaveText(original ?? '');
    await expect(status).toHaveText('No changes');
  });
});
