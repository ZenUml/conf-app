import { readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { withFakeGh } from "./fake-gh.mjs";

const cwd = fileURLToPath(new URL("../../.claude/skills/release-app/scripts/", import.meta.url));
const run = (cmd) => spawnSync("bash", ["-euo", "pipefail", "-c", cmd],
  { cwd, encoding: "utf8", env: { ...process.env, RELEASE_HISTORY_SETTLE_MS: "0" } });
const previous = "repo=example/app; source ./gh-rest.sh; rest_latest_published_tag full";
const select = "bash select-draft.sh full";
const release = (id, tag_name, published_at = null) => ({
  id, tag_name, draft: !published_at, published_at,
  created_at: "2026-12-01T00:00:00Z", target_commitish: "a".repeat(40),
});
const old = release(1, "v1-full", "2026-12-02T00:00:00Z");
const live = release(2, "v2-full", "2026-12-03T00:00:00Z");
const draft = { ...release(3, "v3-full"), created_at: "2026-12-04T00:00:00Z" };
const lite = release(4, "v3-lite", "2026-12-05T00:00:00Z");
const first = [draft, old, lite, ...Array.from({ length: 97 }, (_, i) => release(i + 5, 'other-' + i))];
const next = '<https://api.github.com/repositories/1/releases?per_page=100&page=2>; rel="next"';
const last = next.replace('"next"', '"last"');
const prev = next.replace('page=2', 'page=1').replace('"next"', '"prev"');
const page = (items, link) => 'HTTP/2.0 200 OK\r\nLink: ' + link + '\r\n\r\n' + JSON.stringify(items);

// Replay the same records through the old merged response and the per-page API.
function routes(a = first, b = [live], link = next + ", " + last) {
  return {
    "--paginate": JSON.stringify([...a, ...b]),
    "per_page=1&page=1": page([draft], (next + ", " + last.replace("page=2", "page=101")).replaceAll("per_page=100", "per_page=1")),
    "&page=1": page(a, link),
    "&page=2": page(b, prev),
  };
}

test("previous uses publication time even if a stale release appears first", () =>
  withFakeGh(routes(), () => {
    const r = run(previous);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), "v2-full");
    assert.match(run(select).stdout, /SELECT: v3-full/);
  }));

for (const [reason, data] of [
  ["short non-final page", routes(first.slice(1))],
  ["missing pagination on a full first page", routes(first, [live], "")],
  ["missing next link", routes(first, [live], last)],
  ["duplicate release", routes(first, [old])],
  ["short history despite valid links", { ...routes(), "per_page=1&page=1": page([draft], last.replace("page=2", "page=102")) }],
  ["empty last page", routes(first, [])],
  ["no publication time", routes(first, [{ ...live, published_at: null }])],
]) {
  for (const cmd of [previous, select]) {
    test((cmd === select ? "selection" : "previous") + " stops on " + reason, () =>
      withFakeGh(data, () => {
        const r = run(cmd);
        assert.notEqual(r.status, 0, r.stdout);
        assert.match(r.stderr, /BLOCK/);
        assert.doesNotMatch(r.stdout, /SELECT:|v1-full/);
      }));
  }
}

test("HTTP 422 stops after bounded attempts without emitting partial history", () =>
  withFakeGh({ "--paginate": { stdout: JSON.stringify(first), stderr: "HTTP 422", exitCode: 1 },
    "&page=1": page(first, next + ", " + last),
    "&page=2": { stderr: "HTTP 422", exitCode: 1 } }, () => {
    const r = run(previous);
    assert.notEqual(r.status, 0);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /BLOCK.*page 2.*3 attempts.*422/);
  }));

test("one 422 retries only the affected page and recovers the live tag", () =>
  withFakeGh(routes(), () => {
    const file = process.env.PATH.split(":")[0] + "/gh";
    const script = readFileSync(file, "utf8");
    writeFileSync(file, script.replace('case "$*" in', `
echo "$*" >> "$0.calls"
case "$*" in
  *--paginate*|*"&page=2"*)
    if [ ! -f "$0.failed" ]; then touch "$0.failed"; echo "HTTP 422" >&2; exit 1; fi ;;
esac
case "$*" in`));
    const r = run(previous);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), "v2-full");
    assert.deepEqual(readFileSync(file + ".calls", "utf8").match(/&page=\d+/g), ["&page=1", "&page=2", "&page=2", "&page=1"]);
  }));

// The list moves while it is read when a build creates drafts. Serve the given
// routes to the first read of the whole list, and `settled` to every later one.
function movingList(during, settled, body) {
  return withFakeGh(settled, () => withFakeGh(during, () => {
    const [first, later] = process.env.PATH.split(":").map((dir) => dir + "/gh");
    const script = readFileSync(first, "utf8").replace('case "$*" in', `
echo "$*" >> "$0.calls"
case "$*" in *"per_page=100&page=1") echo x >> "$0.reads" ;; esac
if [ "$(wc -l < "$0.reads")" -gt 1 ]; then exec "${later}" "$@"; fi
case "$*" in`);
    writeFileSync(first, script);
    const calls = () => readFileSync(first + ".calls", "utf8").trim().split("\n");
    return body(calls);
  }));
}
const fullReads = (calls) => calls.filter((c) => c.endsWith("per_page=100&page=1")).length;
const readOnly = (calls) => calls.every((c) => /^api --include repos\/[^/]+\/[^/]+\/releases\?per_page=\d+&page=\d+$/.test(c));

const recordCount = (n) => page([draft], last.replace("page=2", "page=" + n).replaceAll("per_page=100", "per_page=1"));
for (const [reason, during] of [
  // A draft created after page 1 pushes its last record onto page 2.
  ["a release was added", routes(first, [first.at(-1), live])],
  // Page 1 was read before the list grew by a page.
  ["the page count changed", { ...routes(), "&page=2": page(first, prev + ", " + next.replace("page=2", "page=3")) }],
  ["the total changed", { ...routes(), "per_page=1&page=1": recordCount(102) }],
  ["the last page emptied", routes(first, [])],
]) {
  for (const [cmd, expected] of [[previous, /^v2-full$/m], [select, /SELECT: v3-full/]]) {
    test((cmd === select ? "selection" : "previous") + " reads the list again when " + reason, () =>
      movingList(during, routes(), (calls) => {
        const r = run(cmd);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(r.stdout, expected);
        assert.match(r.stderr, /reading the whole list once more/);
        assert.equal(fullReads(calls()), 2);
        assert.ok(readOnly(calls()), calls().join("\n"));
      }));
  }
}

test("a duplicate that persists blocks after the second read", () =>
  movingList(routes(first, [old]), routes(first, [old]), (calls) => {
    const r = run(previous);
    assert.notEqual(r.status, 0);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /BLOCK: release history page 2 duplicate release/);
    assert.equal(fullReads(calls()), 2);
    assert.ok(readOnly(calls()), calls().join("\n"));
  }));

test("an invalid record blocks without a second read", () =>
  movingList(routes(first, [{ ...live, published_at: null }]), routes(), (calls) => {
    const r = run(previous);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /BLOCK: release history page 2 invalid release/);
    assert.equal(fullReads(calls()), 1);
  }));
