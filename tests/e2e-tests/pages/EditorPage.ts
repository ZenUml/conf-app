import { Page, FrameLocator, expect } from '@playwright/test';
import { testConfig, TIMEOUTS } from '../config/test-config.js';
import { provisionParentFixture } from '../helpers/parentFixture.js';
import { dismissPaywallGate } from '../helpers/paywallGate.js';
import { dismissStarterGalleryIfPresent } from '../helpers/starterGallery.js';
import { expectVisibleOrFailOnLogin } from '../helpers/authGuard.js';
import { registerAnnouncementModalHandler } from '../helpers/announcementModal.js';
import { suppressMermaidInlineIntro } from '../helpers/mermaidInlineIntro.js';
import { focusEditorBody } from '../helpers/editorFocus.js';
import { publishState, watchRequests, withDiagnostics } from '../helpers/failureDiagnostics.js';

// Fixed waits kept where the editor exposes no state to wait on. Each names
// what it stands for; replace one when such a state appears.
//
// Between keys sent to the Confluence editor that close a menu or move the
// caret: ProseMirror applies them asynchronously and shows no marker.
const EDITOR_KEY_PACING_MS = 200;
// Between ArrowDown presses that walk the caret past embedded macro iframes.
const EDITOR_ARROW_PACING_MS = 100;
// After clicking a DrawIO sidebar shape: the canvas adds the cell with no
// signal the test can read across the nested editor iframes.
const DRAWIO_SHAPE_SETTLE_MS = 1000;
// Upper bound for the slash menu to open after typing "/"; ends early.
const SLASH_MENU_OPEN_MS = 3000;

export class ConfluenceEditorPage {
  constructor(private page: Page) {}

  // Atlassian changed the placeholder from "Give this page a title" to
  // "Start with a title and emoji". Use the stable data-test-id instead.
  private get titleInput() {
    return this.page.locator('[data-test-id="editor-title"]');
  }

  /** Both Confluence macro pickers, scoped to their dialog to avoid the global search. */
  insertBrowserSearch() {
    const dialog = this.page.getByRole('dialog', { name: /Browse|Insert|Element/i });
    return dialog.getByRole('combobox')
      .or(dialog.getByRole('textbox', { name: 'Search all elements', exact: true }))
      .first();
  }

  /**
   * Returns the editor body element that receives keyboard input.
   * Matches by ARIA role + accessible name, with a CSS fallback for
   * editor versions where the aria-label wording has changed.
   */
  private editorBody() {
    // Atlassian periodically changes the aria-label suffix; match the stable prefix only.
    return this.page.getByRole('textbox', {
      name: /Main content area|Page editing area/,
    });
  }

  // ── Navigation ──

  async navigateToParentPage(): Promise<void> {
    if (!testConfig.parentPageId) await provisionParentFixture(this.page.request, testConfig);
    // Arm before navigating — this is the single choke point every editor
    // flow passes through before createChildPage()/clickInsertElements()/etc,
    // and the handler stays armed for the page's whole lifetime (including
    // later direct page.goto() calls that reuse the same page).
    await registerAnnouncementModalHandler(this.page);
    // Same choke point: keep our own first-run intro out of the macro editor.
    await suppressMermaidInlineIntro(this.page);
    const url = `https://${testConfig.domain}/wiki/spaces/${testConfig.spaceKey}/pages/${testConfig.parentPageId}/${encodeURIComponent(testConfig.parentPageName)}`;
    await this.page.goto(url);
    // Fail fast if the reused session bounced us to the Atlassian login screen,
    // rather than waiting out FRAME_LOAD (×retries) on a #title-text that can
    // never appear there — the prod-smoke wedge this guard exists for.
    await expectVisibleOrFailOnLogin(this.page, this.page.locator('#title-text'), TIMEOUTS.FRAME_LOAD);
  }

  // ── Page Creation ──

