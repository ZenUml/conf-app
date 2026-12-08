#!/usr/bin/env node
// Release hold: the owner's "do not release yet", stored where every publisher reads it.
//
//   node scripts/ci/release-hold.mjs show
//   node scripts/ci/release-hold.mjs set --reason "<why>" [--scope all|lite,full|render] [--until <ISO time>|<n>h|<n>d] [--by <who>]
//   node scripts/ci/release-hold.mjs clear
//   node scripts/ci/release-hold.mjs check <diagramly|lite|full|asyncapi|render> [--from-env]
//
// The hold is the repository Actions variable RELEASE_HOLD, a JSON object
// {reason, set_by, set_at, until?, scope?}. A repository variable is readable and writable from any
// machine with `gh` and repository access, and the release workflows read it as `vars.RELEASE_HOLD`
// without a token, so a release published by hand is held too. No variable means no hold.
//
// `check` exits 0 when the target may be released and 1 when it is held. A hold that cannot be read
// or parsed holds every target: a release must prove there is no hold. An `until` in the past is
// expired and holds nothing (show says so; clear it). `--from-env` reads RELEASE_HOLD from the
// environment instead of the API (the workflows pass `vars.RELEASE_HOLD`; unset is empty).
import { pathToFileURL } from "node:url";
import { REPO, TARGETS, gh, ghJson, isNotFound, publisherIdentity } from "./release-github.mjs";
import { appendNote } from "./release-log.mjs";

export const VARIABLE = "RELEASE_HOLD";

// Scope tokens: "all" or targets, as a comma list or an array. Absent means all.
export function parseScope(scope) {
  if (scope === undefined || scope === null || scope === "") return ["all"];
  const tokens = (Array.isArray(scope) ? scope : String(scope).split(","))
    .map((token) => String(token).trim().toLowerCase())
    .filter(Boolean);
  return tokens.length ? tokens : ["all"];
}

// Pure. raw: the variable's value ("" or undefined when unset). Returns
// {state, blocks, message, hold} with state none | active | expired | out-of-scope | invalid.
export function evaluateHold(raw, target, now = new Date()) {
  const text = String(raw ?? "").trim();
  if (!text) return { state: "none", blocks: false, message: "no release hold" };
  let hold;
  try {
    hold = JSON.parse(text);
  } catch {
    return { state: "invalid", blocks: true, message: `${VARIABLE} is not JSON (${text.slice(0, 80)}); fix or clear it` };
  }
  if (!hold || typeof hold !== "object" || Array.isArray(hold)) {
    return { state: "invalid", blocks: true, message: `${VARIABLE} is not a JSON object; fix or clear it` };
  }
  const scope = parseScope(hold.scope);
  const who = hold.set_by ? ` by ${hold.set_by}` : "";
  const when = hold.set_at ? ` at ${hold.set_at}` : "";
  const reason = hold.reason || "(no reason given)";
  if (hold.until !== undefined && hold.until !== null && hold.until !== "") {
    const until = Date.parse(hold.until);
    if (Number.isNaN(until)) {
      return { state: "invalid", blocks: true, hold, message: `${VARIABLE} until '${hold.until}' is not a date; fix or clear it` };
    }
    if (until <= now.getTime()) {
      return { state: "expired", blocks: false, hold, message: `expired hold (until ${hold.until})${who}: ${reason}; clear it` };
    }
  }
  if (!scope.includes("all") && !scope.includes(target)) {
    return { state: "out-of-scope", blocks: false, hold, message: `hold for ${scope.join(",")} does not cover ${target}${who}: ${reason}` };
  }
  const untilText = hold.until ? ` until ${hold.until}` : " until cleared";
  return {
    state: "active",
    blocks: true,
    hold,
    message: `RELEASE HOLD on ${scope.join(",")}${untilText}, set${who}${when}: ${reason}`,
  };
}

