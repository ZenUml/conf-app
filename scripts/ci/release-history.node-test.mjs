import { readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { withFakeGh } from "./fake-gh.mjs";

const cwd = fileURLToPath(new URL("../../.claude/skills/release-app/scripts/", import.meta.url));
const run = (cmd) => spawnSync("bash", ["-euo", "pipefail", "-c", cmd], { cwd, encoding: "utf8" });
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
