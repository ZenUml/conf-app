// openapi-edit:0..5 — Edit flow for an existing OpenAPI / Swagger macro.

import { test, expect } from '../../fixtures/mixpanel-test.js';
import { testConfig } from '../../config/test-config.js';
import {
  expectFullscreenLayout,
  clickEditorPublish,
  expectModalClosed,
  modalContentFrame,
} from '../../helpers/FullscreenModalHelper.js';
import { insertAndPublishMacro, openEditModal } from '../../helpers/MacroFlowHelper.js';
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

test.describe('OpenAPI / Swagger — Edit flow', { tag: ['@test:openapi-edit', '@variant:lite', '@variant:full', '@variant:diagramly', '@variant:asyncapi', '@fullscreen', '@openapi', '@feature:editing', '@interface:openapi-editor', '@scenario:editing:openapi-editor', '@feature:publishing', '@scenario:publishing:openapi-editor', '@interface:inline-viewer', '@scenario:editing:inline-viewer'] }, () => {
  test.skip(!testConfig.isForge && !testConfig.isLite, 'Forge-only chrome');
  test.skip(!testConfig.macros.includes('openapi'), 'openapi not in profile');

  async function seed(page: import('@playwright/test').Page, title: string) {
    return insertAndPublishMacro(page, 'openapi', { title });
  }

  // openapi-edit:0 — Edit button opens fullscreen modal.
  test('openapi-edit:0 — Edit button opens fullscreen modal with saved spec', async ({ page }) => {
    await seed(page, `openapi-edit-${Date.now()}`);
    await openEditModal(page, 'openapi');
    await expectFullscreenLayout(page, 'edit');
  });

  // openapi-edit:1 — Edits update preview.
  test('openapi-edit:1 — typing in YAML changes the buffer', async ({ page }) => {
    await seed(page, `openapi-edits-${Date.now()}`);
    await openEditModal(page, 'openapi');
    // Use window.specContent as the observable signal — the openapi
    // close guard reads it directly.
    const before = await modalContentFrame(page, 'edit').locator('body').evaluate(() =>
      ((window as unknown as { specContent?: string }).specContent) ?? '',
    );
    await dirtyEditor(page, 'openapi');
    await page.waitForTimeout(500);
    const after = await modalContentFrame(page, 'edit').locator('body').evaluate(() =>
      ((window as unknown as { specContent?: string }).specContent) ?? '',
    );
    expect(after).not.toBe(before);
  });

  // openapi-edit:2 — Publish persists edit.
  test('openapi-edit:2 — Publish closes the modal', async ({ page }) => {
    await seed(page, `openapi-publish-${Date.now()}`);
    await openEditModal(page, 'openapi');
    await dirtyEditor(page, 'openapi');
    await clickEditorPublish(page);
    await expectModalClosed(page, 'edit');
  });

  // openapi-edit:3 — Close clean.
  // In EDIT mode, the saved spec IS the baseline — no race. This is the
  // firm clean-state assertion (manual run :3 confirmed pass).
  test('openapi-edit:3 — re-open clean: synthetic beforeunload is false', async ({ page }) => {
    await seed(page, `openapi-clean-${Date.now()}`);
    await openEditModal(page, 'openapi');
    const result = await dispatchSyntheticBeforeunload(bridgeModalFrame(page));
    expect(result).toBe(false);
  });

  // openapi-edit:4 — Close dirty. Asserts the draft rather than beforeunload,
  // for the reason spelled out in src/utils/closeGuard.ts (the listener was
  // deliberately removed; the localStorage draft replaced it).
  test('openapi-edit:4 — a dirty re-opened editor persists a recoverable draft', async ({ page }) => {
    await seed(page, `openapi-dirty-${Date.now()}`);
    await openEditModal(page, 'openapi');
    await dirtyEditor(page, 'openapi');
    // makeDebouncedDraftSaver runs 500ms after the last change.
    await page.waitForTimeout(1500);
    const draft = await readPersistedDraft(bridgeModalFrame(page));
    expect(draft, 'an unsaved OpenAPI edit should leave a recoverable draft').not.toBeNull();
    expect(draft!.code).toContain('Dirty Edit');
  });
});

