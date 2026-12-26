// node run.mjs <browser: ff161|ff162|pwff|chromium> <plan.json> <out.json> [h2]
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import net from 'node:net';
import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
const HERE = path.dirname(fileURLToPath(import.meta.url)); const WT = process.env.WT;
const [, , b, planFile, out, h2] = process.argv; const require = createRequire(WT + '/package.json');
const port = +process.env.FIXPORT || await new Promise((r) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const gate = process.env.EXTDIR ? `${os.tmpdir()}/gate-${port}` : ''; if (gate) fs.rmSync(gate, { force: true });
const srv = spawn('node', [HERE + '/server.mjs'], { env: { ...process.env, VENDOR: process.env.VENDOR || WT + '/node_modules/mermaid/dist', PLAN: fs.readFileSync(planFile, 'utf8'), OUT: out, PORT: port, H2: h2 || '', GATE: gate }, stdio: ['ignore', 'pipe', 'inherit'] });
const ended = new Promise((r) => srv.on('exit', r)); await new Promise((r) => srv.stdout.once('data', r));
const url = `${h2 ? 'https' : 'http'}://localhost:${port}/top`; const prof = process.env.PROF || fs.mkdtempSync(os.tmpdir() + '/ffm-'); fs.mkdirSync(prof, { recursive: true }); let stop;
if (b.startsWith('ff')) {
  const v = { ff161: '161.0', ff162: '162.0.2' }[b]; const bin = b === 'ffpw-direct' ? os.homedir() + '/Library/Caches/ms-playwright/firefox-1511/firefox/Nightly.app/Contents/MacOS/firefox' : `/tmp/azhu_ff/dl/ff-${v}.app/Contents/MacOS/firefox`;
const xp = process.env.EXTDIR ? '\nuser_pref("devtools.debugger.remote-enabled", true);user_pref("devtools.debugger.prompt-connection", false);user_pref("devtools.chrome.enabled", true);\n' : '';
  fs.writeFileSync(prof + '/user.js', ['app.update.enabled', 'datareporting.policy.dataSubmissionEnabled', 'browser.shell.checkDefaultBrowser', 'toolkit.telemetry.reportingpolicy.firstRun'].map((k) => `user_pref("${k}", false);`).join('\n') + '\nuser_pref("browser.aboutwelcome.enabled", false);\n' + (process.env.PREFS || '') + xp);
  if (h2) { const fp = fs.readFileSync(HERE + '/../fp.txt', 'utf8').trim(); fs.writeFileSync(prof + '/cert_override.txt', `localhost:${port}:\tOID.2.16.840.1.101.3.4.2.1\t${fp}\t\n`); }
  const c = spawn(bin, ['-headless', '-new-instance', '-profile', prof, ...(gate ? ['--start-debugger-server', String(port - 20000)] : []), url], { stdio: ['ignore', fs.openSync(out + '.console.log', 'w'), fs.openSync(out + '.console.log', 'a')] }); stop = () => c.kill();
  if (gate) { await installAddon(port - 20000, process.env.EXTDIR); fs.writeFileSync(gate, '1'); }
} else {
  const pw = require('@playwright/test'); const br = await pw[b === 'pwff' ? 'firefox' : 'chromium'].launch();
  const page = await br.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1100, height: 800 } }); const log = [];
  page.on('console', (m) => log.push(m.text())); page.on('pageerror', (e) => log.push('pageerror ' + e.message)); await page.goto(url);
  stop = async () => { if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT }).catch(() => {}); fs.writeFileSync(out + '.console.log', log.join('\n')); await br.close(); };
}
const code = await ended; await stop(); await new Promise((r) => setTimeout(r, 400)); if (!process.env.PROF) fs.rmSync(prof, { recursive: true, force: true });
if (code) console.log(b, 'server exit', code);

// 用 Firefox 自带的调试协议装临时扩展（只装扩展，不控制页面）
async function installAddon(p, dir) {
  let s; for (let i = 0; i < 100 && !s; i++) { s = await new Promise((ok) => { const x = net.connect(p, '127.0.0.1', () => ok(x)); x.on('error', () => ok(null)); }); if (!s) await new Promise((k) => setTimeout(k, 200)); }
  let buf = Buffer.alloc(0); const wait = [];
  s.on('data', (d) => { buf = Buffer.concat([buf, d]); for (;;) { const c = buf.indexOf(58); if (c < 0) return; const n = +buf.subarray(0, c); if (buf.length < c + 1 + n) return; const m = JSON.parse(buf.subarray(c + 1, c + 1 + n)); buf = buf.subarray(c + 1 + n); for (const w of [...wait]) if (w.f(m)) { wait.splice(wait.indexOf(w), 1); w.ok(m); } } });
  const send = (o, f) => { const r = new Promise((ok) => wait.push({ f, ok })); const t = JSON.stringify(o); s.write(Buffer.byteLength(t) + ':' + t); return r; };
  const root = await send({ to: 'root', type: 'getRoot' }, (m) => m.addonsActor);
  const a = await send({ to: root.addonsActor, type: 'installTemporaryAddon', addonPath: dir }, (m) => m.addon || m.error); console.log('addon', JSON.stringify(a.addon || a)); s.end();
}
