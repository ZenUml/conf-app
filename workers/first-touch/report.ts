// The daily summary email to REPORT_TO. Pure: no I/O.
import type { HintOutcome } from "./insertHint";
import type { Candidate, Email } from "./logic";

export interface Outcome { c: Candidate; result: string; hint?: HintOutcome }
export interface RunResult { lines: Outcome[]; waiting: string[]; window: string }

export function renderReport(r: RunResult): Email | null {
  const sent = r.lines.filter((l) => l.result.startsWith("已发送")).length;
  const drafts = r.lines.filter((l) => l.result.startsWith("已建草稿")).length;
  const hints = r.lines.filter((l) => l.hint?.acted).length;
  const acted = r.lines.filter((l) => !l.result.startsWith("跳过") || l.hint?.acted);
  if (!acted.length) return null;
  const rows = r.lines.map(({ c, result, hint }) =>
    `- ${c.site} | ${c.app} | ${c.license_type} | ${c.start} | ${c.tech_email}${c.reseller_contact ? "（经销商联系人）" : ""} | ${result}` +
    (hint ? ` | ${hint.text}` : ""));
  const text = [`新站点 ${r.lines.length} 个，已发 ${sent} 封，草稿 ${drafts} 封，开启插入提示 ${hints} 个（窗口 ${r.window}）`, "", ...rows,
    ...(r.waiting.length ? ["", "草稿还在等你发：", ...r.waiting.map((w) => "- " + w)] : [])].join("\n");
  return { subject: `First-touch ${r.window}: sent ${sent}, drafts ${drafts}, insert hint ${hints}`, text };
}
