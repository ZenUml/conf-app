// Insert hint for new installs (docs/features/insert-hint.md, "New installs"). Owner decision 2026-12-08:
// every new Lite or Diagramly install gets the editor insert hint, enabled when first-touch welcomes the site.
//
// The worker writes KV `insert-hint:site:<subdomain>` = { products, ... }. The page banner reads it through
// /feature-flags INSERT_HINT_AUTO and then asks the Forge flag `insert-hint-enabled` with the attribute
// `insertHintAuto = new-install`; only a production rule on that attribute shows the hint. So the flag stays the
// kill switch: unselect production on that rule (Lite Rule 4) and every auto-enabled site stops at once.

import { insertHintAutoKey, parseInsertHintAutoProducts, type InsertHintAutoProduct, type InsertHintAutoRecord } from "../../functions/service/insertHintAuto";
import type { Candidate } from "./logic";

// SHA-256 of the cloudIds of the 35 control sites of the 2026-12-07 expansion (list in the private ops repo,
// operations/insert-hint/expansion-2026-12-07.json). Never enable one before the 2026-12-21 readout. Hashes, not
// ids or names: this repository is public.
export const CONTROL_2026_12_07 = new Set([
  "027700720de2a8144c1f8ff93ff7a485e4460288dd11280ff7ec303f6cf2060f",
  "05523442206d5604940f461dc3f9b3e5024791439b26ec6ea790dbca159c90fc",
  "193f8707e88f7cd957ecca1c69d5a2414b06e95d96e47ebc0f43e0f181ef27c3",
  "1a93e09be7ad2b5d64505cad0308b461b02cc6bf96ada5b2bd2da78970281fae",
  "20a0358922e76fad4e2077afdf5bd2aba7a00fe3f790cd6895b1e59786ca0060",
  "29f0c2341a5300825e09b588a78ed73c9803510cbca96a5d3f580990d471b042",
  "2ac2bdbc592c3c29ebf22f6f412ee81128f1d0b300ede2c3fab71861fe75ac01",
  "2f3a88fb915a0e6fcb40108fd6906da140de641887f801a1b1031665e6d7f10b",
  "3830ce7cb100fec8bc745bcc21ec104be53fb804ac19116fc7cf297841f0ca5b",
  "3ef55a4e658b80b5a32331398621b5025ef480e10faa45016a00d784a00e62fe",
  "3f997078fbc74f0e2402688139429932a6356226d0ce281b0440d5a2c2871fec",
  "400a77119704b7c4082a62095a282e6cc7cda3c33c3aa8f396da6eb5213777a6",
  "4fcedd0b118e2c23e2def348878b9d945ce544f6030ef1cf0a19689b15bdb7f8",
  "53d605e4aa3f7a1a2e09e9be2526b53c87165ec93391c1f05773fdb5a50f9b0d",
  "5d80b421e48e8eea5e9853da1d85492818c2cb77f39e8c0346d5d2b053687705",
  "5f25c04fff619e78c59f617fc807e14a4ee308b4161c0dce0ecfb0d9a590fbd5",
  "6f3114bc68e464440d7284b3dfcb93fdf7af467b9a4cf62697c57fb4dc2572ed",
  "711b404811899ec430417066a73ff5279a25dc092d05bb5f3916834e5365d788",
  "76d08b640daa92442182c7d3d4803e38777a81e02d85c5a6bc6fce02678f059a",
  "784e8ff72446fbe6d20a265642a7bdc75ea03a1a37c9883fc7b9740be628eb1e",
  "906b09bfbc051f02bdb14c0abf418874793fc23bfee5c762cac76d6f42fb6c99",
  "9eb0c41293bdfbc061e248343113ce2c5d8e5b78b3d48ad0fea41b7809bbdc86",
  "b28696b99041c20e021c49a400d7ae4fb8c68a52050a852e956942ca222420ba",
  "b4ed8b32e72bddb848f41fda4ed691661c20e9c7108b5da49a1cd603d6cf9ebd",
  "b5b2b5df6d826349cef38923ae02ad1d06a7c17d989ccbb62420c940d874ccf6",
  "b80eb6024aff8be8a2cab2419e6e00f3e3ade4dfa9da6ba958800bb7641432ff",
  "bb657f4f627e0eb3d37651298c427629a349d86362d5a68e34072aed1192b16c",
  "c2c7951888f41b9c1fcd101ebcd5722d48a03e9d19a9d6617f38f928c72e6768",
  "ca6b7ce656cebb325af4cf489531d25ae5a58cb88a5e53066517433041a4b63b",
  "cda07eb07d71fd43b2643425accee3cf1686944e96dbc9164d8e29d3585109a1",
  "dcb7fc9add07f9f1e540b7363837c6087177cb4ef7873299f4b72138821a916f",
  "e47d074f90da5d758db1e0d0e5700783cbeb8a53af8c606686c9bca8980de0a9",
  "ebe8d2330e242347c7826c67456739a6cf319d9e5a86ee84a8a19e29c8882401",
  "efe62e9c305bc37dffc7562ec1fa9766939160f65b6c1a3c38778d37cc0a5c99",
  "f61a999ff97a9742c4cd2f0b20c7c0ee7420d89c4ca21003240cadd95c4a4047",
]);

