import { test, expect } from '../../fixtures/mixpanel-test.js';
import { ConfluenceEditorPage } from '../../pages/EditorPage.js';
import { DiagramTestHelper } from '../../helpers/DiagramTestHelper.js';

/**
 * ZenUML Syntax Error Detection Tests
 * 
 * Test strategy:
 * - Each test creates a fresh new page with a macro
 * - Tests are independent and isolated
 * - Validates error detection and error clearing for ZenUML diagrams
 */

test.describe('ZenUML Syntax Error Detection', { tag: ['@test:sequence-syntax', '@variant:lite', '@variant:full', '@variant:diagramly', '@editor', '@sequence', '@feature:syntax-validation', '@interface:editor', '@scenario:syntax-validation:editor'] }, () => {
  // Disable retries for this test suite
  //test.describe.configure({ retries: 0 });

  let editorPage: ConfluenceEditorPage;
  let testBase: DiagramTestHelper;

  test.beforeEach(async ({ page }) => {
    editorPage = new ConfluenceEditorPage(page);
    testBase = new DiagramTestHelper(page, editorPage);
    
    await testBase.createPageWithDiagramMacro('ZenUML Test');
  });

  test('should detect syntax error in ZenUML sequence diagram', async ({ page }) => {
    await test.step('Switch to Sequence tab and enter invalid ZenUML syntax', async () => {
      await editorPage.switchToMacroTab('Sequence');

      // Type invalid syntax (invalid method syntax)
      const invalidCode = `A.-method(）`;
      await testBase.enterCodeInEditor(invalidCode);
    });

    await test.step('Verify error box appears', async () => {
      await testBase.verifyErrorVisible();
    });

    await test.step('Show feedback only while the error bar is minimized', async () => {
      const frame = editorPage.getMacroEditorFrame();
      const feedback = frame.getByTestId('feedback-trigger');
      await frame.getByRole('button', { name: 'Minimize error bar' }).click();
      await expect(feedback).toBeVisible();
      await frame.getByRole('button', { name: 'Show error details' }).click();
      await expect(feedback).toBeHidden();
    });

    await test.step('Correct the syntax', async () => {
      const validCode = `A.method()`;
      await testBase.enterCodeInEditor(validCode);
      console.log('✓ Valid ZenUML syntax entered');
    });

    await test.step('Verify error is cleared', async () => {
      await testBase.verifyErrorCleared();
    });
  });
});
