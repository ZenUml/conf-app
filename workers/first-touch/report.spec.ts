import { describe, expect, it } from "vitest";
import type { Candidate } from "./logic";
import { renderReport } from "./report";

const cand = (site: string, app: Candidate["app"] = "lite"): Candidate => ({
  app, site, license_type: "FREE", start: "2026-12-07", tech_email: `admin@${site}`, reseller_contact: false, exclude: [],
});

describe("renderReport", () => {
  it("sends nothing when nothing was sent, drafted or enabled", () => {
    expect(renderReport({ window: "w", waiting: [], lines: [{ c: cand("a.atlassian.net"), result: "跳过：internal host", hint: { acted: false, text: "insert hint: skipped: internal host" } }] })).toBeNull();
  });

  it("an enabled hint alone is reported, with the hint on the site's line", () => {
    const e = renderReport({ window: "2026-12-05..2026-12-08", waiting: [], lines: [
      { c: cand("a.atlassian.net"), result: "邮件：之前已处理", hint: { acted: true, text: "insert hint: enabled" } },
    ] })!;
    expect(e.subject).toBe("First-touch 2026-12-05..2026-12-08: sent 0, drafts 0, insert hint 1");
    expect(e.text).toContain("- a.atlassian.net | lite | FREE | 2026-12-07 | admin@a.atlassian.net | 邮件：之前已处理 | insert hint: enabled");
  });

  it("shows the hint skip reason next to a sent email", () => {
    const e = renderReport({ window: "w", waiting: [], lines: [
      { c: cand("b.atlassian.net", "full"), result: "已发送 https://mail.google.com/x", hint: { acted: false, text: "insert hint: skipped: Full has the hint off in production" } },
    ] })!;
    expect(e.subject).toBe("First-touch w: sent 1, drafts 0, insert hint 0");
    expect(e.text).toContain("已发送 https://mail.google.com/x | insert hint: skipped: Full has the hint off in production");
  });
});
