import { Page, expect } from '@playwright/test';
import { TIMEOUTS } from '../config/test-config.js';
import { ConfluenceEditorPage } from '../pages/EditorPage.js';
import { dismissStarterGalleryIfPresent } from './starterGallery.js';

/**
 * Helper class for diagram-related tests (AI Repair and Syntax Validation)
 * 
 * Provides common functionality for:
 * - Code editor interactions (CodeMirror and ACE)
 * - Error validation
 * - AI Repair feature
 * - Feature flag management
 */
// The starter gallery mounts after the editor input appears; wait this long for
// it before deciding it is not coming. Ends early when it appears.
const STARTER_GALLERY_APPEAR_MS = 10_000;
// Editor.vue validates 1 s after the last change, asynchronously (PlantUML via
// its renderer); an error for the final source shows within this window.
const VALIDATION_SETTLE_WINDOW_MS = 6_000;
const VALIDATION_POLL_MS = 250;

export class DiagramTestHelper {
  constructor(
    protected page: Page,
    protected editorPage: ConfluenceEditorPage
  ) {}

  // ── Page Setup ──

  /**
   * Creates a new page with a Diagram macro
   */
  async createPageWithDiagramMacro(testName: string): Promise<void> {
    console.log('✓ Creating new test page...');
    await this.editorPage.navigateToParentPage();
    await this.editorPage.createChildPage();
    await this.editorPage.typePageTitle(`${testName} ${Date.now()}`);
    await this.editorPage.dismissLearnTheBasicsPanel();

    const macroName = this.editorPage.getMacroName('Diagram (Mermaid, PlantUML & ZenUML)');
    await this.editorPage.clickInsertElements();
    await this.editorPage.searchAndSelectMacro('diagram', macroName);
    console.log(`✓ Macro （${macroName}） inserted, waiting for dialog to load...`);
    // The editor is ready when its CodeMirror input is visible in the macro frame.
    await expect(this.codeMirror()).toBeVisible({ timeout: TIMEOUTS.FRAME_LOAD });
    // A brand-new sequence/mermaid/plantuml macro auto-opens the starter
    // gallery on mount (Header.vue, "auto_first_open") — callers immediately
    // click into CodeMirror (enterCodeInEditor), which the gallery's backdrop
    // would otherwise intercept.
    // The gallery mounts a beat after the editor, so allow it time to appear;
    // the wait ends as soon as it does.
    await dismissStarterGalleryIfPresent(this.page, this.editorPage.getMacroEditorFrame(), {
      appearTimeout: STARTER_GALLERY_APPEAR_MS,
    });
  }

  /**
   * Creates a new page with an OpenAPI / Swagger macro
   */
  async createPageWithOpenApiMacro(testName: string): Promise<void> {
    console.log('✓ Creating new test page...');
    await this.editorPage.navigateToParentPage();
    await this.editorPage.createChildPage();
    await this.editorPage.typePageTitle(`${testName} ${Date.now()}`);
    await this.editorPage.dismissLearnTheBasicsPanel();

    const macroName = this.editorPage.getMacroName('OpenAPI / Swagger');
    await this.editorPage.clickInsertElements();
    await this.editorPage.searchAndSelectMacro('openapi', macroName);
    console.log(`✓ Macro （${macroName}） inserted, waiting for dialog to load...`);
    // The OpenAPI editor is ready when its ACE editor is visible.
    await expect(this.editorPage.getMacroEditorFrame().locator('.ace_content')).toBeVisible({
      timeout: TIMEOUTS.FRAME_LOAD,
    });
  }

  /** The CodeMirror input of the Diagram macro editor. */
  private codeMirror() {
    return this.editorPage.getMacroEditorFrame().locator('.cm-content[contenteditable="true"]').first();
  }

  // ── Feature Flag Management ──

  // ── Code Editor Interactions ──

  /**
   * Enter code into the CodeMirror editor (used for ZenUML and Mermaid)
   */
  async enterCodeInEditor(code: string, clearFirst: boolean = true): Promise<void> {
    const editor = this.codeMirror();
    await editor.click();
    
    if (clearFirst) {
      await this.page.keyboard.press('Control+A');
      await this.page.keyboard.press('Backspace');
      // An empty document shows CodeMirror's placeholder; that is the cleared state.
      await expect(editor.locator('.cm-placeholder')).toBeVisible();
    }
    
    await editor.pressSequentially(code);
    // No fixed wait after typing: callers assert the validation result with
    // verifyErrorVisible (retries until shown) or verifyErrorCleared (watches
    // through the validation window).
    console.log('✓ Code entered in CodeMirror editor');
  }

