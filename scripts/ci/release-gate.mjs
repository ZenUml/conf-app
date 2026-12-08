#!/usr/bin/env node
// Release gate: run before anything that publishes a release or deploys render MCP to production.
//
//   node scripts/ci/release-gate.mjs <diagramly|lite|full|asyncapi|render> [--no-log]
//
// 1. Lock: refuses while a `Release` workflow run, or a dispatched `Render MCP Worker` run (the only
//    way to reach render production), is queued or running anywhere, and names it and who started it.
// 2. Hold: refuses while RELEASE_HOLD holds the target (scripts/ci/release-hold.mjs).
// 3. Prints the release log summary (scripts/ci/release-log.mjs show) unless --no-log. A log read
//    failure is a warning, never a block.
// Exit 0 clear, 1 blocked. Both workflows also serialize on a concurrency group and re-check the hold,
// so two publishers that pass this gate at the same moment still deploy one after the other.
import { pathToFileURL } from "node:url";
import { REPO, TARGETS, ghJson } from "./release-github.mjs";
import { VARIABLE, evaluateHold, readHold } from "./release-hold.mjs";
import { main as logMain } from "./release-log.mjs";

export const WATCHED = [
  { workflow: "release.yml", label: "Release", query: "per_page=30" },
  // Pushes and PRs deploy only the preview; production is workflow_dispatch from main. A dispatched
  // preview also holds the lock: the run list does not say which target was chosen.
  { workflow: "render-mcp-deploy.yml", label: "Render MCP Worker (dispatch)", query: "event=workflow_dispatch&per_page=30" },
];

const ACTIVE = new Set(["queued", "in_progress", "waiting", "pending", "requested", "action_required"]);

// Pure. Active runs of one workflow listing, as messages.
export function activeRuns(listing, label) {
  return (listing?.workflow_runs ?? [])
    .filter((run) => ACTIVE.has(run.status))
    .map((run) => {
      const who = run.triggering_actor?.login || run.actor?.login || "unknown";
      return `${label} run ${run.id} "${run.display_title}" is ${run.status}, started by ${who} at ${run.created_at}: ${run.html_url}`;
    });
}

export function checkLock() {
  const busy = [];
  for (const { workflow, label, query } of WATCHED) {
    busy.push(...activeRuns(ghJson(["api", `repos/${REPO}/actions/workflows/${workflow}/runs?${query}`]), label));
  }
  return busy;
}

export async function main(args, env = process.env, out = console.log, err = console.error) {
  const target = String(args[0] ?? "").toLowerCase();
  if (!TARGETS.includes(target)) {
    err(`usage: release-gate.mjs <${TARGETS.join("|")}> [--no-log]`);
    return 2;
  }
  let blocked = false;

  try {
    const busy = checkLock();
    if (busy.length) {
      blocked = true;
      out("BLOCK: another production release is in flight; wait for it to finish, then run this again.");
      for (const line of busy) out(`  ${line}`);
    } else {
      out("OK: no Release or render production run is queued or running");
    }
  } catch (error) {
    blocked = true;
    out(`BLOCK: could not list release runs (${String(error.stderr || error.message).trim()})`);
  }

  try {
    const hold = evaluateHold(readHold(), target);
    if (hold.blocks) blocked = true;
    out(hold.blocks ? `BLOCK: ${hold.message}` : `OK: ${hold.message}`);
  } catch (error) {
    blocked = true;
    out(`BLOCK: could not read ${VARIABLE} (${String(error.stderr || error.message).trim()}); a release must prove there is no hold`);
  }

  if (!args.includes("--no-log")) {
    try {
      await logMain(["show"], env, out, err);
    } catch (error) {
      err(`WARN: could not read the release log (${String(error.stderr || error.message).trim()})`);
    }
  }
  return blocked ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
