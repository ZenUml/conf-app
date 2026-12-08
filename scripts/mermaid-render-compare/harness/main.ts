// Browser side of render.mjs: loads one Mermaid build ("arm") through the
// app's own loadMermaid + renderMermaid, so the render path matches the macro.
import { loadMermaid } from '@/utils/mermaid/loadMermaid';
import { renderMermaid } from '@/utils/mermaid/renderMermaid';
import { MERMAID_CONFIG } from '@/utils/mermaid/mermaidConfig';

const params = new URLSearchParams(location.search);
const arm = params.get('arm');
// Optional config override, merged one level deep over MERMAID_CONFIG.
const override = params.get('config') ? JSON.parse(params.get('config') as string) : null;
const width = Number(params.get('width') || 1200);
(document.getElementById('host') as HTMLElement).style.width = `${width}px`;

const url = new URL(`/__arm/${arm}/dist/mermaid.esm.min.mjs`, location.href).href;
(window as any).__ready = loadMermaid({ importer: () => import(/* @vite-ignore */ url) }).then((m: any) => {
  if (override) {
    const merged: Record<string, any> = { ...MERMAID_CONFIG };
    for (const [k, v] of Object.entries(override)) merged[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...(merged[k] || {}), ...v } : v;
    // initialize() resets to defaults and applies only what it is given.
    m.initialize(merged);
  }
  return { version: m.version ?? m.default?.version ?? null, config: m.mermaidAPI?.getConfig?.() };
});

(window as any).__render = async (src: string) => {
  const host = document.getElementById('host') as HTMLElement;
  const t0 = performance.now();
  try {
    const r = await renderMermaid('mm' + Math.random().toString(36).slice(2), src);
    host.innerHTML = r.svg;
    r.bindFunctions?.(host);
    await document.fonts.ready;
    return { ok: true, ms: performance.now() - t0, svg: r.svg };
  } catch (e: any) {
    return { ok: false, ms: performance.now() - t0, err: String(e?.message || e).slice(0, 600) };
  }
};
