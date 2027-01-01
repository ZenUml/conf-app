import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const publicDir = path.resolve(__dirname, "../../public");
const rules = readFileSync(path.join(publicDir, "_redirects"), "utf-8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#"));

describe("public/_redirects (Pages static redirects)", () => {
  // Exact list: a wildcard rule here would also catch the app's own files.
  it("sends only the retired privacy policy file to the current policy", () => {
    expect(rules).toEqual([
      "/Privacy-Policy.md https://app.zenuml.com/privacy-policy/privacy-policy.html 301",
    ]);
  });

  it("does not ship the 2023 policy text", () => {
    expect(existsSync(path.join(publicDir, "Privacy-Policy.md"))).toBe(false);
  });
});