// Review asserts only this editor's source buffer. Seed publication
// and entering from the viewer do not add publishing/viewer coverage here.
test.describe('OpenAPI / Swagger — document review', { tag: ['@test:openapi-edit', '@variant:lite', '@variant:full', '@variant:diagramly', '@variant:asyncapi', '@fullscreen', '@openapi', '@feature:editing', '@interface:openapi-editor', '@scenario:editing:openapi-editor'] }, () => {
  test.skip(!testConfig.isForge && !testConfig.isLite, 'Forge-only chrome');
  test.skip(!testConfig.macros.includes('openapi'), 'openapi not in profile');

  test('openapi-edit:5 — review batches Undo, discards edits, and navigates long specs', async ({ page }) => {
    await insertAndPublishMacro(page, 'openapi', { title: `openapi-review-${Date.now()}` });
    await openEditModal(page, 'openapi');
    const frame = modalContentFrame(page, 'edit');
    const readSource = () => frame.locator('body').evaluate(() =>
      ((window as unknown as { specContent?: string }).specContent) ?? '',
    );
    await expect(frame.locator('.ace_content').first()).toBeVisible();
    await expect.poll(readSource).not.toBe('');
    await expect(frame.locator('.document-status')).toHaveText('No changes');
    const feedback = frame.getByTestId('feedback-trigger');
    await expect(feedback).toBeVisible();
    const original = await readSource();
    const ace = frame.locator('.ace_content').first();
    const typeSpec = async (value: string) => {
      await ace.click();
      const input = frame.locator('textarea.ace_text-input').first();
      await input.press('ControlOrMeta+a');
      await input.fill(value);
      await expect.poll(readSource).toBe(value);
    };
    const edited = '# review-first\n' + original.replace(/\n*$/, '\n') + '# review-last\n';
    await typeSpec(edited);
    await expect(ace).toContainText('# review-first');
    const draftSuffix = await frame.locator('body').evaluate(() =>
      '.edit:' + (window as unknown as { diagram: { id: string } }).diagram.id,
    );
    const hasDraft = async () => (await listDraftKeys(frame)).some(key => key.endsWith(draftSuffix));
    await expect.poll(hasDraft).toBe(true);
    const entry = frame.getByTestId('document-review');
    await entry.click();
    const review = frame.getByRole('dialog', { name: 'Review changes' });
    await expect(review).toBeVisible();
    const right = review.getByTestId('code-diff-right-pane');
    const confirm = review.getByTestId('confirm-changes');
    const undo = (marker: string) => right.locator('.code-row').filter({ hasText: marker })
      .getByTestId(/^review-undo-\d+$/);
    await expect(feedback).toBeHidden();
    await expect(review.getByRole('tablist')).toHaveCount(0);
    await expect(review.getByRole('button', { name: /publish/i })).toHaveCount(0);
    await expect(confirm).toHaveCount(0);
    await expect(review.getByTestId('code-diff-left-pane')).not.toContainText('# review-first');
    await expect(right).toContainText('# review-last');

    await test.step('preview two Undo actions and close without changing the draft', async () => {
      for (const marker of ['# review-first', '# review-last']) {
        await undo(marker).click();
        await expect(undo(marker)).toHaveAttribute('aria-pressed', 'true');
      }
      await expect(confirm).toHaveCount(1);
      await expect.poll(readSource).toBe(edited);
      await review.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(review).toBeHidden();
      await expect(entry).toBeFocused();
      await expect(feedback).toBeVisible();
      await expect.poll(readSource).toBe(edited);
      await expect.poll(hasDraft).toBe(true);
    });

    await test.step('apply the two Undo actions once, restoring the saved spec and clearing the draft', async () => {
      await entry.click();
      await expect(confirm).toHaveCount(0);
      await undo('# review-first').click();
      await undo('# review-last').click();
      await confirm.click();
      await expect(review).toBeHidden();
      await expect.poll(readSource).toBe(original);
      await expect(frame.locator('.document-status')).toHaveText('No changes');
      await expect.poll(hasDraft).toBe(false);
    });

    await test.step('discard is a separate confirmation for this single OpenAPI source', async () => {
      await dirtyEditor(page, 'openapi');
      const dirty = await readSource();
      await expect.poll(hasDraft).toBe(true);
      await entry.click();
      const discard = review.getByTestId('discard-changes');
      const discardConfirm = frame.getByTestId('discard-confirm');
      await discard.click();
      await expect(discardConfirm).toBeVisible();
      await expect(frame.getByRole('radio')).toHaveCount(0);
      await frame.getByRole('button', { name: 'Keep editing', exact: true }).click();
      await expect(discardConfirm).toBeHidden();
      await expect(review).toBeVisible();
      await expect.poll(readSource).toBe(dirty);
      await discard.click();
      await discardConfirm.click();
      await expect(review).toBeHidden();
      await expect.poll(readSource).toBe(original);
      await expect(frame.locator('.document-status')).toHaveText('No changes');
      await expect.poll(hasDraft).toBe(false);
    });

    await test.step('jump between marked changes in a long diff and keep both panes aligned', async () => {
      const padding = Array.from({ length: 120 }, (_, line) => '# review-map-' + line).join('\n');
      await typeSpec(padding + '\n' + original.replace(/\n*$/, '\n') + '# review-map-end\n');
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
      await expect(right.locator('.code-row').filter({ hasText: '# review-map-end' })).toBeInViewport();
      await expect.poll(scrollTop).toBeGreaterThan(0);
      await expect.poll(panesAligned).toBe(true);

      await thumb.press('Home');
      await expect.poll(scrollTop).toBe(0);
      await expect.poll(panesAligned).toBe(true);

      await review.getByTestId('discard-changes').click();
      await frame.getByTestId('discard-confirm').click();
      await expect(review).toBeHidden();
      await expect.poll(readSource).toBe(original);
      await expect.poll(hasDraft).toBe(false);
    });
  });
});
