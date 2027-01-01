import type { Frame, Page } from '@playwright/test';
import { PageCreator } from '../utils/page-creator.js';
import type { ForgeIdentity } from '../utils/forge-extension.js';
import { dismissStarterGalleryIfPresent } from './starterGallery.js';

/**
 * Driving the Lite byline (`zenuml-byline-diagrams`).
 *
 * Confluence renders a contentBylineItem under the page title and boots its
 * iframe only on click, so everything here starts from the page's own chrome —
 * the one part of this flow whose DOM belongs to Confluence rather than to us.
 * The modal's own contents are ours (`data-testid="byline-*"`), so once the
 * iframe is open the selectors are exact.
 */

const BYLINE_TITLE = /^(Diagrams|API Docs)\b/;
const BYLINE_BUTTON = '[data-testid="byline-forge-app-button"]';
const FORGE_CDN_HOST = 'cdn.prod.atlassian-dev.net';
type InstallIdentity = Pick<ForgeIdentity, 'appId' | 'environmentId'>;

function installPath(identity: InstallIdentity): string {
  return `/${identity.appId}/${identity.environmentId}/`;
}

function isInstallFrame(frame: Frame, path: string): boolean {
  const url = URL.parse(frame.url());
  // A local Forge tunnel serves the one tunnelled installation from here, with
  // no app or environment ID in the URL.
  if (url?.origin === 'http://localhost:8000') return true;
  return url?.protocol === 'https:'
    && (url.hostname === FORGE_CDN_HOST || url.hostname.endsWith(`.${FORGE_CDN_HOST}`))
    && url.pathname.startsWith(path);
}

/**
 * The Forge frame containing `data-testid=<testId>`, polled until it appears.
 *
 * Frame-by-content rather than `frameLocator()` chaining: a Forge modal is a
 * sibling top-level iframe, not a descendant of the macro's, and `page.frames()`
 * returns the tree flattened.
 */
export async function frameWithTestId(
  page: Page,
  testId: string,
  timeoutMs = 30000,
  installation?: InstallIdentity,
): Promise<Frame> {
  const path = installPath(installation ?? await new PageCreator(page).forgeIdentity());
  const deadline = Date.now() + timeoutMs;
  let lastSeen: string[] = [];
  while (Date.now() < deadline) {
    const appFrames = page.frames().filter(frame => isInstallFrame(frame, path));
    lastSeen = appFrames.map(f => f.url());
    for (const f of appFrames) {
      const hit = await f
        .locator(`[data-testid="${testId}"]`)
        .count()
        .catch(() => 0);
      if (hit > 0) return f;
    }
    await page.waitForTimeout(500);
  }
  throw new Error(
    `No Forge frame exposed [data-testid="${testId}"] within ${timeoutMs}ms. ` +
      `App frames seen: ${JSON.stringify(lastSeen)}`,
  );
}

/**
 * Confluence uses the same byline label and modal marker across installations.
 * The native button's icon URL and the Forge frame URL both carry the app and
 * environment IDs. Use the configured install on both sides of the click.
 *
 * POLLED, not clicked once. The byline row is mounted by Confluence's SPA well
 * after `page.goto` resolves, and the button can be on the page before it
 * responds, so a click that opens no modal is retried until the timeout.
 */
export async function openBylineModal(page: Page, timeoutMs = 30000): Promise<Frame> {
  const installation = await new PageCreator(page).forgeIdentity();
  const path = installPath(installation);
  const installIcon = page.locator(`img[src^="https://icon.${FORGE_CDN_HOST}${path}"]`);
  const button = page.locator(BYLINE_BUTTON).filter({ hasText: BYLINE_TITLE, has: installIcon });

  const deadline = Date.now() + timeoutMs;
  // Never 0: Playwright reads a zero timeout as "no timeout".
  const within = (ms: number) => Math.max(1, Math.min(ms, deadline - Date.now()));
  let lastError: unknown;
  do {
    if (await button.count().catch(() => 0) > 0) {
      // Once a slow modal is up it covers the button, so this click fails and
      // the frame wait below still picks the modal up.
      await button.click({ timeout: within(10000) }).catch(error => { lastError = error; });
      try {
        return await frameWithTestId(page, 'byline-diagrams', within(15000), installation);
      } catch (error) {
        lastError = error;
      }
    }
    await page.waitForTimeout(1000);
  } while (Date.now() < deadline);

  // Nothing worked: dump what IS in the byline region so the next run is a fix,
  // not another guess. The URL and the editor-title probe are in the message
  // because "our item is missing" and "we are not on the page we think we are"
  // produce the same empty dump. The icon path names each entry's installation.
  const dump = await page.evaluate(() => {
    const out: string[] = [];
    document.querySelectorAll('button, a, [role="button"]').forEach(el => {
      const t = (el.textContent || '').trim();
      if (!t || t.length > 40) return;
      const testid = el.getAttribute('data-testid') || '';
      const cls = (el.getAttribute('class') || '').slice(0, 60);
      if (/diagram/i.test(t) || /byline/i.test(testid) || /byline/i.test(cls)) {
        const icon = el.querySelector('img')?.getAttribute('src') || '';
        out.push(`<${el.tagName.toLowerCase()} data-testid="${testid}" class="${cls}">${t} icon=${icon}`);
      }
    });
    return out.slice(0, 40);
  });
  const inEditor = await page
    .locator('[data-test-id="editor-title"]')
    .count()
    .catch(() => 0);
  throw new Error(
    `Could not open the diagrams byline for Forge installation ${path} within ${timeoutMs}ms.\n` +
      `URL: ${page.url()}\n` +
      `Confluence editor title present: ${inEditor > 0}\n` +
      `Byline-ish candidates on the page:\n${dump.join('\n') || '(none found)'}`,
    { cause: lastError },
  );
}

