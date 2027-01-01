import { test, expect, type Page } from '@playwright/test';
import { openStory } from './story';

// The code area must follow the cursor. CodeMirror can only scroll that with a
// real layout, so jsdom cannot see it.
const cursorVisible = (page: Page) => page.evaluate(() => {
  const selection = getSelection()!;
  const node = selection.focusNode!; // the end that moves
  const line = (node instanceof Element ? node : node.parentElement!).closest('.cm-line')!;
  const box = line.getBoundingClientRect();
  return !!document.elementFromPoint(box.left + 1, box.top + box.height / 2)?.closest('.cm-editor');
});

test.use({ viewport: { width: 1440, height: 850 } });

test('typing and moving down keeps the cursor of a long diagram in view', async ({ page }) => {
  await page.route('**/ai-generate-title', (route) => route.fulfill({ status: 500, body: '' }));
  await openStory(page, 'editor-diagram-workspacenewdiagram--new-diagram');
  const code = page.locator('.cm-content');
  const gallery = page.getByTestId('template-gallery-close');
  if (await gallery.isVisible()) await gallery.click();

  await code.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText('flowchart TD');
  for (let i = 0; i < 80; i++) await page.keyboard.press('Enter');
  await expect.poll(() => cursorVisible(page)).toBe(true);

  await page.keyboard.press('ControlOrMeta+Home');
  await expect.poll(() => cursorVisible(page)).toBe(true);
  for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowDown');
  await expect.poll(() => cursorVisible(page)).toBe(true);
});

// The PlantUML scaffold filter rewrites a change that reaches the pinned
// @startuml/@enduml lines; the rewrite has to keep following the cursor.
test('replacing the whole PlantUML body with a long one shows the cursor', async ({ page }) => {
  await page.route('**/ai-generate-title', (route) => route.fulfill({ status: 500, body: '' }));
  await openStory(page, 'editor-diagram-workspacenewdiagram--new-diagram');
  const gallery = page.getByTestId('template-gallery-close');
  if (await gallery.isVisible()) await gallery.click();
  await page.getByText('PlantUML', { exact: true }).click();

  await page.locator('.cm-content').focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(Array.from({ length: 80 }, (_, i) => `A -> B: ${i}`).join('\n'));
  await expect.poll(() => cursorVisible(page)).toBe(true);
});
