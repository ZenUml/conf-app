// node --test .claude/skills/create-test-page/scripts/create-test-page.node-test.mjs
// Runs the real scripts against a stub of the Confluence v2 API (synthetic data only).
// The stub answers every other route with the 410 Confluence returns for the removed v1 content routes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const CREATE = fileURLToPath(new URL("./create-test-page.mjs", import.meta.url));
const CHECK = fileURLToPath(new URL("./check-snapshot-attachments.mjs", import.meta.url));
const SEQUENCE_TYPE = "ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence";
const GRAPH_TYPE = "ac:com.zenuml.confluence-addon-lite:zenuml-content-graph";

// Loaded with --import, so it replaces fetch before the script under test runs.
const STUB = `
import { appendFileSync } from "node:fs";
const options = JSON.parse(process.env.STUB_OPTIONS);
const contents = new Map();
let page = { id: "100", title: "Snapshot page", spaceId: "42", version: { number: 2 }, adf: options.adf };
let nextId = 200;
const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
const pageJson = () => ({ id: page.id, title: options.storedTitle ?? page.title, spaceId: page.spaceId, version: page.version,
  body: page.adf && { atlas_doc_format: { representation: "atlas_doc_format", value: page.adf } },
  _links: { webui: "/spaces/SD/pages/100/x", base: "https://lite-stg.atlassian.net/wiki" } });
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input);
  const method = init.method || "GET";
  const body = init.body ? JSON.parse(init.body) : undefined;
  appendFileSync(process.env.STUB_LOG, JSON.stringify({ method, path: url.pathname, query: url.search, body }) + "\\n");
  const route = method + " " + url.pathname.replace("/wiki/api/v2", "");
  if (!url.pathname.startsWith("/wiki/api/v2/")) return reply(410, { message: "This deprecated endpoint has been removed." });
  if (route === "GET /spaces") return reply(200, { results: options.noSpace ? [] : [{ id: "42", key: url.searchParams.get("keys") }] });
  if (route === "POST /pages") { page = { ...page, title: body.title, spaceId: body.spaceId, version: { number: 1 } }; return reply(200, pageJson()); }
  if (route === "POST /custom-content") {
    if (options.failCustomContentAt === contents.size + 1) return reply(403, { errors: [{ title: "synthetic refusal" }] });
    const id = String(nextId++);
    contents.set(id, { id, type: body.type, title: body.title, pageId: body.pageId, value: body.body.value });
    return reply(200, { id });
  }
  if (route === "PUT /pages/100") { page = { ...page, title: body.title, version: body.version, adf: body.body.value }; return reply(200, pageJson()); }
  if (route === "GET /pages/100") return reply(200, pageJson());
  if (route === "GET /pages/100/attachments") return reply(200, options.attachmentPages[Number(url.searchParams.get("cursor") || 0)]);
  const found = route.match(/^(GET|DELETE) \\/custom-content\\/(\\d+)$/);
  if (found?.[1] === "GET") { const { value, ...rest } = contents.get(found[2]); return reply(200, { ...rest, body: { raw: { representation: "raw", value: options.storedBody ?? value } } }); }
  if (method === "DELETE") return reply(204);
  return reply(404, { message: "unexpected route " + route });
};
`;

