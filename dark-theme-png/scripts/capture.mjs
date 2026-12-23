// Usage: node capture.mjs <repo> <baseURL> <outDir>
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
const [repo, base, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const require = createRequire(repo + '/package.json');
const { chromium } = require('@playwright/test');
const { newMixpanelIsolatedContext } = await import(pathToFileURL(repo + '/tests/mixpanel-isolation.ts'));
const PICKER = ['theme-default', 'theme-clean-light', 'theme-clean-dark', 'theme-neon'];
const OTHER = (process.env.KEEP_SURFACE || process.env.PICKER_ONLY) ? [] : ['theme-dark','theme-darcula','theme-mermaid','theme-blue','theme-black-white','theme-star-uml','theme-sky','theme-idle-afternoon','theme-coles','theme-woolworths','theme-anz','theme-nab','theme-google','theme-creately','theme-purple'];
const DSL = `title Synthetic Library Loan
@Actor Reader
@Boundary Desk
group Backend {
  Catalog
  Ledger
}
@Starter(Reader)
// a synthetic comment
Desk.borrow(book) {
  copy = Catalog.find(book) {
    checkShelf()
    return copy
  }
  if (copy != null) {
    Ledger.record(copy)
  } else {
    Desk->Reader: not available
  }
  ref("Reminder flow", Catalog, Ledger)
}`;
const browser = await chromium.launch({ headless: true });
const results = [];
try {
  const queue = [...PICKER, ...OTHER];
  let clipboard = Promise.resolve();
  const worker = async () => { for (let theme; (theme = queue.shift());) {
    const context = await newMixpanelIsolatedContext(browser, { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const page = await context.newPage();
    await page.addInitScript((t) => localStorage.setItem(`${location.hostname}-zenuml-conf-theme`, t), theme);
    if (process.env.BEFORE) await page.route('**/src/model/captureBlob.ts*', async (route) => {
      const r = await route.fetch(); const t = await r.text(); const n = t.replace('if (backgroundColor && isDarkSurface(surface.style.backgroundColor)) return;', '');
      if (n === t) throw new Error('fix not found'); await route.fulfill({ response: r, body: n });
    });
    if (process.env.KEEP_SURFACE) await page.route('**/src/model/captureBlob.ts*', async (route) => {
      const r = await route.fetch(); const t = await r.text(); const n = t.replace('surfaces.forEach(', '[].forEach(');
      if (n === t) throw new Error('surface loop not found'); await route.fulfill({ response: r, body: n });
    });
    await page.route('**/custom-content-by-id-v1-diagram-sequence.json*', async (route) => {
      const r = await route.fetch();
      const j = JSON.parse(readFileSync(repo + '/src/model/Ap/MockedResponse/custom-content-by-id-v1-diagram-sequence.json', 'utf8'));
      const v = JSON.parse(j.body.raw.value); v.code = DSL; v.title = 'Synthetic loan'; j.body.raw.value = JSON.stringify(v);
      const body = Object.entries(j).filter(([k]) => /^[a-zA-Z]\w*$/.test(k)).map(([k, x]) => `export const ${k} = ${JSON.stringify(x)};`).join('\n') + `\nexport default ${JSON.stringify(j)};`;
      await route.fulfill({ response: r, body });
    });
    const open = async () => {
      await page.goto(`${base}/test-viewer.html?outputType=display&sandbox=seq-fullscreen`, { waitUntil: 'load' });
      await page.waitForSelector('.zenuml .participant', { timeout: 60000 });
      await page.waitForTimeout(1500);
    };
    await open();
    const title = await page.locator('.zenuml .title').first().innerText().catch(() => '');
    if (!title.includes('Synthetic')) throw new Error('synthetic source not rendered: ' + title);
    const probes = await page.evaluate(async () => {
      const { measureCaptureCrop } = await import('/src/components/ExportModal/captureCrop.ts');
      const root = document.querySelector('.screen-capture-content');
      const o = root.getBoundingClientRect();
      const crop = measureCaptureCrop(root) ?? { x: 0, y: 0, width: o.width, height: o.height };
      const rel = (sel, pick = 0) => { const e = [...document.querySelectorAll(sel)][pick]; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x - o.x - crop.x, y: r.y - o.y - crop.y, w: r.width, h: r.height, bg: getComputedStyle(e).backgroundColor, color: getComputedStyle(e).color }; };
      return { crop, themeClass: document.querySelector('.zenuml [class*="theme-"]')?.className, frameBg: getComputedStyle(document.querySelector('.zenuml .frame')).backgroundColor,
        els: {
          title: rel('.zenuml .title'), message: rel('.zenuml .message .name'), returnMsg: rel('.zenuml .message.return .name'),
          arrowLine: rel('.zenuml .message:not(.self)'), participant: rel('.zenuml .participant label, .zenuml .participant .name', 1),
          lifeline: rel('.zenuml .lifeline .line'), group: rel('.zenuml .stroke-skin-group'), comment: rel('.zenuml .comments'),
          guard: rel('.zenuml .fragment-alt .condition, .zenuml .fragment .condition'), fragHeader: rel('.zenuml .fragment .header label, .zenuml .fragment .header .name'),
          fragment: rel('.zenuml .fragment'), refText: rel('.zenuml .fragment-ref label, .zenuml .fragment-ref .content', 0), selfMsg: rel('.zenuml .message.self .name'),
        } };
    });
    await page.locator('.screen-capture-content').screenshot({ path: `${out}/${theme}--page.png` });
    const picker = PICKER.includes(theme);
    const one = async (bg, action) => {
      await page.getByRole('button', { name: 'Export PNG', exact: true }).click();
      await page.waitForSelector('img[alt="Diagram preview"]', { timeout: 20000 });
      const def = await page.getByLabel('Image background', { exact: true }).inputValue();
      if (bg) await page.getByLabel('Image background', { exact: true }).selectOption(bg);
      if (bg === 'custom') { await page.getByRole('button', { name: 'Custom background color', exact: true }).click(); await page.getByLabel('Custom background hex').fill('#cfe8d5'); await page.getByRole('button', { name: 'Apply', exact: true }).click(); }
      const bar = page.getByRole('toolbar', { name: 'Export tools' });
      if (action === 'download' && (bg === 'white' || bg === 'transparent')) await page.screenshot({ path: `${out}/${theme}--dialog${bg === 'white' ? '' : '-' + bg}.png` });
      if (action === 'download') {
        const [d] = await Promise.all([page.waitForEvent('download'), bar.getByRole('button', { name: 'Download image', exact: true }).click()]);
        await d.saveAs(`${out}/${theme}--download-${bg}.png`);
      } else {
        await bar.getByRole('button', { name: 'Copy image', exact: true }).click();
        await page.waitForTimeout(1500);
        const b64 = await page.evaluate(async () => { const [i] = await navigator.clipboard.read(); const b = new Uint8Array(await (await i.getType('image/png')).arrayBuffer()); let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); });
        writeFileSync(`${out}/${theme}--copy-${bg}.png`, Buffer.from(b64, 'base64'));
      }
      return def;
    };
    const defaultBackground = await one('white', 'download');
    if (picker) {
      for (const bg of ['transparent', 'warm', 'cool', 'custom']) { await open(); await one(bg, 'download'); }
      await open(); const mine = clipboard.then(async () => { await page.bringToFront(); await one('white', 'copy'); }); clipboard = mine.catch(() => {}); await mine;
      await open();
      const extra = await page.evaluate(async () => {
        const b64 = async (blob) => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
        const { capturePng } = await import('/src/model/Attachment.ts');
        const { captureFeedbackSurface } = await import('/src/features/feedback/feedbackCapture.ts');
        return { backup: await b64(await capturePng('sequence', 'x')), feedback: (await captureFeedbackSurface()).dataUrl.split(',')[1] };
      });
      for (const k of ['backup', 'feedback']) writeFileSync(`${out}/${theme}--${k}.png`, Buffer.from(extra[k], 'base64'));
    }
    results.push({ theme, picker, defaultBackground, ...probes });
    console.log('ok', theme, probes.themeClass, probes.frameBg);
    await context.close();
  } };
  await Promise.all([worker(), worker()]);
} finally { await browser.close(); writeFileSync(`${out}/probes.json`, JSON.stringify(results, null, 1)); }
