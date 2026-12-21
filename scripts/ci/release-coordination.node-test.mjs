// Release coordination: hold (release-hold.mjs), lock (release-gate.mjs) and log (release-log.mjs).
// Run: node --test scripts/ci/release-coordination.node-test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { withFakeGh } from "./fake-gh.mjs";
import { buildHold, evaluateHold, main as holdMain, parseUntil } from "./release-hold.mjs";
import { activeRuns, main as gateMain } from "./release-gate.mjs";
import {
  currentProduction,
  formatEntry,
  formatNote,
  formatShow,
  parseEntries,
  previousPublishedTag,
  prNumbers,
  publisherFromBody,
} from "./release-log.mjs";

const NOW = new Date("2026-12-07T12:00:00Z");
const hold = (fields) => JSON.stringify({ reason: "#1451 under review", set_by: "owner on mac", ...fields });
const capture = () => {
  const lines = [];
  return { lines, out: (line) => lines.push(line), text: () => lines.join("\n") };
};
const NOT_FOUND = { stderr: "gh: Not Found (HTTP 404)", exitCode: 1 };

// ── hold ─────────────────────────────────────────────────────────────

test("hold: unset or empty holds nothing", () => {
  for (const raw of [undefined, "", "  "]) assert.equal(evaluateHold(raw, "lite", NOW).state, "none");
});