function run(script, args, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "create-test-page-"));
  try {
    const stub = join(dir, "stub.mjs");
    const log = join(dir, "requests.jsonl");
    writeFileSync(stub, STUB);
    writeFileSync(log, "");
    writeFileSync(join(dir, "seq.zenuml"), "A->B: hello");
    writeFileSync(join(dir, "graph.xml"), "<mxGraphModel/>");
    const result = spawnSync(process.execPath, ["--import", pathToFileURL(stub).href, script, ...args.map((a) => a.replace("$DIR", dir))], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, FORGE_EMAIL: "robot@example.com", FORGE_API_TOKEN: "synthetic", STUB_LOG: log, STUB_OPTIONS: JSON.stringify(options) },
    });
    const requests = readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    return { ...result, requests, calls: requests.map((r) => `${r.method} ${r.path}${r.query}`) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const createArgs = ["--app", "lite", "--environment", "staging", "--site", "lite-stg", "--space", "SD", "--title", "Synthetic page",
  "--macro", "sequence:$DIR/seq.zenuml", "--macro", "graph:$DIR/graph.xml"];

test("creates, updates and reads back the page through the v2 API only", () => {
  const { status, stdout, stderr, requests, calls } = run(CREATE, [...createArgs, "--parent", "77"]);
  assert.equal(status, 0, stderr);
  assert.deepEqual(calls, [
    "GET /wiki/api/v2/spaces?keys=SD",
    "POST /wiki/api/v2/pages",
    "POST /wiki/api/v2/custom-content",
    "POST /wiki/api/v2/custom-content",
    "PUT /wiki/api/v2/pages/100",
    "GET /wiki/api/v2/pages/100?body-format=atlas_doc_format",
    "GET /wiki/api/v2/custom-content/200?body-format=raw",
    "GET /wiki/api/v2/custom-content/201?body-format=raw",
  ]);
  const [, createPage, sequence, graph, update] = requests.map((r) => r.body);
  assert.deepEqual(createPage, {
    spaceId: "42", status: "current", title: "Synthetic page", parentId: "77",
    body: { representation: "storage", value: "<p>Auto-created test page.</p>" },
  });
  assert.deepEqual(sequence, {
    type: SEQUENCE_TYPE, status: "current", pageId: "100", title: "sequence test content",
    body: { representation: "raw", value: JSON.stringify({ diagramType: "sequence", code: "A->B: hello" }) },
  });
  assert.deepEqual(graph, {
    type: GRAPH_TYPE, status: "current", pageId: "100", title: "graph test content",
    body: { representation: "raw", value: JSON.stringify({ diagramType: "graph", graphXml: "<mxGraphModel/>" }) },
  });
  assert.deepEqual({ ...update, body: update.body.representation }, {
    id: "100", status: "current", title: "Synthetic page", version: { number: 2 }, body: "atlas_doc_format",
  });
  const extensions = JSON.parse(update.body.value).content.filter((n) => n.type === "extension");
  assert.deepEqual(extensions.map((n) => n.attrs.parameters.guestParams["custom-content-id"]), ["200", "201"]);
  assert.equal(stdout, "https://lite-stg.atlassian.net/wiki/spaces/SD/pages/100/x\npageId=100 customContentIds=200,201\n");
});

test("stops before any write when the space key is not visible", () => {
  const { status, stderr, calls } = run(CREATE, createArgs, { noSpace: true });
  assert.equal(status, 1);
  assert.match(stderr, /Space 'SD' not found/);
  assert.deepEqual(calls, ["GET /wiki/api/v2/spaces?keys=SD"]);
});

test("deletes only what it created when a later request fails", () => {
  const { status, stderr, calls } = run(CREATE, createArgs, { failCustomContentAt: 2 });
  assert.equal(status, 1);
  assert.match(stderr, /HTTP 403 on POST \/api\/v2\/custom-content/);
  assert.deepEqual(calls.filter((c) => c.startsWith("DELETE")), ["DELETE /wiki/api/v2/custom-content/200", "DELETE /wiki/api/v2/pages/100"]);
});

test("fails verification when the stored title or macro content differs", () => {
  const title = run(CREATE, createArgs, { storedTitle: "Another title" });
  assert.equal(title.status, 1);
  assert.match(title.stderr, /title mismatch/);
  const content = run(CREATE, createArgs, { storedBody: JSON.stringify({ diagramType: "sequence", code: "other" }) });
  assert.equal(content.status, 1);
  assert.match(content.stderr, /custom content 200 body mismatch/);
});

test("snapshot check reads the page and every attachment page through the v2 API", () => {
  const extension = (id) => ({ type: "extension", attrs: { extensionKey: "app/env/static/zenuml-graph-macro-lite", parameters: { guestParams: { customContentId: id } } } });
  const { status, stdout, stderr, calls } = run(CHECK, ["--site", "lite-stg", "--page", "100"], {
    adf: JSON.stringify({ content: [extension("200"), extension("201")] }),
    attachmentPages: [
      { results: [{ title: "zenuml-200.png" }], _links: { next: "/wiki/api/v2/pages/100/attachments?limit=250&cursor=1" } },
      { results: [{ title: "zenuml-201.png" }], _links: {} },
    ],
  });
  assert.equal(status, 0, stderr);
  assert.deepEqual(calls, [
    "GET /wiki/api/v2/pages/100?body-format=atlas_doc_format",
    "GET /wiki/api/v2/pages/100/attachments?limit=250",
    "GET /wiki/api/v2/pages/100/attachments?limit=250&cursor=1",
  ]);
  assert.match(stdout, /attached=2\/2/);
});
