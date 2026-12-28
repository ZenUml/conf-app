// node --test ink-display/cloud/   (no dependencies: the Durable Object storage is a Map)
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import worker, { BoardStore } from "./worker.js";

const READ = "read-token-for-tests-0123456789";
const UPLOAD = "upload-secret-for-tests-0123456789";
const png = (fill) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, fill, fill, fill]);
const FRESH = png(1);
const STALE = png(2);
const nowSeconds = () => Math.floor(Date.now() / 1000);

let env, data, reached;
beforeEach(() => {
  data = new Map();
  reached = 0;
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => void data.set(key, structuredClone(value)),
    delete: async (key) => data.delete(key),
  };
  const store = new BoardStore({ storage }, {});
  env = {
    READ_TOKEN: READ,
    UPLOAD_SECRET: UPLOAD,
    BOARD: { idFromName: (name) => name, get: () => ({ fetch: (url, init) => { reached++; return store.fetch(new Request(url, init)); } }) },
  };
});

const call = (path, init) => worker.fetch(new Request(`https://board.example${path}`, init), env);
const auth = (secret) => ({ authorization: `Bearer ${secret}` });
function publish({ secret = UPLOAD, renderedAt = nowSeconds(), fresh = FRESH, stale = STALE, headers } = {}) {
  return call("/publish", {
    method: "PUT",
    headers: headers ?? { ...auth(secret), "x-rendered-at": String(renderedAt), "x-fresh-length": String(fresh.length) },
    body: new Uint8Array([...fresh, ...stale]),
  });
}
const bytes = async (response) => new Uint8Array(await response.arrayBuffer());
const get = (suffix = "png", token = READ) => call(`/r/${token}.${suffix}`);

test("the tablet gets the published picture as an uncached PNG", async () => {
  assert.equal((await publish()).status, 204);
  const response = await get("png?b=83");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("content-length"), String(FRESH.length));
  assert.deepEqual(await bytes(response), FRESH);
});

test("a picture rendered more than 20 minutes ago is served with the stale banner", async () => {
  await publish({ renderedAt: nowSeconds() - 19 * 60 });
  assert.deepEqual(await bytes(await get()), FRESH);
  await publish({ renderedAt: nowSeconds() - 21 * 60 });
  assert.deepEqual(await bytes(await get()), STALE);
});

test("nothing published yet is an error, so the tablet keeps its picture", async () => {
  assert.equal((await get()).status, 503);
});

test("a wrong read token is refused and never reaches storage", async () => {
  await publish();
  reached = 0;
  for (const token of ["wrong", UPLOAD, READ.slice(0, -1), `${READ}x`, ""]) {
    for (const suffix of ["png", "full"]) assert.equal((await get(suffix, token)).status, 404, `${token}.${suffix}`);
  }
  assert.equal((await call(`/r/${READ}`)).status, 404);
  assert.equal(reached, 0);
});

test("upload, battery and force-full without the upload secret are refused", async () => {
  for (const headers of [{}, auth("wrong"), auth(READ), { authorization: UPLOAD }]) {
    assert.equal((await publish({ headers: { ...headers, "x-rendered-at": "1", "x-fresh-length": "11" } })).status, 401);
    assert.equal((await call("/battery", { headers })).status, 401);
    assert.equal((await call("/force-full", { method: "POST", headers })).status, 401);
  }
  assert.equal(reached, 0);
  assert.equal(data.size, 0);
});

test("unset or short secrets refuse everything", async () => {
  for (const value of [undefined, "", "short"]) {
    env.READ_TOKEN = env.UPLOAD_SECRET = value;
    assert.equal((await get("png", value ?? "undefined")).status, 404);
    assert.equal((await publish({ secret: value })).status, 401);
  }
});

test("a body that is not two PNGs is refused and the last picture stays", async () => {
  await publish();
  assert.equal((await publish({ fresh: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]) })).status, 400);
  assert.equal((await publish({ stale: new Uint8Array(0) })).status, 400);
  assert.equal((await publish({ headers: auth(UPLOAD) })).status, 400);
  assert.equal((await publish({ fresh: new Uint8Array([...png(1), ...new Uint8Array(1_100_000)]) })).status, 413);
  assert.deepEqual(await bytes(await get()), FRESH);
});

test("the battery the tablet sends is kept for the publisher", async () => {
  const battery = async () => (await call("/battery", { headers: auth(UPLOAD) })).json();
  assert.deepEqual(await battery(), {});
  await get("png?b=83"); // recorded even before the first publish
  const seen = await battery();
  assert.equal(seen.battery, 83);
  assert.ok(Math.abs(seen.at - nowSeconds()) < 5);
  for (const bad of ["101", "-1", "x", "", "8.5"]) await get(`png?b=${bad}`);
  assert.equal((await battery()).battery, 83);
});

test(".full answers 1 once after a forced refresh", async () => {
  const text = async () => (await get("full")).text();
  assert.equal(await text(), "0");
  assert.equal((await call("/force-full", { method: "POST", headers: auth(UPLOAD) })).status, 204);
  assert.equal(await text(), "1");
  assert.equal(await text(), "0");
});

test("board-id answers like the Mac server; other paths and methods are 404", async () => {
  assert.equal(await (await call("/board-id")).text(), "remarkable-board");
  assert.equal((await call("/")).status, 404);
  assert.equal((await call(`/r/${READ}.png`, { method: "PUT", headers: auth(UPLOAD) })).status, 404);
  assert.equal((await call("/publish")).status, 404);
});
