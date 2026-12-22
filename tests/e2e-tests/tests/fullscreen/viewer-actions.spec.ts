// Viewer toolbar actions on published macro tiles and in the fullscreen viewer.

import { test, expect } from '../../fixtures/mixpanel-test.js';
import { testConfig } from '../../config/test-config.js';
import { insertAndPublishMacro } from '../../helpers/MacroFlowHelper.js';
import {
  openFullscreenViewer,
  openExport,
  clickCopyCodeAndRead,
  openVersionHistory,
  viewerFrame,
} from '../../helpers/ViewerActionsHelper.js';
import { expectFullscreenLayout, expectModalClosed, expectSingleHeaderClose, modalContentFrame } from '../../helpers/FullscreenModalHelper.js';

// Each test builds its own page, so the planner may place tests of this
// file on different shards (scripts/test-selection/plan.mjs splits a
// file per test only when it declares parallel mode).
test.describe.configure({ mode: 'parallel' });

test.describe('Viewer toolbar actions', { tag: ['@test:viewer-actions', '@variant:lite', '@variant:full', '@variant:diagramly', '@viewer', '@fullscreen', '@sequence', '@export', '@feature:fullscreen-navigation', '@interface:inline-viewer', '@scenario:fullscreen-navigation:inline-viewer', '@feature:export-image', '@scenario:export-image:inline-viewer'] }, () => {
  test.skip(!testConfig.isForge && !testConfig.isLite, 'Forge-only chrome');

  // Sequence (0..2)
  test.describe('Sequence', () => {
    test.skip(!testConfig.macros.includes('sequence'), 'sequence not in profile');

    test('viewer-actions:0 — Sequence Fullscreen opens fullscreen viewer modal', async ({ page }) => {
      await insertAndPublishMacro(page, 'sequence', { title: `seq-fs-${Date.now()}` });
      await openFullscreenViewer(page, 'sequence');
      await expectFullscreenLayout(page, 'fullscreen-viewer');
    });

    test('viewer-actions:1 — Sequence Export opens an export UI', async ({ page }) => {
      await insertAndPublishMacro(page, 'sequence', { title: `seq-ex-${Date.now()}` });
      const result = await openExport(page, 'sequence');
      expect(result.kind).toBe('export-modal');
    });

    // Copy Code was replaced by the "Source" panel (view-source-btn ->
    // ViewSourcePanel's own Copy button) in the V8 viewer redesign
    // (6a68de0d, 2026-05-04). clickCopyCodeAndRead() drives that current
    // flow for the sequence kind — see its doc comment.
    test('viewer-actions:2 — Sequence Copy Code puts source on clipboard', async ({ page }) => {
      await insertAndPublishMacro(page, 'sequence', { title: `seq-cp-${Date.now()}` });
      const text = await clickCopyCodeAndRead(page, 'sequence');
      // Sample/seeded sequence content includes recognizable ZenUML keywords.
      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toMatch(/^__clipboard_error__/);
    });
  });

  // Graph (4..5)
  test.describe('Graph', () => {
    test.skip(!testConfig.macros.includes('graph'), 'graph not in profile');

    test('viewer-actions:4 — Graph Fullscreen opens fullscreen viewer modal', async ({ page }) => {
      await insertAndPublishMacro(page, 'graph', { title: `gr-fs-${Date.now()}` });
      await openFullscreenViewer(page, 'graph');
      await expectFullscreenLayout(page, 'fullscreen-viewer');
    });

    // The V8 viewer redesign (6a68de0d, 2026-05-04) unified Export across all
    // three macro types onto the shared ExportModal (More → Export PNG) — Graph
    // no longer opens a separate DrawIO export sidebar. See openExport()'s
    // doc comment.
    test('viewer-actions:5 — Graph Export opens the shared Export PNG modal', async ({ page }) => {
      await insertAndPublishMacro(page, 'graph', { title: `gr-ex-${Date.now()}` });
      const result = await openExport(page, 'graph');
      expect(result.kind).toBe('export-modal');
    });
  });

  // OpenAPI (8..9)
  test.describe('OpenAPI', () => {
    test.skip(!testConfig.macros.includes('openapi'), 'openapi not in profile');

    test('viewer-actions:8 — OpenAPI Fullscreen opens fullscreen viewer modal', async ({ page }) => {
      await insertAndPublishMacro(page, 'openapi', { title: `oa-fs-${Date.now()}` });
      await openFullscreenViewer(page, 'openapi');
      await expectFullscreenLayout(page, 'fullscreen-viewer');
    });

    test('viewer-actions:9 — OpenAPI Export opens an export UI', async ({ page }) => {
      await insertAndPublishMacro(page, 'openapi', { title: `oa-ex-${Date.now()}` });
      const result = await openExport(page, 'openapi');
      expect(result.kind).toBe('export-modal');
    });
  });
});