  /**
   * Enter PlantUML code into the CodeMirror editor
   * PlantUML has protected first and last lines (@startuml/@enduml)
   * This method only replaces the content between them
   */
  async enterPlantUmlCode(code: string): Promise<void> {
    const editor = this.codeMirror();
    
    // Extract the content between @startuml and @enduml
    const lines = code.split('\n');
    const startIndex = lines.findIndex(line => line.trim().startsWith('@startuml'));
    const endIndex = lines.findIndex(line => line.trim().startsWith('@enduml'));
    
    if (startIndex === -1 || endIndex === -1) {
      throw new Error('PlantUML code must contain @startuml and @enduml');
    }
    
    // Get the content between the markers
    const contentLines = lines.slice(startIndex + 1, endIndex);
    const content = contentLines.join('\n');
    
    // Click on the editor to focus
    await editor.click();
    
    // Select all and delete
    // The readonly filter will preserve @startuml and @enduml automatically
    await this.page.keyboard.press('Control+A');
    await this.page.keyboard.press('Backspace');
    // Cleared state: only the protected markers are left (blank lines aside).
    await expect
      .poll(async () => (await editor.locator('.cm-line').allTextContents()).map((l) => l.trim()).filter(Boolean))
      .toEqual(['@startuml', '@enduml']);
    
    // After deletion, editor should have:
    // @startuml
    // @enduml
    // But cursor position might not be correct
    
    // Move to the beginning and then to the second line
    await this.page.keyboard.press('Control+Home');
    
    // Move down to the second line (after @startuml)
    await this.page.keyboard.press('ArrowDown');
    
    // Now cursor is at the beginning of the second line (between @startuml and @enduml)
    // Type the content
    if (content) {
      await editor.pressSequentially(content);
    }
    
    console.log('✓ PlantUML code entered in CodeMirror editor');
  }

  /**
   * Enter code into the ACE editor (used for OpenAPI)
   */
  async enterCodeInAceEditor(code: string, clearFirst: boolean = true): Promise<void> {
    const frame = this.editorPage.getMacroEditorFrame();
    
    // Wait for ACE editor to be ready and click to focus
    const aceContent = frame.locator('.ace_content');
    await aceContent.waitFor({ state: 'visible', timeout: TIMEOUTS.FRAME_LOAD });
    await aceContent.click();
    
    const textarea = frame.locator('textarea');
    await expect(textarea).toBeFocused();
    if (clearFirst) {
      await textarea.press('ControlOrMeta+a');
    }
    await textarea.fill(code);
    console.log('✓ Code entered in ACE editor');
  }

  // ── Error Validation ──

  /**
   * Verify that the error container is visible and contains error text
   */
  async verifyErrorVisible(): Promise<void> {
    const frame = this.editorPage.getMacroEditorFrame();
    const errorContainer = frame.locator('.error-container');
    await expect(errorContainer).toBeVisible({ timeout: TIMEOUTS.FRAME_LOAD });
    await expect(frame.getByTestId('feedback-trigger')).toBeHidden();
    
    const summary = errorContainer.getByTestId('error-summary');
    await expect(summary).toContainText('Syntax error');
    if (await summary.getAttribute('aria-expanded') === 'false') await summary.click();
    const errorText = frame.locator('output[name="diagram-error"]');
    await expect(errorText).toBeVisible();
    
    const errorContent = await errorText.textContent();
    expect(errorContent).toBeTruthy();
    console.log('✓ Error detected:', errorContent);
  }

  /**
   * Verify that the error container is not visible (error cleared)
   */
  async verifyErrorCleared(): Promise<void> {
    const frame = this.editorPage.getMacroEditorFrame();
    const errorContainer = frame.locator('.error-container');
    await expect(errorContainer).not.toBeVisible({ timeout: 5000 });
    // Editor.vue clears the error on every code change, then validates after
    // a 1 s debounce (PlantUML through its renderer). Hidden right after
    // typing proves nothing, so require it to stay hidden until validation of
    // the final source has had time to finish and restore an error.
    const deadline = Date.now() + VALIDATION_SETTLE_WINDOW_MS;
    while (Date.now() < deadline) {
      expect(await errorContainer.isVisible(), 'syntax error came back after validation').toBe(false);
      await this.page.waitForTimeout(VALIDATION_POLL_MS);
    }
    await expect(frame.getByTestId('feedback-trigger')).toBeVisible();
    console.log('✓ Error cleared');
  }

  // ── AI Repair Feature ──

}