test("hold: no scope and scope all hold every target", () => {
  for (const raw of [hold({}), hold({ scope: "all" })]) {
    for (const target of ["diagramly", "lite", "full", "asyncapi", "render"]) {
      const result = evaluateHold(raw, target, NOW);
      assert.equal(result.state, "active", `${raw} ${target}`);
      assert.equal(result.blocks, true);
    }
  }
  const message = evaluateHold(hold({}), "lite", NOW).message;
  assert.match(message, /#1451 under review/);
  assert.match(message, /owner on mac/);
  assert.match(message, /until cleared/);
});

test("hold: scope holds only the named targets (comma list or array)", () => {
  for (const scope of ["full,render", ["full", "render"], " Full , RENDER "]) {
    const raw = hold({ scope });
    assert.equal(evaluateHold(raw, "full", NOW).blocks, true);
    assert.equal(evaluateHold(raw, "render", NOW).blocks, true);
    const lite = evaluateHold(raw, "lite", NOW);
    assert.equal(lite.state, "out-of-scope");
    assert.equal(lite.blocks, false);
  }
});

test("hold: a future until holds, a past until is expired and holds nothing", () => {
  const active = evaluateHold(hold({ until: "2026-12-08T00:00:00Z" }), "lite", NOW);
  assert.equal(active.state, "active");
  assert.match(active.message, /until 2026-12-08T00:00:00Z/);
  const expired = evaluateHold(hold({ until: "2026-12-07T11:59:59Z" }), "lite", NOW);
  assert.equal(expired.state, "expired");
  assert.equal(expired.blocks, false);
  assert.match(expired.message, /clear it/);
  assert.equal(evaluateHold(hold({ until: "2026-12-07T12:00:00Z" }), "lite", NOW).state, "expired");
});

test("hold: unreadable values hold every target (fail closed)", () => {
  for (const raw of ["not json", "[1]", '"text"', hold({ until: "tomorrow-ish" })]) {
    const result = evaluateHold(raw, "diagramly", NOW);
    assert.equal(result.state, "invalid", raw);
    assert.equal(result.blocks, true);
  }
});

test("hold: --until takes <n>h, <n>d or an ISO time", () => {
  assert.equal(parseUntil("8h", NOW), "2026-12-07T20:00:00.000Z");
  assert.equal(parseUntil("2d", NOW), "2026-12-09T12:00:00.000Z");
  assert.equal(parseUntil("2026-12-08T09:00:00+08:00", NOW), "2026-12-08T01:00:00.000Z");
  assert.throws(() => parseUntil("soon", NOW), /not an ISO time/);
});

test("hold: set needs a reason and known scope tokens", () => {
  const built = buildHold({ reason: " wait for #1451 ", scope: "lite,full", until: "8h", by: "owner on mac", now: NOW });
  assert.deepEqual(built, {
    reason: "wait for #1451",
    set_by: "owner on mac",
    set_at: "2026-12-07T12:00:00.000Z",
    scope: "lite,full",
    until: "2026-12-07T20:00:00.000Z",
  });
  assert.equal(buildHold({ reason: "x", by: "b", now: NOW }).scope, "all");
  assert.throws(() => buildHold({ reason: "", by: "b" }), /--reason/);
  assert.throws(() => buildHold({ reason: "x", scope: "lite,prod", by: "b" }), /unknown scope prod/);
});

test("hold check --from-env: exit 1 with the reason when held, 0 otherwise", async () => {
  const held = capture();
  assert.equal(await holdMain(["check", "lite", "--from-env"], { RELEASE_HOLD: hold({ scope: "lite" }) }, held.out), 1);
  assert.match(held.text(), /^BLOCK: RELEASE HOLD on lite until cleared, set by owner on mac: #1451 under review/);
  const other = capture();
  assert.equal(await holdMain(["check", "render", "--from-env"], { RELEASE_HOLD: hold({ scope: "lite" }) }, other.out), 0);
  const unset = capture();
  assert.equal(await holdMain(["check", "full", "--from-env"], {}, unset.out), 0);
  assert.match(unset.text(), /^OK: no release hold/);
  assert.equal(await holdMain(["check", "prod", "--from-env"], {}, () => {}, () => {}), 2);
});

test("hold check reads the repository variable; missing is no hold, an API error holds", async () => {
  await withFakeGh({ "actions/variables/RELEASE_HOLD": NOT_FOUND }, async () => {
    const result = capture();
    assert.equal(await holdMain(["check", "lite"], {}, result.out), 0);
  });
  await withFakeGh({ "actions/variables/RELEASE_HOLD": JSON.stringify({ name: "RELEASE_HOLD", value: hold({}) }) }, async () => {
    const result = capture();
    assert.equal(await holdMain(["check", "lite"], {}, result.out), 1);
    assert.match(result.text(), /#1451 under review/);
  });
  await withFakeGh({ "actions/variables/RELEASE_HOLD": { stderr: "HTTP 403: Resource not accessible", exitCode: 1 } }, async () => {
    const result = capture();
    assert.equal(await holdMain(["check", "lite"], {}, result.out), 1);
    assert.match(result.text(), /could not read RELEASE_HOLD/);
  });
});

// ── lock (gate) ──────────────────────────────────────────────────────

const run = (fields) => ({
  id: 1,
  display_title: "v2026.12.071954-lite",
  status: "completed",
  created_at: "2026-12-07T10:29:09Z",
  html_url: "https://github.com/ZenUml/conf-app/actions/runs/1",
  actor: { login: "machine-a" },
  triggering_actor: { login: "machine-a" },
  ...fields,
});

test("lock: only queued or running runs count, named with who started them", () => {
  const listing = {
    workflow_runs: [
      run({ id: 3, status: "in_progress", triggering_actor: { login: "other-machine" } }),
      run({ id: 2, status: "queued", triggering_actor: null, actor: { login: "owner" } }),
      run({ id: 1, status: "completed" }),
    ],
  };
  const busy = activeRuns(listing, "Release");
  assert.equal(busy.length, 2);
  assert.match(busy[0], /Release run 3 "v2026.12.071954-lite" is in_progress, started by other-machine/);
  assert.match(busy[1], /run 2 .* is queued, started by owner/);
  assert.deepEqual(activeRuns({ workflow_runs: [] }, "Release"), []);
});

const quietRuns = JSON.stringify({ workflow_runs: [run({})] });

test("gate: blocks while a Release run is in flight", async () => {
  await withFakeGh(
    {
      "workflows/release.yml/runs": JSON.stringify({ workflow_runs: [run({ status: "in_progress", triggering_actor: { login: "other-machine" } })] }),
      "workflows/render-mcp-deploy.yml/runs": quietRuns,
      "actions/variables/RELEASE_HOLD": NOT_FOUND,
    },
    async () => {
      const result = capture();
      assert.equal(await gateMain(["full", "--no-log"], {}, result.out), 1);
      assert.match(result.text(), /BLOCK: another production release is in flight/);
      assert.match(result.text(), /started by other-machine/);
    },
  );
});

test("gate: blocks while a dispatched render deploy is in flight", async () => {
  await withFakeGh(
    {
      "workflows/release.yml/runs": quietRuns,
      "workflows/render-mcp-deploy.yml/runs?event=workflow_dispatch": JSON.stringify({
        workflow_runs: [run({ status: "waiting", display_title: "Render MCP Worker" })],
      }),
      "actions/variables/RELEASE_HOLD": NOT_FOUND,
    },
    async () => {
      const result = capture();
      assert.equal(await gateMain(["render", "--no-log"], {}, result.out), 1);
      assert.match(result.text(), /Render MCP Worker \(dispatch\) run 1/);
    },
  );
});

test("gate: blocks on a hold for the target, passes when idle and unheld", async () => {
  const routes = (value) => ({
    "workflows/release.yml/runs": quietRuns,
    "workflows/render-mcp-deploy.yml/runs": quietRuns,
    "actions/variables/RELEASE_HOLD": value,
  });
  await withFakeGh(routes(JSON.stringify({ value: hold({ scope: "full" }) })), async () => {
    const held = capture();
    assert.equal(await gateMain(["full", "--no-log"], {}, held.out), 1);
    assert.match(held.text(), /BLOCK: RELEASE HOLD on full/);
    const lite = capture();
    assert.equal(await gateMain(["lite", "--no-log"], {}, lite.out), 0);
  });
  await withFakeGh(routes(NOT_FOUND), async () => {
    const result = capture();
    assert.equal(await gateMain(["diagramly", "--no-log"], {}, result.out), 0);
    assert.match(result.text(), /OK: no Release or render production run/);
  });
});

test("gate: a failed run listing blocks", async () => {
  await withFakeGh({ "actions/variables/RELEASE_HOLD": NOT_FOUND }, async () => {
    const result = capture();
    assert.equal(await gateMain(["lite", "--no-log"], {}, result.out), 1);
    assert.match(result.text(), /BLOCK: could not list release runs/);
  });
});

// ── log ──────────────────────────────────────────────────────────────

const releases = [
  { tag_name: "v2026.12.072143-lite", draft: true, published_at: null },
  { tag_name: "v2026.12.072143-diagramly", draft: false, published_at: "2026-12-07T11:58:13Z" },
  { tag_name: "v2026.12.071954-lite", draft: false, published_at: "2026-12-07T10:29:07Z" },
  { tag_name: "v2026.12.071954-diagramly", draft: false, published_at: "2026-12-07T09:51:00Z" },
  { tag_name: "v2026.12.061816-full", draft: false, published_at: "2026-12-07T00:34:15Z" },
  { tag_name: "v2026.12.061816-lite", draft: false, published_at: "2026-12-06T12:00:00Z" },
];

test("log: PR numbers from squash and merge commit subjects, deduplicated and sorted", () => {
  assert.deepEqual(
    prNumbers([
      "fix(agent-link): refusals (#1477)\n\nbody mentions (#9999)",
      "Merge pull request #1480 from ZenUml/branch",
      "build(mermaid): upgrade (#1479)",
      "feat: no PR here",
      "fix: again (#1477)",
    ]),
    [1477, 1479, 1480],
  );
});

test("log: previous release of the same variant, and production per variant", () => {
  assert.equal(previousPublishedTag(releases, "lite", "v2026.12.071954-lite"), "v2026.12.061816-lite");
  assert.equal(previousPublishedTag(releases, "diagramly", "v2026.12.072143-diagramly"), "v2026.12.071954-diagramly");
  assert.equal(previousPublishedTag(releases, "full", "v2026.12.061816-full"), null);
  assert.deepEqual(currentProduction(releases), {
    diagramly: { tag: "v2026.12.072143-diagramly", published_at: "2026-12-07T11:58:13Z" },
    lite: { tag: "v2026.12.071954-lite", published_at: "2026-12-07T10:29:07Z" },
    full: { tag: "v2026.12.061816-full", published_at: "2026-12-07T00:34:15Z" },
    asyncapi: null,
  });
});

test("log: publisher comes from release.sh's body line, else the workflow actor", () => {
  assert.equal(publisherFromBody("notes\n\nPublished from: whimet on mac-a\n", "whimet"), "whimet on mac-a (release.sh)");
  assert.equal(publisherFromBody("notes only", "MrCoder"), "@MrCoder, outside release.sh");
  assert.equal(publisherFromBody(undefined, undefined), "unknown");
});

const entry = {
  variant: "lite",
  tag: "v2026.12.071954-lite",
  sha: "0693ba458aaaabbbbccccddddeeeeffff0000111",
  publishedAt: "2026-12-07T10:29:07Z",
  publisher: "whimet on mac-a (release.sh)",
  previous: "v2026.12.061816-lite",
  prs: [1477, 1479],
  deploy: "success, cron worker success",
  smoke: "success, icons success",
  runUrl: "https://github.com/ZenUml/conf-app/actions/runs/47800607176",
  repo: "ZenUml/conf-app",
};

test("log: an entry names who, variant and tag, commit, PRs since the previous release, UTC time and verification", () => {
  const body = formatEntry(entry);
  assert.match(body, /^### lite · v2026\.12\.071954-lite$/m);
  assert.match(body, /^- Published: 2026-12-07 10:29:07 UTC$/m);
  assert.match(body, /^- By: whimet on mac-a \(release\.sh\)$/m);
  assert.match(body, /releases\/tag\/v2026\.12\.071954-lite/);
  assert.match(body, /\[`0693ba458aaa`\]\(https:\/\/github\.com\/ZenUml\/conf-app\/commit\/0693ba458aaaabbbbccccddddeeeeffff0000111\)/);
  assert.match(body, /^- Since `v2026\.12\.061816-lite`: #1477, #1479$/m);
  assert.match(body, /^- Verification: deploy success, cron worker success, smoke success, icons success — \[run\]\(https:\/\/github\.com\/ZenUml\/conf-app\/actions\/runs\/47800607176\)/m);
  assert.match(formatEntry({ ...entry, prs: [] }), /: no PRs$/m);
  assert.match(formatEntry({ ...entry, previous: null }), /no previous release recorded/);
  assert.doesNotMatch(formatEntry({ ...entry, variant: "render", tag: "0693ba458aaa" }), /releases\/tag/);
});

test("log: entries read back from comments in order; unmarked comments are skipped", () => {
  const comments = [
    { body: "hand-written comment", html_url: "u0", created_at: "2026-12-07T09:00:00Z" },
    { body: formatEntry(entry), html_url: "u1", created_at: "2026-12-07T10:40:00Z" },
    { body: formatNote("v2026.12.071954-lite Spot check: PASS — ok", NOW), html_url: "u2", created_at: "2026-12-07T12:00:00Z" },
    { body: "<!-- release-log {broken -->", html_url: "u3" },
  ];
  const entries = parseEntries(comments);
  assert.equal(entries.length, 2);
  assert.deepEqual(
    { ...entries[0], url: undefined, created_at: undefined },
    {
      kind: "release",
      variant: "lite",
      tag: "v2026.12.071954-lite",
      sha: entry.sha,
      published_at: entry.publishedAt,
      publisher: entry.publisher,
      previous: entry.previous,
      prs: [1477, 1479],
      url: undefined,
      created_at: undefined,
    },
  );
  assert.equal(entries[1].kind, "note");
  assert.equal(entries[1].text, "v2026.12.071954-lite Spot check: PASS — ok");
});

test("log: show lists production per variant with age, the last render deploy and recent entries", () => {
  const entries = parseEntries([
    { body: formatEntry(entry) },
    { body: formatEntry({ ...entry, variant: "render", tag: "0693ba458aaa", publishedAt: "2026-12-07T08:00:00Z" }) },
    { body: formatNote("Release hold set on `full` by owner on mac: #1451", NOW) },
  ]);
  const text = formatShow({ production: currentProduction(releases), entries, issueUrl: "https://github.com/ZenUml/conf-app/issues/1", limit: 2, now: NOW });
  assert.match(text, /lite {7}v2026\.12\.071954-lite {2}published 2026-12-07 10:29:07 UTC \(1\.5h ago\)/);
  assert.match(text, /asyncapi {3}none published/);
  assert.match(text, /render {5}0693ba458aaa {2}deployed 2026-12-07 08:00:00 UTC \(4\.0h ago\)/);
  assert.match(text, /Release log \(https:\/\/github\.com\/ZenUml\/conf-app\/issues\/1\), last 2:/);
  assert.doesNotMatch(text, /lite {2}v2026\.12\.071954-lite {2}by/);
  assert.match(text, /render {2}0693ba458aaa {2}by whimet on mac-a/);
  assert.match(text, /note {2}Release hold set on `full`/);
});

// ── workflows ────────────────────────────────────────────────────────

const workflow = (name) => yaml.load(readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8"));

test("workflow: Release runs one at a time, queues instead of cancelling, and checks the hold before deploying", () => {
  const release = workflow("release.yml");
  assert.deepEqual(release.concurrency, { group: "production-release", "cancel-in-progress": false });
  assert.match(JSON.stringify(release.jobs.hold.steps), /release-hold\.mjs check \\"\$VARIANT\\" --from-env/);
  assert.equal(release.jobs.hold.steps.find((s) => s.env?.RELEASE_HOLD)?.env.RELEASE_HOLD, "${{ vars.RELEASE_HOLD }}");
  // Every job that changes production waits for the hold check.
  assert.equal(release.jobs.release.needs, "hold");
  // The release job also migrates the shared D1 before deploying Pages.
  assert.equal(release.jobs["deploy-cron-worker"].needs, "release");
  assert.match(JSON.stringify(release.jobs["release-log"].steps), /release-log\.mjs append/);
});

test("workflow: render production deploys one at a time and checks the hold first", () => {
  const render = workflow("render-mcp-deploy.yml");
  const deploy = render.jobs.deploy;
  assert.equal(deploy.concurrency.group, "render-mcp-${{ needs.select.outputs.target }}");
  assert.equal(deploy.concurrency["cancel-in-progress"], false);
  const holdIndex = deploy.steps.findIndex((s) => /release-hold\.mjs check render --from-env/.test(s.run ?? ""));
  const firstWrite = deploy.steps.findIndex((s) => /wrangler (d1 migrations apply|versions upload|deploy)/.test(s.run ?? ""));
  assert.ok(holdIndex >= 0 && holdIndex < firstWrite, "hold check runs before the first production write");
  assert.equal(deploy.steps[holdIndex].if, "env.TARGET == 'production'");
  assert.match(render.jobs["release-log"].if, /target == 'production'/);
});
