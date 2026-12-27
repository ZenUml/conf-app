import { test, expect, type Page } from '@playwright/test';
import { evidence, openStory } from './story';

// The @startuml/@enduml lines are pinned. A key pressed on them must never
// replace the body. Real keys and the real DOM selection, which jsdom lacks.
const lines = (page: Page) => page.locator('.cm-line').allInnerTexts()
  .then((all) => all.map((line) => line.replace(/\n$/, '')));

test.use({ viewport: { width: 1440, height: 850 } });

test('typing after @enduml keeps the PlantUML body', async ({ page }) => {
  await page.route(/mixpanel\.com/, (route) => route.abort());
  await page.route('**/ai-generate-title', (route) => route.fulfill({ status: 500, body: '' }));
  await openStory(page, 'editor-diagram-workspacenewdiagram--new-diagram');
  const gallery = page.getByTestId('template-gallery-close');
  if (await gallery.isVisible()) await gallery.click();
  await page.getByText('PlantUML', { exact: true }).click();
  await page.locator('.cm-content').focus();
  const before = await lines(page);
  const body = before.slice(1, -1);
  expect(body.length).toBeGreaterThan(0);

  // Playwright's "Desktop Chrome" reports Windows, so the editor binds Ctrl.
  await evidence(page, 'plantuml-0-before-typing');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Backspace');
  expect.soft(await lines(page)).toEqual(before);

  await page.keyboard.type('note');
  await evidence(page, 'plantuml-1-typed-after-enduml');
  expect(await lines(page)).toEqual(['@startuml', ...body, 'note', '@enduml']);

  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('end');
  await evidence(page, 'plantuml-2-enter-after-enduml');
  expect(await lines(page)).toEqual(['@startuml', ...body, 'note', 'end', '@enduml']);

  await page.keyboard.press('Control+Home');
  await page.keyboard.type('top');
  await evidence(page, 'plantuml-3-typed-on-startuml');
  const all = ['@startuml', 'top', ...body, 'note', 'end', '@enduml'];
  expect(await lines(page)).toEqual(all);

  // Backspace at the start of the body, Delete at its end: nothing to remove.
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.press('Delete');
  expect(await lines(page)).toEqual(all);

  // A paste over everything is one Undo, and leaves a cursor, not a selection.
  const pasteOverAll = async () => {
    await page.keyboard.press('Control+a');
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData('text/plain', '@startuml\nA -> B: pasted\n@enduml');
      document.querySelector('.cm-content')!
        .dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
  };
  await pasteOverAll();
  await page.keyboard.press('Control+z');
  expect(await lines(page)).toEqual(all);
  await pasteOverAll();
  await page.keyboard.type('!');
  await evidence(page, 'plantuml-4-type-after-select-all-paste');
  expect(await lines(page)).toEqual(['@startuml', 'A -> B: pasted!', '@enduml']);
});

test('commands and an input method leave the PlantUML body whole', async ({ page }) => {
  await page.route(/mixpanel\.com/, (route) => route.abort());
  await page.route('**/ai-generate-title', (route) => route.fulfill({ status: 500, body: '' }));
  await openStory(page, 'editor-diagram-workspacenewdiagram--new-diagram');
  const gallery = page.getByTestId('template-gallery-close');
  if (await gallery.isVisible()) await gallery.click();
  await page.getByText('PlantUML', { exact: true }).click();
  await page.locator('.cm-content').focus();
  const before = await lines(page);

  for (const key of ['Tab', 'Shift+Tab', 'Control+/']) {
    await page.keyboard.press('Control+a');
    await page.keyboard.press(key);
    expect(await lines(page)).toEqual(before);
  }

  // Chromium's emulated input method: keyCode 229, composing, then commit.
  const cdp = await page.context().newCDPSession(page);
  const compose = async (steps: string[], text: string) => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', windowsVirtualKeyCode: 229 });
    for (const step of steps) {
      await cdp.send('Input.imeSetComposition', { text: step, selectionStart: step.length, selectionEnd: step.length });
    }
    await cdp.send('Input.insertText', { text });
  };
  const body = before.slice(1, -1);
  await page.keyboard.press('Control+End');
  await compose(['z', 'zhong', 'zhongwen'], '中文');
  await evidence(page, 'plantuml-5-ime-after-enduml');
  expect(await lines(page)).toEqual(['@startuml', ...body, '中文', '@enduml']);
  await page.keyboard.press('Control+Home');
  await compose(['c', 'ci'], '词');
  expect(await lines(page)).toEqual(['@startuml', '词', ...body, '中文', '@enduml']);
});

// Sequence and Mermaid pin no lines: a key at the end is only added.
for (const tab of ['Sequence', 'Mermaid']) {
  test(`typing at the end of a ${tab} diagram keeps it`, async ({ page }) => {
    await page.route(/mixpanel\.com/, (route) => route.abort());
    await page.route('**/ai-generate-title', (route) => route.fulfill({ status: 500, body: '' }));
    await openStory(page, 'editor-diagram-workspacenewdiagram--new-diagram');
    const gallery = page.getByTestId('template-gallery-close');
    if (await gallery.isVisible()) await gallery.click();
    await page.getByText(tab, { exact: true }).first().click();
    await page.locator('.cm-content').focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText('A\nB');
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('z');
    expect(await lines(page)).toEqual(['A', 'B', 'z']);
  });
}