/**
 * The Forge frame matching `selector`, excluding the byline frame itself.
 *
 * The byline's editor opens as a SECOND top-level Forge modal while the byline
 * frame is still mounted, and both are `custom-ui-fullscreen-modal-dialog`s
 * hosting a `hosted-resources-iframe` — so the page-object's
 * `getByTestId('custom-ui-fullscreen-modal-dialog')` matches two things here and
 * cannot be reused.
 *
 * Excluding by frame IDENTITY, not by URL. The first version of this diffed the
 * set of frame URLs across the click, and that can never work: both modals are
 * `resource: main` of the same app, so Forge serves them from the SAME CDN URL
 * and passes the context over the bridge rather than in the query string. The
 * editor frame was therefore filtered out as "already known" and every run
 * failed with `New app frames seen: []` while the editor was in fact open —
 * confirmed on the 2026-08-14 run, where `paywall_gate_evaluated`
 * (action_type `byline_create`, surface `byline`) fired ~1s after each
 * `byline_create_clicked`, which only happens once the editor modal has mounted.
 *
 * A new iframe element is a new Playwright `Frame` object even at an identical
 * URL, so identity is the discriminator that actually holds. The selector then
 * does the rest: the byline panel has no Publish button, and the host page's
 * Publish is not in an app frame.
 */
async function appFrameWithSelector(
  page: Page,
  selector: string,
  exclude: Frame,
  timeoutMs = 30000,
): Promise<Frame> {
  // The editor is opened by an already validated byline installation.
  const [, appId, environmentId] = new URL(exclude.url()).pathname.split('/');
  const path = installPath({ appId, environmentId });
  const deadline = Date.now() + timeoutMs;
  let lastSeen: string[] = [];
  while (Date.now() < deadline) {
    const candidates = page.frames().filter(f => f !== exclude && isInstallFrame(f, path));
    lastSeen = candidates.map(f => f.url());
    for (const f of candidates) {
      const hit = await f.locator(selector).count().catch(() => 0);
      if (hit > 0) return f;
    }
    await page.waitForTimeout(500);
  }
  throw new Error(
    `No Forge frame other than the byline matched ${selector} within ${timeoutMs}ms. ` +
      `Candidate app frames seen: ${JSON.stringify(lastSeen)}`,
  );
}

/**
 * Choose a type in the byline and open its blank editor. A page with diagrams
 * opens the editor from the type chip itself; the empty panel only previews the
 * type, so there a second click on "Draw one like this" opens it, with content
 * that renders once published.
 */
export async function openEditorForType(bylineFrame: Frame, typeSelector: string): Promise<void> {
  // The modal is open before the page has been read; wait for the layout.
  await bylineFrame.locator('[data-testid="byline-empty"], [data-testid="byline-list"]').first().waitFor();
  const empty = await bylineFrame.locator('[data-testid="byline-empty"]').count();
  await bylineFrame.locator(typeSelector).first().click();
  if (empty) await bylineFrame.locator('[data-testid="byline-draw-example"]').click();
}

/**
 * Pick a type in the byline and save the diagram its editor opens.
 *
 * This is the byline's whole create path: the tile opens the ordinary diagram
 * editor as its own Forge modal, and only once that editor saves does a custom
 * content exist for the modal to hand back a link to. Returns after the editor
 * has published, so the caller can assert on the post-create panel.
 */
export async function createDiagramFromByline(
  page: Page,
  bylineFrame: Frame,
  typeKey: string,
  title: string,
): Promise<void> {
  await openEditorForType(bylineFrame, `[data-testid="byline-type-${typeKey}"]`);

  const editor = await appFrameWithSelector(page, 'button:has-text("Publish")', bylineFrame);
  await dismissStarterGalleryIfPresent(page, editor);
  // Same shape as EditorPage.interactWithForgeDiagramMacro: the title input is
  // the first text field, and Publish only enables once it has a value.
  await editor.locator('input[type="text"]').first().fill(title);
  await page.waitForTimeout(500);
  await editor.locator('button:has-text("Publish")').click();
}

/**
 * The byline's AsyncAPI create path.
 *
 * Split from createDiagramFromByline rather than branching inside it, because
 * the editor the tile opens is a different program: AsyncAPI Studio in a NESTED
 * iframe, not the diagram editor. Two concrete differences the shared helper
 * cannot absorb —
 *
 *  - No title field. Studio derives the custom-content title from the spec's
 *    own `info.title` (buildAsyncApiSaveDiagram parses it), so
 *    `input[type="text"].first()` matches nothing here and Publish is enabled
 *    from the start.
 *  - Publish needs the nested Studio to have painted. saveSpec() reads the
 *    document out of localStorage, which the Studio iframe only writes once it
 *    has booted; clicking too early saves the template rather than what is on
 *    screen. tests/asyncapi/macro-create-edit.spec.ts settles the same way, for
 *    the same reason.
 *
 * Returns after Publish is clicked, so the caller can assert on the post-create
 * panel exactly as it does for the other types.
 */
export async function createAsyncApiDiagramFromByline(
  page: Page,
  bylineFrame: Frame,
): Promise<void> {
  await openEditorForType(bylineFrame, '[data-testid="byline-type-asyncapi"]');

  const editor = await appFrameWithSelector(page, 'button:has-text("Publish")', bylineFrame);
  await dismissStarterGalleryIfPresent(page, editor);
  await page.waitForTimeout(3000);
  await editor.locator('button:has-text("Publish")').click();
}