  /**
   * Creates a child page via the Confluence UI Create button.
   * MUST NOT navigate to /pages/create directly — that opens the legacy v1 editor.
   */
  async createChildPage(): Promise<void> {
    const createUrl = `https://${testConfig.domain}/wiki/create-content/page?spaceKey=${testConfig.spaceKey}&parentPageId=${testConfig.parentPageId}`;
    // In CI, Confluence staging sometimes stalls loading the editor (title input
    // never appears). When it works it loads in ~12-15s, so we use a short detect
    // timeout and multiple quick attempts rather than one long wait. If all fail,
    // we throw immediately so Playwright's built-in retry (fresh browser context)
    // can take over — that's what actually fixes the stuck state.
    const DETECT_TIMEOUT = 20_000;
    const MAX_ATTEMPTS = 3;

    // Attempt 1: UI button → "Page" link (preferred — gets v2 editor)
    await this.page.locator('[data-testid="app-navigation-create"]').click();
    const pageLink = this.page.getByRole('link', { name: 'Page', exact: true });
    if (await pageLink.isVisible({ timeout: 5000 }).catch(() => false)) {
      await pageLink.click();
    } else {
      await this.page.goto(createUrl);
    }

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const loaded = await this.titleInput.waitFor({ timeout: DETECT_TIMEOUT })
        .then(() => true)
        .catch(() => false);
      if (loaded) return;

      if (attempt < MAX_ATTEMPTS) {
        console.log(`  [debug] createChildPage: editor not visible after ${DETECT_TIMEOUT / 1000}s (attempt ${attempt}/${MAX_ATTEMPTS}), navigating again...`);
        await this.page.goto(createUrl, { waitUntil: 'load' });
      }
    }