// Reasons from logic.ts classify() that also rule out the hint. Email-only reasons (existing customer, no
// contact) do not.
const HINT_EXCLUDES = ["internal host", "bug-bounty host", "dev/test host", "licence not active"];

export interface HintContext {
  /** The candidate's cloudId is in CONTROL_2026_12_07. */
  controlHash: boolean;
  /** Subdomains in the paywall banner programme (KV CUSTOMER_SUCCESS_SERVICE); null = could not read it. */
  paywallSites: Set<string> | null;
}

export type HintDecision = { enable: true } | { enable: false; reason: string };

const subdomain = (site: string) => site.replace(/^https?:\/\//, "").split(".")[0].toLowerCase();

export function hintDecision(c: Candidate, ctx: HintContext): HintDecision {
  if (c.app === "full") return { enable: false, reason: "Full has the hint off in production" };
  if (c.app === "asyncapi") return { enable: false, reason: "AsyncAPI has no hint" };
  const excluded = c.exclude.find((r) => HINT_EXCLUDES.includes(r));
  if (excluded) return { enable: false, reason: excluded };
  if (ctx.controlHash) return { enable: false, reason: "control group 2026-12-07" };
  if (!ctx.paywallSites) return { enable: false, reason: "paywall list unreadable" };
  if (ctx.paywallSites.has(subdomain(c.site))) return { enable: false, reason: "paywall banner programme (CUSTOMER_SUCCESS_SERVICE)" };
  return { enable: true };
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function readPaywallSites(kv: KVNamespace): Promise<Set<string> | null> {
  try {
    const raw = await kv.get("CUSTOMER_SUCCESS_SERVICE");
    if (!raw) return new Set();
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
    return new Set(Object.keys(v).map((k) => k.toLowerCase()));
  } catch {
    return null;
  }
}

export interface HintOutcome { acted: boolean; text: string }

/** Decide and, unless dry, record the hint for one candidate. Idempotent per site and product. */
export async function applyInsertHint(kv: KVNamespace, c: Candidate, ctx: HintContext, now: Date, dry: boolean): Promise<HintOutcome> {
  const d = hintDecision(c, ctx);
  if (!d.enable) return { acted: false, text: `insert hint: skipped: ${d.reason}` };
  const key = insertHintAutoKey(subdomain(c.site));
  const product = c.app as InsertHintAutoProduct;
  const raw = await kv.get(key);
  const products = parseInsertHintAutoProducts(raw) ?? [];
  if (products.includes(product)) return { acted: false, text: "insert hint: already enabled" };
  if (dry) return { acted: true, text: "insert hint: dry run, would enable" };
  const previous = raw ? (JSON.parse(raw) as Partial<InsertHintAutoRecord>) : {};
  const record: InsertHintAutoRecord = {
    ...previous,
    products: [...products, product],
    enabled_at: previous.enabled_at ?? now.toISOString(),
    start: previous.start ?? c.start,
    cloud_id: previous.cloud_id ?? c.cloud_id,
    // An at-risk Lite site (riskHint.ts) stays one: the welcome pilot takes "first-touch" as proof of a new Lite install.
    source: previous.source ?? "first-touch",
  };
  await kv.put(key, JSON.stringify(record));
  return { acted: true, text: "insert hint: enabled" };
}
