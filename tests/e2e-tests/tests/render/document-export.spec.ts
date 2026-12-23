import { test, expect } from '../../fixtures/mixpanel-test.js';
import { testConfig } from '../../config/test-config.js';
import { PageCreator } from '../../utils/page-creator.js';

/**
 * Confluence PDF / Word / email export of a diagram (src/export.js, adfExport).
 *
 * Reading a page's `body.export_view` over REST makes Confluence call the
 * app's adfExport function with exportType `email` (verified by probe, see
 * docs/features/paywall.md). That is the same handler the PDF and Word menus
 * use, so this exercises the export path without driving Confluence's
 * asynchronous PDF job.
 *
 * Each case builds a fresh page through the REST API and never opens it in a
 * browser, so the viewer never writes a PNG backup. That is how a page ends up
 * with no PNG, which is the state the export handler has to survive.
 */

// The smallest valid PNG (1x1, transparent). The export handler reads only its
// header for the media dimensions.
const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const PLACEHOLDER = "Diagram image isn't available in this export yet.";

test.describe('Document export', { tag: [
  '@test:document-export', '@variant:lite', '@viewer', '@export', '@mermaid',
  '@feature:document-export', '@interface:document-export', '@scenario:document-export:document-export',
] }, () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeEach(() => {
    test.skip(!testConfig.isForge || !testConfig.isLite || testConfig.isProd, 'Requires a Lite test installation');
    test.skip(!testConfig.renderMacros.includes('mermaid'), 'mermaid is not rendered by this variant');
    test.setTimeout(120_000);
  });

  const origin = () => `https://${testConfig.domain}`;

  async function exportView(page: import('@playwright/test').Page, pageId: string): Promise<string> {
    const response = await page.request.get(`${origin()}/wiki/rest/api/content/${pageId}?expand=body.export_view`);
    expect(response.ok(), `export_view answered ${response.status()}`).toBe(true);
    return String((await response.json())?.body?.export_view?.value ?? '');
  }

  async function diagramContentId(page: import('@playwright/test').Page, pageId: string): Promise<string> {
    const type = `ac:${testConfig.addonKey}:${testConfig.customContentKey}`;
    const response = await page.request.get(
      `${origin()}/wiki/api/v2/pages/${pageId}/custom-content?type=${encodeURIComponent(type)}&limit=5`);
    expect(response.ok(), `custom-content list answered ${response.status()}`).toBe(true);
    const id = (await response.json())?.results?.[0]?.id;
    expect(id, 'the test page should hold one diagram').toBeTruthy();
    return String(id);
  }

  test('a diagram with no PNG exports a placeholder, not an error', async ({ page }) => {
    const creator = new PageCreator(page);
    const pageId = await creator.createTestPage({ mermaid: true });
    try {
      const html = await exportView(page, pageId);
      expect(html).toContain(PLACEHOLDER);
      expect(html).not.toContain('Failed to fetch attachments');
      expect(html).not.toContain('Diagram content not available for export');
    } finally {
      await creator.deletePage(pageId);
    }
  });

  test('a diagram whose PNG is attached exports the image', async ({ page }) => {
    const creator = new PageCreator(page);
    const pageId = await creator.createTestPage({ mermaid: true });
    try {
      const contentId = await diagramContentId(page, pageId);
      // Attach the PNG before the first export, so no cached export of the
      // page can hide it.
      // A cookie-authenticated multipart POST answers 403 without the XSRF
      // opt-out AND a same-site Origin (first CI run, 2026-12-23: 403 with the
      // token header alone), the same rule page-creator.ts notes for GraphQL.
      const upload = await page.request.post(`${origin()}/wiki/rest/api/content/${pageId}/child/attachment`, {
        headers: { 'X-Atlassian-Token': 'no-check', Origin: origin(), Referer: `${origin()}/wiki/` },
        multipart: { file: { name: `zenuml-${contentId}.png`, mimeType: 'image/png', buffer: ONE_PIXEL_PNG }, minorEdit: 'true' },
      });
      expect(upload.ok(), `attachment upload answered ${upload.status()}: ${(await upload.text()).slice(0, 300)}`).toBe(true);

      const html = await exportView(page, pageId);
      expect(html).not.toContain(PLACEHOLDER);
      expect(html).not.toContain('Diagram image reference not available for export');
      expect(html).toMatch(/<img|data-media|\/download\/attachments\//);
    } finally {
      await creator.deletePage(pageId);
    }
  });
});
