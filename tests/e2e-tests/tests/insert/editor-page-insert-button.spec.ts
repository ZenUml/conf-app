import { expect, test } from '@playwright/test';
import { testConfig } from '../../config/test-config.js';
import { ConfluenceEditorPage } from '../../pages/EditorPage.js';

test.use({ storageState: { cookies: [], origins: [] } });

test('selects the modal Insert action when a search result also contains Insert', { tag: ['@test:sequence', '@variant:lite', '@variant:full', '@variant:diagramly', '@editor', '@sequence', '@check:adapter'] }, async ({ page }) => {
  // Minimal DOM observed in the failed CI trace. It guards our locator adapter
  // against this ambiguity; it does not assert live Atlassian behavior.
  await page.setContent(`
    <div contenteditable="true" role="textbox" aria-label="Page editing area"></div>
    <div role="listbox" hidden>
      <button role="option" aria-label="View all elements"><span>View more</span></button>
    </div>
    <button id="comments">View all comments</button>
    <section role="dialog" aria-label="Browse" hidden>
      <input role="combobox" />
      <button role="option">Diagram (Mermaid, PlantUML &amp; ZenUML) ${testConfig.appLabel}</button>
      <button data-testid="element-item-2" aria-describedby="draw.io Diagram">
        <span>draw.io Diagram</span>
        <span>Inserts a new draw.io diagram</span>
      </button>
      <button data-testid="ModalElementBrowser__insert-button">Insert</button>
    </section>
    <script>
      const menu = document.querySelector('[role="listbox"]');
      document.querySelector('[role="textbox"]').addEventListener('input', () => { menu.hidden = false; });
      menu.querySelector('button').addEventListener('click', () => {
        menu.hidden = true;
        document.querySelector('[role="dialog"]').hidden = false;
      });
      document.querySelector('#comments').addEventListener('click', () => {
        document.body.dataset.commentsOpened = 'true';
      });
      document.querySelector('[role="dialog"] [role="option"]').addEventListener('click', event => {
        event.currentTarget.setAttribute('aria-selected', 'true');
      });
      document.querySelector('[data-testid="ModalElementBrowser__insert-button"]').addEventListener('click', () => {
        document.querySelector('[role="dialog"]').remove();
      });
    </script>
  `);

  const editorPage = new ConfluenceEditorPage(page);
  await editorPage.clickInsertElements();
  await expect(page.locator('body')).not.toHaveAttribute('data-comments-opened', 'true');
  await editorPage.searchAndSelectMacro('diagram', 'Diagram (Mermaid, PlantUML & ZenUML)');

  await expect(page.getByRole('dialog', { name: 'Browse' })).toBeHidden();
});
