import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from '../fixtures/mixpanel-test.js';
const OUT = process.env.EVIDENCE_OUT!;
const seq = (b: string) => `sequenceDiagram\n${b}`;
const BLANK: Record<string, string> = {
  '1-plain': seq('  A->>B: hi\n  B-->>A: after'),
  '2-trailing-break': seq('  A->>B: hi<br/>\n  B-->>A: after'),
  '3-message-empty-line': seq('  A->>B: hi<br/><br/>there\n  B-->>A: after'),
  '4-note-empty-line': seq('  A->>B: before\n  Note over A,B: a<br/><br/>b\n  B-->>A: after'),
  '5-participant': seq('  participant A as Alice<br/>\n  A->>B: after'),
  '6-spaces-only-line': seq('  A->>B: hi<br/> <br/>there\n  B-->>A: after'),
  '7-everything': seq('  participant A as Alice<br/><br/>Web\n  participant B as Bob\n  A->>B: one<br/><br/>two\n  Note over A,B: Before:<br/><br/>- first<br/> <br/>- second<br/>\n  loop every<br/><br/>minute\n    B-->>A: reply<br/>\n  end\n  A->>B: done'),
  '8-flowchart': 'flowchart LR\n  A["a<br/><br/>b"] -->|x<br/><br/>y| B',
};
const PLAIN: Record<string, string> = {
  notes: seq('  participant A as Alice<br/>Web\n  A->>B: hi<br/>there\n  Note left of A: left\n  Note right of B: right<br/>two\n  Note over A,B: over'),
  frames: seq('  autonumber\n  loop each\n    A->>B: x\n  end\n  alt yes\n    A->>B: y\n  else no\n    B->>A: z\n  end\n  par one\n    A->>B: 1\n  and two\n    A->>C: 2\n  end\n  critical c\n    A->>B: q\n  option o\n    A->>B: r\n  end\n  rect rgb(200,220,240)\n    A->>+B: act\n    B-->>-A: done\n  end'),
  emptyLabels: seq('  A->>B:\n  loop\n    A->>B: inside\n  end\n  alt\n    A->>B: y\n  else other\n    A->>B: z\n  end\n  opt\n    A->>B: o\n  end'),
  boxes: seq('  box Aqua Group one\n    actor A\n    participant B@{ "type": "database" }\n  end\n  participant C\n  A->>B: long label that is quite wide for the gap\n  create participant D\n  C->>D: new\n  destroy D\n  C-xD: bye'),
  wrap: '%%{init: {"sequence": {"wrap": true, "width": 120}}}%%\n' + seq('  A->>B: a fairly long message that has to be wrapped over several lines\n  Note over A: another long text that wraps in the note box'),
  entities: seq('  A->>B: x#nbsp;y #9829;<br/>#nbsp;<br/>z\n  Note over A: a<br/>#nbsp;<br/>b'),
  flowchart: 'flowchart TD\n  A["a<br/><br/>b"] -->|yes| B{q}\n  B --> C',
  state: 'stateDiagram-v2\n  [*] --> S\n  S --> S: again\n  S --> [*]',
  class: 'classDiagram\n  A <|-- B\n  A: +int x\n  B: +go() void',
  er: 'erDiagram\n  A ||--o{ B : has',
  gantt: 'gantt\n  dateFormat YYYY-MM-DD\n  section S\n  T1 :a, 2026-01-01, 3d',
  journey: 'journey\n  title T\n  section S\n    Do: 5: Me',
};
test('evidence', async ({ page, browserName }) => {
  test.setTimeout(300000);
  mkdirSync(OUT, { recursive: true });
  await page.setViewportSize({ width: 640, height: 640 });
  const errors: string[] = [];
  page.on('console', async (e) => { if (e.type() === 'error' && e.text().startsWith('mermaid render error')) errors.push(await e.args()[1].evaluate((x: Error) => x.message)); });
  const result: Record<string, string> = {};
  const go = async (build: string, code: string) => {
    errors.length = 0;
    await page.goto('/tests/e2e-tests/mermaid-engines/host.html');
    await page.waitForFunction(() => 'mermaidHost' in window);
    if (build === 'core') return page.evaluate((c) => (window as any).mermaidHost.renderCore(c).then(() => document.querySelector('#app')!.innerHTML, (e: Error) => 'ERROR ' + e.message), code);
    await page.evaluate((c) => (window as any).mermaidHost.mountViewer(c), code);
    for (let i = 0; i < 100 && !errors.length && !await page.locator('#app svg[aria-roledescription]').count(); i++) await page.waitForTimeout(50);
    if (errors.length) return 'ERROR ' + errors[0];
    return page.locator('#app svg[aria-roledescription]').evaluate((s) => s.outerHTML);
  };
  const clean = (s: string) => s.replace(/mermaid-[0-9a-f-]{36}/g, 'ID').replace(/1[78]\d{11}/g, 'TS');
  for (const [k, c] of Object.entries(BLANK)) {
    result[`blank/viewer/${k}`] = clean(await go('viewer', c));
    await page.locator('#app').evaluate((el) => { (el as HTMLElement).style.minHeight = '60px'; });
    await page.screenshot({ path: `${OUT}/${browserName}-${k}.png`, fullPage: false });
    result[`blank/core/${k}`] = clean(await go('core', c));
  }
  for (const [k, c] of Object.entries(PLAIN)) for (const b of ['viewer', 'core']) result[`plain/${b}/${k}`] = clean(await go(b, c));
  writeFileSync(`${OUT}/${browserName}.json`, JSON.stringify(result, null, 1));
  for (const [k, v] of Object.entries(result)) if (v.startsWith('ERROR')) console.log(browserName, k, v);
});
