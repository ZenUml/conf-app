import { Page, APIRequestContext, APIResponse, expect } from '@playwright/test';
import { ConfluenceEditorPage } from '../../pages/EditorPage.js';
import { MacroPage } from '../../pages/MacroPage.js';
import { testConfig, TIMEOUTS } from '../../config/test-config.js';
import { expectVisibleOrFailOnLogin } from '../../helpers/authGuard.js';

/**
 * Creates a child page in Confluence and types a smoke-test title.
 * Returns the EditorPage instance for further macro insertion.
 */
export async function createPageAndSetup(page: Page, variantLabel: string): Promise<ConfluenceEditorPage> {
  const editorPage = new ConfluenceEditorPage(page);

  await editorPage.navigateToParentPage();
  console.log(`  ✓ Parent page loaded`);

  await editorPage.createChildPage();
  const rand = Math.random().toString(36).slice(2, 7);
  const pageTitle = ConfluenceEditorPage.generatePageTitle(variantLabel) + ` ${rand}`;
  await editorPage.typePageTitle(pageTitle);
  console.log(`  ✓ Editor ready: "${pageTitle}"`);

  return editorPage;
}

/**
 * Publishes the current page, dismisses any spotlight modal,
 * verifies the expected number of macro iframes render, and takes a screenshot.
 * Returns the published page ID extracted from the URL.
 *
 * `verifyContent` (optional) is the ZEN-1172 gap-closer: iframe *visibility +
 * count* alone passes even when the macro renders the "couldn't display a
 * diagram" load-failed panel (the panel lives inside the same Forge iframe).
 * Pass a callback that asserts the macro's actual rendered content *inside*
 * the iframe (e.g. `macroPage.assertMacroContent(macroPage.getOpenApiMacroFrame(), '/users')`)
 * so a broken viewer fails the test instead of slipping through green.
 */
export async function publishAndVerifyMacros(
  page: Page,
  editorPage: ConfluenceEditorPage,
  macroCount: number,
  screenshotName: string,
  verifyContent?: (macroPage: MacroPage) => Promise<void>,
): Promise<string> {
  await editorPage.publishPage();
  console.log(`  ✓ Page published`);

  const macroPage = new MacroPage(page);
  await macroPage.dismissSpotlightModal();

  await expect(page.locator('#title-text')).toContainText('Smoke Test');

  // Timing instrumentation. The prod release smoke runs immediately after a
  // Forge deploy, so the first render fetches the Custom UI bundle + the lazy
  // @zenuml/core chunk from a cold CDN. Logging frame-visible and content-verify
  // durations makes a slow-but-correct cold render distinguishable from a real
  // failure in CI — and gives the before/after signal for any warm-up step.
  const frameStart = Date.now();
  if (testConfig.isForge || testConfig.isLite) {
    const forgeIframes = page.locator('[data-testid="ForgeExtensionContainer"] [data-testid="hosted-resources-iframe"]');
    await expectVisibleOrFailOnLogin(page, forgeIframes.first(), TIMEOUTS.FRAME_LOAD);
    await expect(forgeIframes).toHaveCount(macroCount, { timeout: TIMEOUTS.FRAME_LOAD });
  } else {
    // Connect macro iframes have IDs like "{addonKey}__{macroKey}__{hash}".
    // Avoid using iframe.ap-iframe (class added by AC.js asynchronously)
    // or iframe[src*=domain] (src is the Cloudflare URL, not the Confluence domain).
    const connectIframes = page.locator(`iframe[id*="${testConfig.addonKey}"]`);
    await expectVisibleOrFailOnLogin(page, connectIframes.first(), TIMEOUTS.FRAME_LOAD);
    await expect(connectIframes).toHaveCount(macroCount, { timeout: TIMEOUTS.FRAME_LOAD });
  }

  console.log(`  ✓ ${macroCount} macro iframe(s) visible on published page [frame_visible_ms=${Date.now() - frameStart}]`);

  // ZEN-1172: assert the macro actually RENDERED its content, not just that an
  // iframe exists. The load-failed panel renders inside the same iframe, so
  // visibility+count is not enough to catch a broken viewer.
  if (verifyContent) {
    const verifyStart = Date.now();
    await verifyContent(macroPage);
    console.log(`  ✓ macro rendered content verified (inside iframe) [content_verify_ms=${Date.now() - verifyStart}]`);
  }

  await page.screenshot({
    path: `${screenshotName}-${Date.now()}.png`,
    fullPage: true,
  });

  const pageId = page.url().match(/\/pages\/(\d+)\//)?.[1] ?? '';
  if (!pageId) console.warn(`  ⚠ Could not extract page ID from URL: ${page.url()}`);
  return pageId;
}

/**
 * Moves a page into the PVT/{year}/{year-month} folder hierarchy under parentPageId.
 * Creates intermediate folders as needed. Only called on prod profiles.
 */
export async function moveToPvt(request: APIRequestContext, pageId: string): Promise<void> {
  const { domain, parentPageId } = testConfig;
  const api = `https://${domain}/wiki/api/v2`;
  const headers = { Accept: 'application/json' };

  async function read(response: APIResponse, what: string) {
    if (!response.ok()) throw new Error(`${what} answered ${response.status()}`);
    return response.json();
  }

  const { spaceId } = await read(await request.get(`${api}/pages/${parentPageId}`, { headers }), 'Parent page read');

  // Confluence page titles are unique in a space, so this returns 0 or 1 page.
  async function findChildByTitle(pid: string, title: string): Promise<string | null> {
    const data = await read(
      await request.get(`${api}/pages?space-id=${spaceId}&title=${encodeURIComponent(title)}&status=current`, { headers }),
      `Folder "${title}" lookup`,
    );
    return data.results.find((p: { parentId?: string }) => p.parentId === pid)?.id ?? null;
  }

  async function createFolder(pid: string, title: string): Promise<string> {
    const data = await read(await request.post(`${api}/pages`, {
      headers,
      data: { spaceId, status: 'current', title, parentId: pid, body: { representation: 'storage', value: '' } },
    }), `Folder "${title}" create`);
    return data.id;
  }

  async function movePage(pid: string, newParentId: string): Promise<void> {
    const current = await read(await request.get(`${api}/pages/${pid}?body-format=storage`, { headers }), 'Page read');
    await read(await request.put(`${api}/pages/${pid}`, {
      headers,
      data: {
        id: pid,
        status: 'current',
        title: current.title,
        spaceId,
        parentId: newParentId,
        version: { number: current.version.number + 1 },
        body: { representation: 'storage', value: current.body.storage.value },
      },
    }), 'Page move');
  }

  const now = new Date();
  const year = now.getFullYear().toString();
  const month = `${year}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  let pvtId = await findChildByTitle(parentPageId, 'PVT');
  if (!pvtId) pvtId = await createFolder(parentPageId, 'PVT');

  let yearId = await findChildByTitle(pvtId, year);
  if (!yearId) yearId = await createFolder(pvtId, year);

  let monthId = await findChildByTitle(yearId, month);
  if (!monthId) monthId = await createFolder(yearId, month);

  await movePage(pageId, monthId);
  console.log(`  ✓ Page ${pageId} moved to PVT/${year}/${month}`);
}