test.describe('Versions from the inline viewer', { tag: ['@test:viewer-actions', '@variant:lite', '@variant:full', '@variant:diagramly', '@viewer', '@sequence', '@graph', '@openapi', '@feature:macro-version-history', '@interface:inline-viewer', '@scenario:macro-version-history:inline-viewer'] }, () => {
  test.skip(!testConfig.isForge && !testConfig.isLite, 'Forge-only chrome');

  test('viewer-actions:3 — Sequence history offers Code and starts with View changes off', async ({ page }) => {
    test.skip(!testConfig.macros.includes('sequence'), 'sequence not in profile');
    await insertAndPublishMacro(page, 'sequence', { title: `seq-vr-${Date.now()}` });
    const history = await openVersionHistory(page, viewerFrame(page, 'sequence'));
    await expect(history.getByTestId('version-mode-code')).toBeVisible();
    await expect(history.getByTestId('version-view-changes')).toBeVisible();
    await expect(history.getByTestId('version-view-changes')).toHaveAttribute('aria-checked', 'false');
    await history.getByRole('button', { name: 'Collapse version history' }).click();
    await expect(history.getByTestId('version-list')).toHaveCount(0);
    await history.getByRole('button', { name: 'Expand version history' }).click();
    await expect(history.getByTestId('version-list')).toBeVisible();
    await expect(history.getByTestId('version-close')).toHaveCount(0);
    const close = await expectSingleHeaderClose(page, 'fullscreen-viewer');
    await close.click();
    await expectModalClosed(page, 'fullscreen-viewer');
  });

  test('viewer-actions:7 — Graph Versions offers only Diagram', async ({ page }) => {
    test.skip(!testConfig.macros.includes('graph'), 'graph not in profile');
    await insertAndPublishMacro(page, 'graph', { title: `gr-vr-${Date.now()}` });
    const history = await openVersionHistory(page, viewerFrame(page, 'graph'));
    await expect(history.getByTestId('version-mode-diagram')).toBeVisible();
    await expect(history.getByTestId('version-mode-code')).toHaveCount(0);
    await expect(history.getByTestId('version-view-changes')).toHaveCount(0);
    await expect(history.getByTestId('version-close')).toHaveCount(0);
    const close = await expectSingleHeaderClose(page, 'fullscreen-viewer');
    await close.click();
    await expectModalClosed(page, 'fullscreen-viewer');
  });

  test('viewer-actions:11 — OpenAPI history offers Code and starts with View changes off', async ({ page }) => {
    test.skip(!testConfig.macros.includes('openapi'), 'openapi not in profile');
    await insertAndPublishMacro(page, 'openapi', { title: `oa-vr-${Date.now()}` });
    const history = await openVersionHistory(page, viewerFrame(page, 'openapi'));
    await expect(history.getByTestId('version-mode-code')).toBeVisible();
    await expect(history.getByTestId('version-view-changes')).toBeVisible();
    await expect(history.getByTestId('version-view-changes')).toHaveAttribute('aria-checked', 'false');
    await history.getByTestId('version-mode-code').click();
    await expect(history.getByRole('region', { name: 'OpenAPI source code' })).toBeVisible();
    await history.getByRole('button', { name: 'Collapse version history' }).click();
    await expect(history.getByTestId('version-list')).toHaveCount(0);
    await history.getByRole('button', { name: 'Expand version history' }).click();
    await expect(history.getByTestId('version-list')).toBeVisible();
    await expect(history.getByTestId('version-close')).toHaveCount(0);
    const close = await expectSingleHeaderClose(page, 'fullscreen-viewer');
    await close.click();
    await expectModalClosed(page, 'fullscreen-viewer');
  });
});

test.describe('Versions from the fullscreen viewer', { tag: ['@test:viewer-actions', '@variant:lite', '@variant:full', '@variant:diagramly', '@viewer', '@fullscreen', '@sequence', '@feature:macro-version-history', '@interface:fullscreen-viewer', '@scenario:macro-version-history:fullscreen-viewer'] }, () => {
  test.skip(!testConfig.isForge && !testConfig.isLite, 'Forge-only chrome');
  test.skip(!testConfig.macros.includes('sequence'), 'sequence not in profile');

  test('viewer-actions:12 — closing Versions returns to the same fullscreen viewer', async ({ page }) => {
    await insertAndPublishMacro(page, 'sequence', { title: `seq-fs-vr-${Date.now()}` });
    await openFullscreenViewer(page, 'sequence');
    const viewer = modalContentFrame(page, 'fullscreen-viewer');
    const history = await openVersionHistory(page, viewer);
    await history.getByRole('button', { name: 'Back to content' }).click();
    await expect(history).toBeHidden();
    await expect(viewer.getByRole('button', { name: 'More', exact: true })).toBeVisible();
  });
});