// "8h", "2d" or an ISO time, to an ISO time.
export function parseUntil(value, now = new Date()) {
  const relative = /^(\d+)\s*([hd])$/i.exec(String(value).trim());
  if (relative) {
    const hours = Number(relative[1]) * (relative[2].toLowerCase() === "d" ? 24 : 1);
    return new Date(now.getTime() + hours * 3600_000).toISOString();
  }
  const time = Date.parse(value);
  if (Number.isNaN(time)) throw new Error(`--until '${value}' is not an ISO time, <n>h or <n>d`);
  return new Date(time).toISOString();
}

export function buildHold({ reason, scope, until, by, now = new Date() }) {
  if (!reason || !String(reason).trim()) throw new Error("--reason is required");
  const tokens = parseScope(scope);
  const unknown = tokens.filter((token) => token !== "all" && !TARGETS.includes(token));
  if (unknown.length) throw new Error(`unknown scope ${unknown.join(",")}; use all or ${TARGETS.join(",")}`);
  const hold = { reason: String(reason).trim(), set_by: by, set_at: now.toISOString(), scope: tokens.join(",") };
  if (until) hold.until = parseUntil(until, now);
  return hold;
}

// The variable's value, or "" when it does not exist. Any other failure throws.
export function readHold() {
  try {
    return ghJson(["api", `repos/${REPO}/actions/variables/${VARIABLE}`])?.value ?? "";
  } catch (error) {
    if (isNotFound(error)) return "";
    throw error;
  }
}

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--from-env") flags.fromEnv = true;
    else if (arg.startsWith("--")) {
      if (i + 1 >= args.length) throw new Error(`${arg} needs a value`);
      flags[arg.slice(2)] = args[++i];
    } else positional.push(arg);
  }
  return { flags, positional };
}

const USAGE = "usage: release-hold.mjs show | set --reason R [--scope S] [--until T] [--by B] | clear | check <target> [--from-env]";

export async function main(args, env = process.env, out = console.log, err = console.error) {
  const [command, ...rest] = args;
  let parsed;
  try {
    parsed = parseFlags(rest);
  } catch (error) {
    err(error.message);
    return 2;
  }
  const { flags, positional } = parsed;
  switch (command) {
    case "check": {
      const target = String(positional[0] ?? "").toLowerCase();
      if (!TARGETS.includes(target)) {
        err(`${USAGE}\ntarget must be one of ${TARGETS.join(", ")}`);
        return 2;
      }
      let raw;
      try {
        raw = flags.fromEnv ? env.RELEASE_HOLD ?? "" : readHold();
      } catch (error) {
        out(`BLOCK: could not read ${VARIABLE} (${String(error.stderr || error.message).trim()}); a release must prove there is no hold`);
        return 1;
      }
      const result = evaluateHold(raw, target);
      out(result.blocks ? `BLOCK: ${result.message}` : `OK: ${result.message}`);
      return result.blocks ? 1 : 0;
    }
    case "show": {
      const raw = readHold();
      out(raw ? `${VARIABLE} = ${raw}` : `${VARIABLE} is not set`);
      for (const target of TARGETS) out(`${target}: ${evaluateHold(raw, target).message}`);
      return 0;
    }
    case "set": {
      let hold;
      try {
        hold = buildHold({ reason: flags.reason, scope: flags.scope, until: flags.until, by: flags.by || publisherIdentity(env) });
      } catch (error) {
        err(`${error.message}\n${USAGE}`);
        return 2;
      }
      const body = JSON.stringify(hold);
      gh(["variable", "set", VARIABLE, "--repo", REPO, "--body", body]);
      out(`SET ${VARIABLE} = ${body}`);
      appendNote(`Release hold set on \`${hold.scope}\`${hold.until ? ` until ${hold.until}` : ""} by ${hold.set_by}: ${hold.reason}`, { out, err });
      return 0;
    }
    case "clear": {
      try {
        gh(["variable", "delete", VARIABLE, "--repo", REPO]);
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
      out(`CLEARED ${VARIABLE}`);
      appendNote(`Release hold cleared by ${flags.by || publisherIdentity(env)}`, { out, err });
      return 0;
    }
    default:
      err(USAGE);
      return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
