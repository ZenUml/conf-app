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

// Exercise the shared DSL review on its fullscreen editing surface.
test.describe('Sequence — document review', { tag: ['@test:sequence-edit', '@variant:lite', '@variant:full', '@variant:diagramly', '@fullscreen', '@sequence', '@feature:editing', '@interface:fullscreen-editor', '@scenario:editing:fullscreen-editor'] }, () => {
  test.skip(!testConfig.isForge && !testConfig.isLite, 'Forge-only chrome');
  test.skip(!testConfig.macros.includes('sequence'), 'sequence not in profile');

  test('sequence-edit:7 — review batches reverts, restores the chosen scope, and navigates long diffs', async ({ page }) => {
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

    await source.press('ControlOrMeta+Home');
    await page.keyboard.insertText('// review-first\n// review-middle\n// review-third\n');
    await source.press('ControlOrMeta+End');
    await page.keyboard.insertText('\n// review-last');
    await expect(source).toContainText('// review-first');
    await expect(source).toContainText('// review-last');
    const edited = await source.textContent();
    const entry = frame.getByTestId('document-review');
    await entry.click();
    const review = frame.getByRole('dialog', { name: 'Review changes' });
    await expect(review).toBeVisible();
    const right = review.getByTestId('code-diff-right-pane');
    const confirm = review.getByTestId('confirm-changes');
    const rowWithText = (marker: string) => right.locator('.code-row').filter({ hasText: marker });
    const revert = (marker: string) => rowWithText(marker).getByRole('button', { name: /^Revert \d+ lines?\b/ });
    await expect(feedback).toBeHidden();
    await expect(review.getByRole('tablist')).toHaveCount(0);
    await expect(review.getByRole('button', { name: /publish/i })).toHaveCount(0);
    await expect(confirm).toHaveCount(0);
    await expect(review.getByTestId('code-diff-left-pane')).not.toContainText('// review-first');
    await expect(right).toContainText('// review-last');

    await test.step('clear a line selection, preview a range, and discard it with Escape', async () => {
      const first = rowWithText('// review-first');
      const middle = rowWithText('// review-middle');
      const third = rowWithText('// review-third');
      const lastLineNumber = rowWithText('// review-last').locator('.line-number > :last-child');
      const lastLineBeforeRevert = Number(await lastLineNumber.textContent());
      await expect(revert('// review-first')).toHaveAccessibleName(/Revert 3 lines/);
      await expect(right.locator('.row-action')).toHaveCount(2);

      await middle.locator('code').click();
      await expect(revert('// review-middle')).toHaveAccessibleName(/Revert 1 line/);
      await expect(confirm).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(review).toBeVisible();
      await expect(revert('// review-first')).toHaveAccessibleName(/Revert 3 lines/);

      await middle.locator('code').dragTo(third.locator('code'));
      await expect(revert('// review-middle')).toHaveAccessibleName(/Revert 2 lines/);
      await revert('// review-middle').click();
      await expect(middle).toHaveCount(0);
      await expect(third).toHaveCount(0);
      await expect(first).toBeVisible();
      await expect(revert('// review-first')).toHaveAccessibleName(/Revert 1 line/);
      await expect(right.locator('.row-action')).toHaveCount(2);
      await expect(lastLineNumber).toHaveText(String(lastLineBeforeRevert - 2));
      await expect(confirm).toBeVisible();
      await expect(source).toHaveText(edited ?? '');

      // Escape clears a fresh selection without discarding the previous revert.
      await first.locator('code').click();
      await expect(first).toHaveClass(/selected-row/);
      await page.keyboard.press('Escape');
      await expect(first).not.toHaveClass(/selected-row/);
      await expect(confirm).toBeVisible();
      await expect(middle).toHaveCount(0);

      await page.keyboard.press('Escape');
      await expect(review).toBeHidden();
      await expect(entry).toBeFocused();
      await expect(feedback).toBeVisible();
      await expect(source).toHaveText(edited ?? '');
    });

    await test.step('revert both blocks in the preview and confirm once', async () => {
      await entry.click();
      await expect(confirm).toHaveCount(0);
      await expect(revert('// review-first')).toHaveAccessibleName(/Revert 3 lines/);
      await revert('// review-first').click();
      await expect(rowWithText('// review-first')).toHaveCount(0);
      await expect(right.locator('.row-action')).toHaveCount(1);
      await revert('// review-last').click();
      await expect(rowWithText('// review-last')).toHaveCount(0);
      await expect(right.locator('.row-action')).toHaveCount(0);
      await expect(source).toHaveText(edited ?? '');
      await confirm.click();
      await expect(review).toBeHidden();
      await expect(source).toHaveText(original ?? '');
      await expect(status).toHaveText('No changes');
    });

    await test.step('update both language tab counts during preview and confirm their reverts together', async () => {
      const switchTo = (type: string) => frame.locator('.notch').getByRole('tab', { name: type, exact: true }).click();
      await source.press('ControlOrMeta+Home');
      await page.keyboard.insertText('// review-sequence\n');
      await switchTo('Mermaid');
      await source.press('ControlOrMeta+Home');
      await page.keyboard.insertText('%% review-mermaid\n');
      await source.press('ControlOrMeta+End');
      await page.keyboard.insertText('\n%% keep-mermaid');
      await expect(source).toContainText('%% review-mermaid');

      await entry.click();
      const sequenceTab = review.getByRole('tab', { name: /^Sequence \d+$/ });
      const mermaidTab = review.getByRole('tab', { name: /^Mermaid \d+$/ });
      await expect(sequenceTab).toHaveAccessibleName('Sequence 1');
      await expect(mermaidTab).toHaveAccessibleName('Mermaid 2');
      await expect(mermaidTab).toHaveAttribute('aria-selected', 'true');
      await revert('%% review-mermaid').click();
      await expect(rowWithText('%% review-mermaid')).toHaveCount(0);
      await expect(mermaidTab).toHaveAccessibleName('Mermaid 1');

      await sequenceTab.click();
      await revert('// review-sequence').click();
      await expect(rowWithText('// review-sequence')).toHaveCount(0);
      await expect(sequenceTab).toHaveAccessibleName('Sequence 0');
      await mermaidTab.click();
      await expect(rowWithText('%% review-mermaid')).toHaveCount(0);
      await expect(rowWithText('%% keep-mermaid')).toBeVisible();
      await expect(source).toContainText('%% review-mermaid');

      await expect(mermaidTab).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(confirm).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(review).toBeVisible();
      await expect(confirm).toHaveCount(0);
      await expect(review.getByRole('tablist')).toHaveCount(0);
      await expect(source).not.toContainText('%% review-mermaid');
      await expect(source).toContainText('%% keep-mermaid');

      // An existing final newline can put the block action one row above the marker.
      await expect(rowWithText('%% keep-mermaid')).toBeVisible();
      await right.getByRole('button', { name: /^Revert \d+ lines?\b/ }).click();
      await confirm.click();
      await expect(review).toBeHidden();
      await expect(source).not.toContainText('%% keep-mermaid');
      await switchTo('Sequence');
      await expect(source).toHaveText(original ?? '');
      await expect(status).toHaveText('No changes');
    });

    await test.step('restore only Mermaid by default, then explicitly restore both tabs', async () => {
      const editorTabs = frame.locator('.notch');
      const switchTo = (type: string) => editorTabs.getByRole('tab', { name: type, exact: true }).click();
      const editMermaid = async () => {
        await switchTo('Mermaid');
        await source.press('ControlOrMeta+Home');
        await page.keyboard.insertText('%% review-mermaid\n');
        await expect(source).toContainText('%% review-mermaid');
      };
      await source.press('ControlOrMeta+Home');
      await page.keyboard.insertText('// review-sequence\n');
      await editMermaid();
      await entry.click();
      await expect(review.getByRole('tab', { name: /Mermaid/ })).toHaveAttribute('aria-selected', 'true');

      // Only the short Mermaid example fits without scrolling.
      await expect(review.getByTestId('code-diff-minimap-track')).toBeHidden();

      const discard = review.getByTestId('discard-changes');
      const currentType = frame.locator('input[type="radio"][value="current_type"]');
      const all = frame.locator('input[type="radio"][value="all"]');
      const discardConfirm = frame.getByTestId('discard-confirm');

      await discard.click();
      await expect(currentType).toBeChecked();
      await all.check();
      await page.keyboard.press('Escape');
      await expect(review).toBeVisible();
      await expect(discardConfirm).toBeHidden();

      await discard.click();
      await expect(currentType).toBeChecked();
      await discardConfirm.click();
      await expect(review).toBeHidden();
      await expect(source).not.toContainText('%% review-mermaid');
      await switchTo('Sequence');
      await expect(source).toContainText('// review-sequence');

      await editMermaid();
      await entry.click();
      await discard.click();
      await expect(currentType).toBeChecked();
      await all.check();
      await discardConfirm.click();
      await expect(review).toBeHidden();
      await expect(source).not.toContainText('%% review-mermaid');
      await switchTo('Sequence');
      await expect(source).toHaveText(original ?? '');
      await expect(status).toHaveText('No changes');
    });

    await test.step('jump between marked changes in a long diff and keep both panes aligned', async () => {
      const padding = Array.from({ length: 120 }, (_, line) => '// review-map-' + line).join('\n');
      await source.press('ControlOrMeta+Home');
      await page.keyboard.insertText(padding + '\n');
      await source.press('ControlOrMeta+End');
      await page.keyboard.insertText('\n// review-map-end');
      await entry.click();
      const left = review.getByTestId('code-diff-left-pane');
      const map = review.getByTestId('code-diff-minimap-track');
      const marks = map.locator('button.change-marker-button');
      const thumb = map.locator('.minimap-viewport');
      await expect(map).toBeVisible();
      await expect(thumb).toBeVisible();
      await expect(marks).toHaveCount(2);
      await expect(marks.first()).toHaveAccessibleName('Lines 1–120 · Added');
      await expect(marks.last()).toHaveAccessibleName(/^Line \d+ · Added$/);

      const scrollTop = () => right.evaluate(el => el.scrollTop);
      const panesAligned = async () => Math.abs(await left.evaluate(el => el.scrollTop) - await scrollTop()) <= 1;
      await marks.last().click();
      await expect(right.locator('.code-row').filter({ hasText: '// review-map-end' })).toBeInViewport();
      await expect.poll(scrollTop).toBeGreaterThan(0);
      await expect.poll(panesAligned).toBe(true);

      await thumb.press('Home');
      await expect.poll(scrollTop).toBe(0);
      await expect.poll(panesAligned).toBe(true);

      await review.getByTestId('discard-changes').click();
      await frame.getByTestId('discard-confirm').click();
      await expect(review).toBeHidden();
      await expect(source).toHaveText(original ?? '');
      await expect(status).toHaveText('No changes');
    });
  });
});
