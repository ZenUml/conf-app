import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';

// The page that the version gate creates and the checks reuse.
const FILE = path.join(__dirname, '..', 'test-results', 'spot-fixture.json');

export function saveFixture(pageId: string): void {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ pageId }));
}

export function fixturePageId(): string {
  return JSON.parse(fs.readFileSync(FILE, 'utf8')).pageId;
}

export async function screenshot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshots', 'spot', `${name}.png`), fullPage: true });
}