    throw new Error(
      `createChildPage: editor title not visible after ${MAX_ATTEMPTS} attempts ` +
      `(${MAX_ATTEMPTS * DETECT_TIMEOUT / 1000}s total) on ${testConfig.domain}. ` +
      `Confluence staging may be stalled — Playwright retry will use a fresh context.`,
    );
  }

  async typePageTitle(title: string): Promise<void> {
    await this.titleInput.fill(title);
  }

  static generatePageTitle(variantLabel: string): string {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return `Smoke Test ${timestamp}${variantLabel}`;
  }

  // ── Macro Name Resolution ──

  getMacroName(baseName: string): string {
    // Apply per-profile name overrides first (e.g., "Diagram as Code" on production)
    const name = testConfig.macroNameOverrides[baseName] ?? baseName;
    if (testConfig.isLite) {
      return name + ' Lite';
    }
    // Note: Forge staging apps show "(Staging)" suffix in the macro browser, but we
    // don't append it here because Playwright's hasText filter does substring matching.
    // Searching for "Graph (DrawIO)" matches both "Graph (DrawIO)" and "Graph (DrawIO) (Staging)".
    // This keeps the search working regardless of whether the app is in staging or production mode.
    return name;
  }

  // ── Insert Elements ──

  /**
   * Dismisses the "Learn the basics" panel if it appears in the editor.
   * The panel has a close (X) button in the top-right corner.
   */
  async dismissLearnTheBasicsPanel(): Promise<void> {
    // Try multiple selectors for the close button
    const panel = this.page.locator('text=Learn the basics');
    if (await panel.isVisible({ timeout: 2000 }).catch(() => false)) {
      // Try clicking the X button that's a sibling of the panel heading
      await this.page.evaluate(() => {
        // Find the "Learn the basics" panel and its close button
        const headings = document.querySelectorAll('h2, h3, h4, span, div');
        for (const el of headings) {
          if (el.textContent?.trim() === 'Learn the basics') {
            const panel = el.closest('[class]');
            if (panel) {
              const closeBtn = panel.querySelector('button');
              if (closeBtn) {
                closeBtn.click();
                return;
              }
            }
          }
        }
      });
      await expect(panel).toBeHidden({ timeout: 5000 }).catch(() => {});
    }
  }

  /**
   * Opens the Insert elements popup and ensures the search field is visible.
   *
   * Strategy: Click the toolbar's Insert elements (+) button, then check if the
   * search field appeared. Falls back to clicking "More elements" at the bottom
   * of the editor quick-insert bar.
   */
  /** Diagnostic helper: log visible dialogs and popups on the page */
  private async logPageState(label: string): Promise<void> {
    try {
      const dialogs = this.page.locator('[role="dialog"]');
      const dialogCount = await dialogs.count();
      const visibleDialogs: string[] = [];
      for (let i = 0; i < dialogCount; i++) {
        const d = dialogs.nth(i);
        if (await d.isVisible().catch(() => false)) {
          const name = await d.getAttribute('aria-label') || await d.getAttribute('aria-labelledby') || '(no label)';
          visibleDialogs.push(name);
        }
      }

      const popups = this.page.locator('[data-testid="element-browser-modal-dialog"], [role="listbox"], [role="menu"]');
      const popupCount = await popups.count();
      const visiblePopups: string[] = [];
      for (let i = 0; i < popupCount; i++) {
        const p = popups.nth(i);
        if (await p.isVisible().catch(() => false)) {
          const role = await p.getAttribute('role') || '';
          const testId = await p.getAttribute('data-testid') || '';
          visiblePopups.push(`${role || testId}`);
        }
      }

      console.log(`  [diag] ${label} | dialogs: [${visibleDialogs.join(', ')}] | popups: [${visiblePopups.join(', ')}]`);
    } catch (e) {
      console.log(`  [diag] ${label} | error collecting state: ${e}`);
    }
  }

  async clickInsertElements(): Promise<void> {
    const t0 = Date.now();

    // Put focus in the content area first. Not a bare click: a new page can show
    // a Rovo template panel over the empty body that intercepts the pointer.
    const editorEl = this.editorBody();
    await editorEl.waitFor({ state: 'visible', timeout: 10000 });
    await focusEditorBody(this.page, editorEl);

    // ── Strategy 1: Toolbar "+" insert button (most reliable, opens full browser) ──
    // The toolbar "+" button is labeled "Insert elements" or similar. It opens the
    // full element browser dialog directly, bypassing the slash menu entirely.
    const toolbarInsert = this.page.locator('button[aria-label="Insert elements"]').last();
    if (await toolbarInsert.isVisible({ timeout: 2000 }).catch(() => false)) {
      await toolbarInsert.click();
      console.log(`  [debug] clickInsertElements: clicked toolbar "+" button`);

      const searchReady = await this.waitForBrowseSearch(3000);
      if (searchReady) {
        console.log(`  [debug] clickInsertElements: search field ready via toolbar [${Date.now() - t0}ms]`);
        return;
      }
      console.log(`  [debug] clickInsertElements: toolbar "+" didn't open search field, trying slash menu`);
    }

    // ── Strategy 2: Slash menu "/" → "View more" (2 attempts) ──
    for (let attempt = 1; attempt <= 2; attempt++) {
      const at0 = Date.now();

      // Ensure editor body has focus
      await focusEditorBody(this.page, editorEl);

      console.log(`  [debug] clickInsertElements[${attempt}]: typing "/" to open slash menu`);
      await editorEl.pressSequentially('/');

      // The slash menu renders this button either as an option or outside
      // the listbox. A page-wide "View all" match also hits View all comments.
      const viewMore = this.page.locator('button[aria-label="View all elements"]:visible')
        .or(this.page.getByRole('listbox').getByRole('button', { name: /^View (?:more|all)$/i }))
        .first();
      await viewMore
        .or(this.insertBrowserSearch())
        .first()
        .waitFor({ state: 'visible', timeout: SLASH_MENU_OPEN_MS })
        .catch(() => {});

      // Check if the macro browser opened directly
      const directSearch = await this.waitForBrowseSearch(500);
      if (directSearch) {
        console.log(`  [debug] clickInsertElements[${attempt}]: search field ready (immediate) [${Date.now() - at0}ms]`);
        return;
      }

      // Look for "View more" in the slash menu
      const viewMoreVisible = await viewMore.isVisible({ timeout: 2000 }).catch(() => false);
      if (viewMoreVisible) {
        await this.logPageState(`before-viewmore[${attempt}]`);
        await viewMore.click();
        console.log(`  [debug] clickInsertElements[${attempt}]: clicked View more`);

        const searchReady = await this.waitForBrowseSearch(3000);
        await this.logPageState(`after-viewmore[${attempt}]`);
        if (searchReady) {
          console.log(`  [debug] clickInsertElements[${attempt}]: search field ready [${Date.now() - at0}ms]`);
          return;
        }
      } else {
        // Slash menu opened but shows general items (Rovo, Image, etc.) — no "View more"
        console.log(`  [debug] clickInsertElements[${attempt}]: "View more" not in slash menu`);
        await this.logPageState(`no-viewmore[${attempt}]`);
      }

      // Clean up before retry: dismiss menu, delete the typed "/" character
      await this.page.keyboard.press('Escape');
      await this.page.waitForTimeout(EDITOR_KEY_PACING_MS);
      await this.page.keyboard.press('Escape');
      await this.page.waitForTimeout(EDITOR_KEY_PACING_MS);
      await this.page.keyboard.press('Backspace');
      await this.page.waitForTimeout(EDITOR_KEY_PACING_MS);
      console.log(`  [debug] clickInsertElements[${attempt}]: cleaned up, ${attempt < 2 ? 'retrying...' : 'moving to fallback'}`);
    }

    // ── Strategy 3: Toolbar "More elements" at bottom of editor ──
    const moreElements = this.page.getByRole('button', { name: 'More elements' }).last();
    if (await moreElements.isVisible({ timeout: 2000 }).catch(() => false)) {
      await moreElements.click();
      console.log(`  [debug] clickInsertElements: clicked "More elements" button`);

      const searchReady = await this.waitForBrowseSearch(5000);
      if (searchReady) {
        console.log(`  [debug] clickInsertElements: search field ready via More elements [${Date.now() - t0}ms]`);
        return;
      }
    }

    // Take a diagnostic screenshot before failing
    try {
      await this.page.screenshot({ path: `screenshots/insert-fail-${Date.now()}.png` });
    } catch { /* ignore */ }
    await this.logPageState('all-strategies-failed');

    // Final attempt: wait longer for the search field
    console.log('  [debug] clickInsertElements: final wait for the search field (10s)');
    const finalSearch = await this.waitForBrowseSearch(10000);
    if (!finalSearch) {
      throw new Error('clickInsertElements: could not open element browser after all strategies');
    }
    console.log(`  [debug] clickInsertElements: search field ready (final) [${Date.now() - t0}ms]`);
  }

  /** Wait for the element browser search field to appear. Returns true if found. */
  private async waitForBrowseSearch(timeout: number): Promise<boolean> {
    // Try the named dialog search field first
    const searchField = this.insertBrowserSearch();
    const found = await searchField
      .waitFor({ state: 'visible', timeout })
      .then(() => true)
      .catch(() => false);
    if (found) return true;

    // Fallback: any visible dialog's combobox
    const fallback = this.page.locator('[role="dialog"]:visible').getByRole('combobox').first();
    return fallback
      .waitFor({ state: 'visible', timeout: Math.min(timeout, 2000) })
      .then(() => true)
      .catch(() => false);
  }

  /**
   * Searches for a macro in the Insert elements dropdown and selects it.
   *
   * IMPORTANT: Always use base search terms (e.g., 'zenuml', 'graph', 'openapi').
   * Never append "lite" to the search — it returns no results.
   */
  async searchAndSelectMacro(searchTerm: string, macroName: string): Promise<void> {
    // Find the search field in the macro browser dialog
    const searchField = this.insertBrowserSearch();
    const isVisible = await searchField.isVisible({ timeout: 3000 }).catch(() => false);
    if (isVisible) {
      await searchField.click();
      await searchField.fill(searchTerm);
      console.log(`  [debug] Typed "${searchTerm}" into Insert elements search field`);
    } else {
      // Fallback: try any visible dialog's combobox
      const fallback = this.page.locator('[role="dialog"]:visible').getByRole('combobox').first();
      if (await fallback.isVisible({ timeout: 2000 }).catch(() => false)) {
        await fallback.click();
        await fallback.fill(searchTerm);
        console.log(`  [debug] Typed "${searchTerm}" into fallback dialog combobox`);
      } else {
        console.warn(`  [debug] No Insert elements search field found for search "${searchTerm}"`);
      }
    }

    // Find options in any visible dialog (not tied to a specific dialog name)
    const visibleDialog = this.page.locator('[role="dialog"]:visible');
    const allOptions = visibleDialog.locator('[role="option"], [role="gridcell"] button');
    await allOptions.first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);

    const optionCount = await allOptions.count();
    const optionTexts: string[] = [];
    for (let i = 0; i < Math.min(optionCount, 15); i++) {
      optionTexts.push((await allOptions.nth(i).textContent() || '').trim());
    }
    console.log(`  [debug] Options for "${searchTerm}" (${optionCount} total): ${JSON.stringify(optionTexts)}`);

    if (optionCount === 0) {
      throw new Error(
        `Macro browser returned 0 options when searching "${searchTerm}" on ${testConfig.domain}. ` +
        `Expected to find macro "${macroName}".`
      );
    }

    let option = visibleDialog.locator('[role="option"], [role="gridcell"] button')
      .filter({ hasText: macroName });
    if (testConfig.appLabel) {
      option = option.filter({ hasText: testConfig.appLabel });
    }
    // Wait on the TARGET option, not the first result: the list above can be an
    // intermediate render of the search (main run 36981022124 read 5 options at
    // click time; the dialog showed 3 a minute later).
    let found = await option.first()
      .waitFor({ state: 'visible', timeout: 8000 })
      .then(() => true, () => false);
    if (!found && isVisible) {
      // The Browse dialog can still be initialising when its search field first
      // shows; a query typed then is dropped and the list stays unfiltered.
      // Type it again now that the list has rendered.
      console.log(`  [debug] "${macroName}" not listed; re-typing "${searchTerm}"`);
      await searchField.fill('');
      await searchField.fill(searchTerm);
      found = await option.first()
        .waitFor({ state: 'visible', timeout: 8000 })
        .then(() => true, () => false);
    }
    if (!found) {
      throw new Error(
        `Macro "${macroName}"${testConfig.appLabel ? ` (${testConfig.appLabel})` : ''} not found when searching "${searchTerm}" on ${testConfig.domain}. ` +
        `Available options: ${JSON.stringify(optionTexts)}`
      );
    }

    // A click that lands while the results re-render selects nothing, and the
    // Insert that follows is then a no-op: the Browse dialog stays open and the
    // caller waits 60s for a macro editor that was never requested. So the
    // insertion is confirmed by the dialog closing, and re-attempted once.
    // (`isVisible({ timeout })` is no guard here — Playwright ignores the timeout
    // and answers immediately.)
    const browseDialog = this.page.getByRole('dialog', { name: /Browse|Insert|Element/i });
    // Result cards can include descriptive text such as "Inserts a new draw.io
    // diagram", so the default substring role lookup is ambiguous. The modal
    // action itself has the exact accessible name "Insert" in the observed DOM.
    const insertButton = browseDialog.getByRole('button', { name: 'Insert', exact: true });
    for (let attempt = 1; attempt <= 2; attempt++) {
      await option.first().click();
      if (await browseDialog.isVisible()) {
        await insertButton.click({ timeout: 3000 });
      }
      const closed = await expect(browseDialog)
        .toBeHidden({ timeout: 5000 })
        .then(() => true, () => false);
      if (closed) return;
      console.warn(`  [debug] Browse dialog still open after Insert (attempt ${attempt}) — re-selecting "${macroName}"`);
    }
    throw new Error(`Inserting "${macroName}" left the Browse dialog open after 2 attempts on ${testConfig.domain}.`);
  }

  // ── Cursor Positioning ──

  /**
   * Positions the cursor below all existing macros so the next macro
   * is inserted at the bottom of the page.
   *
   * After inserting a macro, the cursor gets trapped inside the macro's iframe.
   * This method escapes the iframe and navigates to create a new paragraph below.
   */
  async positionCursorBelowMacros(): Promise<void> {
    // Click the page title to escape any macro iframe
    await this.titleInput.click();
    await expect(this.titleInput).toBeFocused();

    // Use Ctrl+End (or Cmd+End on Mac) to jump to end of document
    await this.page.keyboard.press('End');
    for (let i = 0; i < 15; i++) {
      await this.page.keyboard.press('ArrowDown');
      await this.page.waitForTimeout(EDITOR_ARROW_PACING_MS);
    }
    // Create a new paragraph
    await this.page.keyboard.press('Enter');
    await this.page.waitForTimeout(EDITOR_KEY_PACING_MS);
  }

  // ── Diagram Macro (Sequence / PlantUML / Mermaid) ──

  /**
   * Interacts with the Diagram as Code macro editor.
   * Handles both Forge (Lite) and Connect (Full) variants.
   *
   * @param title - Title to set for the diagram
   * @param tab - Tab to publish from. Named here rather than left to the
   *   product: the type a new diagram opens in depends on the version and on the
   *   browser's history. Pass the tab when the diagram is not a Sequence one.
   */
  async interactWithDiagramMacro(title: string, tab = 'Sequence'): Promise<void> {
    // Wait for the macro editor iframe to actually mount, instead of a fixed
    // sleep — getMacroEditorFrame() already branches Forge vs Connect.
    await expect(this.getMacroEditorFrame().locator('body')).toBeVisible({ timeout: TIMEOUTS.FRAME_LOAD });

    if (testConfig.isForge || testConfig.isLite) {
      await this.interactWithForgeDiagramMacro(title, tab);
    } else {
      await this.interactWithConnectDiagramMacro(title, tab);
    }
  }

  private async interactWithForgeDiagramMacro(title: string, tab: string): Promise<void> {
    const modal = this.page.getByTestId('custom-ui-fullscreen-modal-dialog');
    const frame = modal.locator('[data-testid="hosted-resources-iframe"]').contentFrame();

    await this.dismissPaywallIfPresent(frame);
    await dismissStarterGalleryIfPresent(this.page, frame);

    const tabLocator = frame.getByRole('tab', { name: tab });
    await tabLocator.click();
    // aria-selected="true" is the app's own signal that the tab switch
    // landed (see tests/fullscreen/sequence-create.spec.ts) — that's the
    // real state a fixed sleep here was standing in for.
    await expect(tabLocator).toHaveAttribute('aria-selected', 'true', { timeout: TIMEOUTS.BUTTON_VISIBLE });

    // Fill title. No sleep afterward: the Publish click below already
    // auto-waits (Playwright actionability) for the button to become
    // enabled — do not re-add a sleep for "Publish button to enable".
    const titleInput = frame.locator('input[type="text"]').first();
    await titleInput.fill(title);

    // Click Publish, then wait for the editor modal to actually go away —
    // the real signal that Publish was accepted and the macro finished
    // inserting, not a fixed delay.
    await frame.locator('button:has-text("Publish")').click();
    await expect(modal).toBeHidden({ timeout: TIMEOUTS.FRAME_LOAD });
  }

  private async interactWithConnectDiagramMacro(title: string, tab: string): Promise<void> {
    const dialog = this.page.locator('[role="dialog"]');
    const frame = dialog.locator('iframe').contentFrame();

    await dismissStarterGalleryIfPresent(this.page, frame);

    const tabLocator = frame.getByRole('tab', { name: tab });
    await tabLocator.click();
    await expect(tabLocator).toHaveAttribute('aria-selected', 'true', { timeout: TIMEOUTS.BUTTON_VISIBLE });

    // No sleep after fill: the Publish click's own actionability wait covers
    // "Publish button to enable" (see interactWithForgeDiagramMacro above).
    const titleInput = frame.locator('input[type="text"]').first();
    await titleInput.fill(title);

    await frame.locator('button:has-text("Publish")').click();
    await expect(dialog).toBeHidden({ timeout: TIMEOUTS.FRAME_LOAD });
  }

  // ── Graph (DrawIO) Macro ──

  /**
   * Interacts with the Graph (DrawIO) macro editor.
   *
   * Three-step process:
   * 1. Fill title and click "Confirm"
   * 2. Add at least one shape to the canvas
   * 3. Click "Publish" (in nested iframe)
   */
  async interactWithGraphMacro(title: string): Promise<void> {
    // Wait for the macro editor iframe to actually mount, instead of a fixed
    // sleep — getMacroEditorFrame() already branches Forge vs Connect.
    await expect(this.getMacroEditorFrame().locator('body')).toBeVisible({ timeout: TIMEOUTS.FRAME_LOAD });

    if (testConfig.isForge || testConfig.isLite) {
      await this.interactWithForgeGraphMacro(title);
    } else {
      await this.interactWithConnectGraphMacro(title);
    }
  }

  private async interactWithForgeGraphMacro(title: string): Promise<void> {
    const modal = this.page.getByTestId('custom-ui-fullscreen-modal-dialog');
    const frame = modal.locator('[data-testid="hosted-resources-iframe"]').contentFrame();

    // Step 1: Fill inline title input
    const titleInput = frame.locator('input[type="text"]').first();
    await titleInput.fill(title);
    await expect(titleInput).toHaveValue(title);

    // On Lite over-limit spaces the paywall gate mounts over the editor; clear
    // it before touching the canvas, otherwise its backdrop blocks the sidebar
    // shape click (and later Publish) for the full timeout.
    await this.dismissPaywallIfPresent(frame);

    // Step 2: Add a shape to the DrawIO canvas
    await this.addDrawioShape();

    // Step 3: Click Publish in nested iframe
    await this.clickDrawioPublishForge();
  }

  private async interactWithConnectGraphMacro(title: string): Promise<void> {
    const frame = this.page.locator('[role="dialog"] iframe').contentFrame();

    // Step 1: Fill inline title input
    const titleInput = frame.locator('input[type="text"]').first();
    await titleInput.fill(title);
    await expect(titleInput).toHaveValue(title);

    // Step 2: Add a shape to the DrawIO canvas
    await this.addDrawioShape();

    // Step 3: Click Publish in nested iframe
    await this.clickDrawioPublishConnect();
  }

  /**
   * Adds a shape to the DrawIO canvas.
   * Dispatches to Forge or Connect variant based on config.
   */
  private async addDrawioShape(): Promise<void> {
    if (testConfig.isForge || testConfig.isLite) {
      await this.addDrawioShapeForge();
    } else {
      await this.addDrawioShapeConnect();
    }
  }

  /**
   * Adds a shape via the Forge iframe chain (modal > hosted-resources-iframe > inner iframe).
   *
   * Uses Playwright's locator-based contentFrame() navigation instead of
   * page.frames().find() with URL matching — this is more reliable because
   * it doesn't depend on the DrawIO iframe URL pattern.
   */
  private async addDrawioShapeForge(): Promise<void> {
    const modal = this.page.getByTestId('custom-ui-fullscreen-modal-dialog');
    const outerFrame = modal.locator('[data-testid="hosted-resources-iframe"]').contentFrame();
    const innerFrame = outerFrame.locator('iframe').contentFrame();

    // Playwright auto-waits for the element to be visible before clicking
    const sidebarShape = innerFrame.locator('.geSidebarContainer a').nth(2);
    try {
      await sidebarShape.click({ timeout: 30000 });
      await this.page.waitForTimeout(DRAWIO_SHAPE_SETTLE_MS);
    } catch {
      console.warn('DrawIO sidebar shape not clickable after 30s - proceeding with empty canvas');
    }
  }

  /**
   * Adds a shape via locator-based iframe navigation (Connect/Full variant).
   * Connect iframe chain: [role="dialog"] iframe (our app) > inner iframe (DrawIO canvas).
   */
  private async addDrawioShapeConnect(): Promise<void> {
    const outerFrame = this.page.locator('[role="dialog"] iframe').contentFrame();
    const innerFrame = outerFrame.locator('iframe').contentFrame();

    const sidebarShape = innerFrame.locator('.geSidebarContainer a').nth(2);
    try {
      await sidebarShape.click({ timeout: 30000 });
      await this.page.waitForTimeout(DRAWIO_SHAPE_SETTLE_MS);
    } catch {
      console.warn('DrawIO sidebar shape not clickable after 30s - proceeding with empty canvas');
    }
  }

  /**
   * Clicks the Publish button inside the DrawIO nested iframe (Forge variant).
   *
   * The button is invisible to the accessibility snapshot because it's inside
   * double-nested iframes: Forge modal > hosted-resources-iframe > DrawIO iframe.
   */
  // If the paywall gate is active (space over macro limit on Lite), the upgrade
  // modal overlays the editor with a fixed inset overlay that intercepts all
  // pointer events. Dismiss it before attempting any editor interaction.
  private async dismissPaywallIfPresent(frame: FrameLocator): Promise<void> {
    await dismissPaywallGate(this.page, frame);
  }

  private async clickDrawioPublishForge(): Promise<void> {
    const modal = this.page.getByTestId('custom-ui-fullscreen-modal-dialog');
    const outerFrame = modal.locator('[data-testid="hosted-resources-iframe"]').contentFrame();

    await this.dismissPaywallIfPresent(outerFrame);

    const innerFrame = outerFrame.locator('iframe').contentFrame();
    await innerFrame.locator('button:has-text("Publish")').click();
    // Wait for the editor modal to actually close — the real signal that
    // Publish was accepted and the macro finished inserting.
    await expect(modal).toBeHidden({ timeout: TIMEOUTS.FRAME_LOAD });
  }

  private async clickDrawioPublishConnect(): Promise<void> {
    // Publish button is in the inner DrawIO frame (same nesting as Forge)
    const dialog = this.page.locator('[role="dialog"]');
    const outerFrame = dialog.locator('iframe').contentFrame();
    const innerFrame = outerFrame.locator('iframe').contentFrame();
    await innerFrame.locator('button:has-text("Publish")').click();
    await expect(dialog).toBeHidden({ timeout: TIMEOUTS.FRAME_LOAD });
  }

  // ── OpenAPI / Swagger Macro ──

  async interactWithOpenApiMacro(title: string): Promise<void> {
    // Wait for the macro editor iframe to actually mount, instead of a fixed
    // sleep — getMacroEditorFrame() already branches Forge vs Connect.
    await expect(this.getMacroEditorFrame().locator('body')).toBeVisible({ timeout: TIMEOUTS.FRAME_LOAD });

    if (testConfig.isForge || testConfig.isLite) {
      const modal = this.page.getByTestId('custom-ui-fullscreen-modal-dialog');
      const frame = modal.locator('[data-testid="hosted-resources-iframe"]').contentFrame();

      await this.dismissPaywallIfPresent(frame);

      const titleInput = frame.locator('input[type="text"]').first();
      await titleInput.clear();
      await titleInput.fill(title);
      await expect(titleInput).toHaveValue(title);
      await frame.locator('button:has-text("Publish")').click();
      // Wait for the editor modal to actually close — the real signal that
      // Publish was accepted and the macro finished inserting.
      await expect(modal).toBeHidden({ timeout: TIMEOUTS.FRAME_LOAD });
    } else {
      const dialog = this.page.locator('[role="dialog"]');
      const frame = dialog.locator('iframe').contentFrame();
      const titleInput = frame.locator('input[type="text"]').first();
      await titleInput.clear();
      await titleInput.fill(title);
      await expect(titleInput).toHaveValue(title);
      await frame.locator('button:has-text("Publish")').click();
      await expect(dialog).toBeHidden({ timeout: TIMEOUTS.FRAME_LOAD });
    }
  }

  // ── Page Publishing ──

  /**
   * Publishes the page from the editor.
   *
   * Two-step process:
   * 1. Click "Publish..." in the editor toolbar (opens dialog)
   * 2. Click "Publish" in the publish dialog
   */
  async publishPage(): Promise<void> {
    // Escape any macro iframe by clicking the page title. No sleep needed
    // afterward: the "Publish..." click below already waits, as part of
    // Playwright's actionability checks, for the button to stop being
    // obscured by any lingering iframe overlay before it clicks — the same
    // state the fixed 500ms sleep here used to guard.
    await this.titleInput.click().catch(() => {});

    // Click "Publish..." button in editor toolbar
    const publishButton = this.page.locator('button:has-text("Publish...")');
    await publishButton.first().click();

    // Wait for the "Publish page" dialog heading to appear. The 1000ms sleep
    // that used to sit here was redundant with this wait.
    await this.page.getByRole('heading', { name: 'Publish page' }).waitFor({ timeout: 5000 });

    // Click the "Publish" button inside the dialog.
    // Use the last visible "Publish" button, since the toolbar one is behind the dialog.
    const publishButtons = this.page.locator('button').filter({ hasText: /^Publish$/ });
    const requests = watchRequests(this.page);
    await publishButtons.last().click();

    // Wait for published page to load
    await withDiagnostics(
      'publish-title',
      () => expect(this.page.locator('#title-text')).toBeVisible({ timeout: TIMEOUTS.FRAME_LOAD }),
      async () => ({ page: await publishState(this.page), requests: requests() }),
    );
  }

  // ── Macro Editor Frame Helpers ──

  /**
   * Gets the macro editor dialog frame (works for both Forge and Connect variants)
   * This is the outer frame that contains the macro editor UI
   */
  getMacroEditorFrame() {
    if (testConfig.isForge || testConfig.isLite) {
      return this.page.getByTestId('custom-ui-fullscreen-modal-dialog')
        .locator('[data-testid="hosted-resources-iframe"]')
        .contentFrame();
    }
    return this.page.locator('[role="dialog"] iframe').contentFrame();
  }

  /**
   * Switch to a specific tab in the Diagram macro editor (e.g., 'Mermaid', 'PlantUML')
   */
  async switchToMacroTab(tabName: string): Promise<void> {
    const frame = this.getMacroEditorFrame();
    const tab = frame.getByRole('tab', { name: tabName });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    console.log(`✓ Switched to ${tabName} tab`);
  }
}
