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

// Review/discard asserts only this editor's source buffer. Seed publication
// and entering from the viewer do not add publishing/viewer coverage here.
test.describe('OpenAPI / Swagger — document review', { tag: ['@test:openapi-edit', '@variant:lite', '@variant:full', '@variant:diagramly', '@variant:asyncapi', '@fullscreen', '@openapi', '@feature:editing', '@interface:openapi-editor', '@scenario:editing:openapi-editor'] }, () => {
  test.skip(!testConfig.isForge && !testConfig.isLite, 'Forge-only chrome');
  test.skip(!testConfig.macros.includes('openapi'), 'openapi not in profile');

  test('openapi-edit:5 — single-document review preserves edits and confirmed discard restores the spec', async ({ page }) => {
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

    // Two independent additions separated by the saved document. Redo
    // must restore the exact text, including comments, without publishing.
    const annotated = '# review start\n' + original.trimEnd() + '\n# review end';
    await frame.locator('.ace_content').first().click();
    const input = frame.locator('textarea').first();
    await input.press('ControlOrMeta+a');
    await input.fill(annotated);
    await expect.poll(readSource).toBe(annotated);
    await frame.getByTestId('document-review').click();
    const changes = frame.getByTestId('undo-change');
    await expect(changes).toHaveCount(2);
    await changes.first().focus();
    await changes.first().press('Enter');
    await expect.poll(readSource).toBe(annotated.slice('# review start\n'.length));
    await expect(changes).toHaveCount(1);
    await frame.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(readSource).toBe(annotated);
    await frame.getByRole('button', { name: 'Back to editing', exact: true }).click();

    // Existing helper edits the real Ace input and changes info.title as well
    // as the source. That derived title must not become a second review tab.
    await dirtyEditor(page, 'openapi');
    await expect.poll(readSource).not.toBe(original);
    await expect(frame.locator('.ace_content').first()).toContainText('Dirty Edit');
    const edited = await readSource();
    const draftSuffix = await frame.locator('body').evaluate(() =>
      '.edit:' + (window as unknown as { diagram: { id: string } }).diagram.id,
    );
    const hasDraft = async () => (await listDraftKeys(frame)).some(key => key.endsWith(draftSuffix));
    await expect.poll(hasDraft).toBe(true);
    await frame.locator('button[data-testid="document-review"]').click();
    const review = frame.locator('.code-diff-overlay');
    await expect(review).toBeVisible();
    await expect(feedback).toBeHidden();
    await expect(review.getByRole('navigation', { name: 'Review by type' })).toHaveCount(0);
    await expect(review.getByTestId('code-diff-left-pane')).not.toContainText('Dirty Edit');
    await expect(review.getByTestId('code-diff-right-pane')).toContainText('Dirty Edit');
    await review.getByRole('button', { name: 'Back to editing', exact: true }).click();
    await expect(review).toBeHidden();
    await expect.poll(readSource).toBe(edited);

    await frame.locator('button[data-testid="document-review"]').click();
    await review.getByRole('button', { name: 'Discard all changes', exact: true }).click();
    await frame.getByRole('button', { name: 'Keep changes', exact: true }).click();
    await expect(review).toBeVisible();
    await expect.poll(readSource).toBe(edited);

    await review.getByRole('button', { name: 'Discard all changes', exact: true }).click();
    await frame.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(review).toBeHidden();
    await expect(feedback).toBeVisible();
    await expect.poll(readSource).toBe(original);
    await expect(frame.locator('.ace_content').first()).not.toContainText('Dirty Edit');
    await expect(frame.locator('.document-status')).toHaveText('No changes');
    await frame.locator('.ace_content').first().click();
    await page.keyboard.press('ControlOrMeta+z');
    // Let both Swagger (800 ms) and the draft saver (500 ms) drain.
    await page.waitForTimeout(1500);
    await expect.poll(readSource).toBe(original);
    expect(await hasDraft()).toBe(false);
  });
});
