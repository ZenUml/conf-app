import { renderMermaid } from '@/utils/mermaid/renderMermaid';
import { trackViewerRenderCrash } from '@/utils/analytics/trackViewerRenderCrash';
import { describeMermaidModuleFailure } from '@/utils/mermaid/moduleFailure';
const p = new URLSearchParams(location.search); const id = p.get('id'); const file = p.get('types') === 'flow' ? 'dagre-HYZIYJDO.mjs' : p.get('types')!; // 扩展按地址匹配，参数里不能出现文件名
const raw = (f: string) => performance.getEntriesByType('resource').filter((r) => r.name.endsWith(f)).map((r: any) => [r.nextHopProtocol, r.decodedBodySize, r.encodedBodySize, r.transferSize, r.responseStatus]);
if (p.get('cond')!.startsWith('nobuf')) performance.setResourceTimingBufferSize(1); // 模拟条目缓冲区已满
(async () => {
  let o: any;
  try { await renderMermaid('m1', 'flowchart TD\n A --> B'); o = { t: file, ok: true }; }
  catch (e: any) { trackViewerRenderCrash('mermaid', true, e); o = { t: file, ok: false, first: e.message, second: 'n/a', sent: (window as any).__sent }; }
  // 图画出来时线上不会上报。这里另外读一次诊断，只为看同一条规则会给出什么
  if (o.ok) { const u = performance.getEntriesByType('resource').find((r) => r.name.endsWith(file))?.name ?? 'https://x/' + file; o.probe = describeMermaidModuleFailure(new SyntaxError(`The requested module '${u}' doesn't provide an export named: 'a'`)); }
  o.raw = raw(file); parent.postMessage({ id, out: [o] }, '*');
})().catch((e) => parent.postMessage({ id, out: [{ t: file, ok: false, crash: String(e) + e.stack }] }, '*'));
