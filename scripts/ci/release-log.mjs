#!/usr/bin/env node
// Release log: one pinned GitHub issue (label `release-log`) with a comment per production release,
// so every publisher, on any machine, sees what shipped, when and by whom.
//
//   node scripts/ci/release-log.mjs show [--limit N]
//     Current production tag and publish time per variant (from GitHub releases, the source of truth),
//     the last render MCP production deploy, and the last N log entries.
//   node scripts/ci/release-log.mjs append --variant V --tag T --sha S [--published-at ISO]
//       [--publisher WHO] [--actor LOGIN] [--deploy R] [--smoke R] [--run-url URL]
//     Add one release entry. The publisher is --publisher, else the `Published from:` line that
//     release.sh puts in the release body (env RELEASE_BODY), else "@<actor>, outside release.sh".
//     Release workflows call this after deploy; render uses --variant render and the source SHA as tag.
//   node scripts/ci/release-log.mjs note --text "<line>"
//     Add a free-text entry (spot-check results, hold set/cleared).
//   node scripts/ci/release-log.mjs init
//     Find or create the issue and try to pin it.
//
// Each entry ends with a hidden `<!-- release-log {json} -->` marker that `show` reads back.
import { pathToFileURL } from "node:url";
import { releaseHistory } from "./release-history.mjs";
import { REPO, gh, ghJson, ghPages } from "./release-github.mjs";

export const LABEL = "release-log";
export const TITLE = "Release log";
export const VARIANTS = ["diagramly", "lite", "full", "asyncapi"];
const MARKER = /<!-- release-log (\{.*?\}) -->/;
const ISSUE_BODY = [
  "Production releases of every variant and the render MCP Worker, one comment each, written by the",
  "`Release` and `Render MCP Worker` workflows. Hold set/clear and spot-check results are logged here too.",
  "",
  "Read it before releasing: `node scripts/ci/release-log.mjs show`. Release coordination (lock, hold, log):",
  "`.claude/skills/release-app/SKILL.md`. Do not close this issue; the scripts find it by the `release-log` label.",
].join("\n");

// PR numbers named in commit messages: squash merges end with "(#123)", merge commits say "Merge pull request #123".
export function prNumbers(messages) {
  const numbers = new Set();
  for (const message of messages) {
    const subject = String(message).split("\n")[0];
    for (const match of subject.matchAll(/\(#(\d+)\)|Merge pull request #(\d+)/g)) numbers.add(Number(match[1] ?? match[2]));
  }
  return [...numbers].sort((a, b) => a - b);
}

const suffixOf = (variant) => `-${variant}`;

// The newest published release of `variant` before `tag`, from a newest-first release list.
export function previousPublishedTag(releases, variant, tag) {
  const published = releases.filter((r) => !r.draft && r.tag_name.endsWith(suffixOf(variant)) && r.tag_name !== tag);
  const current = releases.find((r) => r.tag_name === tag);
  const before = current?.published_at ? published.filter((r) => r.published_at && r.published_at < current.published_at) : published;
  return before.sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)))[0]?.tag_name ?? null;
}

// Newest published release per variant: {variant: {tag, published_at}}.
export function currentProduction(releases) {
  const result = {};
  for (const variant of VARIANTS) {
    const newest = releases
      .filter((r) => !r.draft && r.tag_name.endsWith(suffixOf(variant)) && r.published_at)
      .sort((a, b) => b.published_at.localeCompare(a.published_at))[0];
    result[variant] = newest ? { tag: newest.tag_name, published_at: newest.published_at } : null;
  }
  return result;
}

export function publisherFromBody(body, actor) {
  const line = /^Published from: (.+)$/m.exec(String(body ?? ""));
  if (line) return `${line[1].trim()} (release.sh)`;
  return actor ? `@${actor}, outside release.sh` : "unknown";
}

const utc = (iso) => (iso ? new Date(iso).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC") : "unknown");

// Pure. One release entry as a Markdown comment with its machine-readable marker.
export function formatEntry(entry) {
  const { variant, tag, sha, publishedAt, publisher, previous, prs, deploy, smoke, runUrl, repo = REPO } = entry;
  const shortSha = String(sha).slice(0, 12);
  const since = previous
    ? `Since \`${previous}\`: ${prs?.length ? prs.map((n) => `#${n}`).join(", ") : "no PRs"}`
    : "Since: no previous release recorded";
  const verification = [`deploy ${deploy ?? "unknown"}`, `smoke ${smoke ?? "unknown"}`].join(", ");
  const tagLink = variant === "render" ? `\`${tag}\`` : `[\`${tag}\`](https://github.com/${repo}/releases/tag/${tag})`;
  const marker = { kind: "release", variant, tag, sha, published_at: publishedAt, publisher, previous: previous ?? null, prs: prs ?? [] };
  return [
    `### ${variant} · ${tag}`,
    `- Published: ${utc(publishedAt)}`,
    `- By: ${publisher}`,
    `- Variant and tag: ${variant} ${tagLink}`,
    `- Target: [\`${shortSha}\`](https://github.com/${repo}/commit/${sha})`,
    `- ${since}`,
    `- Verification: ${verification}${runUrl ? ` — [run](${runUrl})` : ""}; spot check follows as its own entry`,
    `<!-- release-log ${JSON.stringify(marker)} -->`,
  ].join("\n");
}

export function formatNote(text, at = new Date()) {
  return `${text}\n<!-- release-log ${JSON.stringify({ kind: "note", at: at.toISOString(), text })} -->`;
}

// Entries in comment order, from the issue's comments. Comments without a marker are skipped.
export function parseEntries(comments) {
  const entries = [];
  for (const comment of comments) {
    const match = MARKER.exec(comment.body ?? "");
    if (!match) continue;
    try {
      entries.push({ ...JSON.parse(match[1]), url: comment.html_url, created_at: comment.created_at });
    } catch {
      // A hand-edited marker is not an entry.
    }
  }
  return entries;
}

export function summarizeEntry(entry) {
  if (entry.kind === "note") return `${utc(entry.at ?? entry.created_at)}  note  ${entry.text}`;
  return `${utc(entry.published_at ?? entry.created_at)}  ${entry.variant}  ${entry.tag}  by ${entry.publisher}`;
}

const hoursAgo = (iso, now) => ((now.getTime() - Date.parse(iso)) / 3600_000).toFixed(1);

// Pure. The `show` report.
export function formatShow({ production, entries, issueUrl, limit = 5, now = new Date() }) {
  const lines = ["Production now (GitHub releases):"];
  for (const variant of VARIANTS) {
    const current = production[variant];
    lines.push(current
      ? `  ${variant.padEnd(10)} ${current.tag}  published ${utc(current.published_at)} (${hoursAgo(current.published_at, now)}h ago)`
      : `  ${variant.padEnd(10)} none published`);
  }
  const render = entries.findLast((e) => e.kind === "release" && e.variant === "render");
  lines.push(render
    ? `  ${"render".padEnd(10)} ${render.tag}  deployed ${utc(render.published_at)} (${hoursAgo(render.published_at, now)}h ago)`
    : `  ${"render".padEnd(10)} no production deploy in the log`);
  lines.push(`Release log${issueUrl ? ` (${issueUrl})` : ""}, last ${limit}:`);
  const recent = entries.slice(-limit);
  if (!recent.length) lines.push("  (empty)");
  for (const entry of recent) lines.push(`  ${summarizeEntry(entry)}`);
  return lines.join("\n");
}

// The open issue's number, or null. With create, makes the label and issue and tries to pin it.
export function findLogIssue({ create = false, err = console.error } = {}) {
  const issues = ghJson(["api", `repos/${REPO}/issues?labels=${LABEL}&state=open&per_page=10`]) ?? [];
  const found = issues.filter((issue) => !issue.pull_request).sort((a, b) => a.number - b.number)[0];
  if (found) return { number: found.number, url: found.html_url };
  if (!create) return null;
  try {
    gh(["api", "-X", "POST", `repos/${REPO}/labels`, "-f", `name=${LABEL}`, "-f", "color=0e8a16", "-f", "description=Production release log (scripts/ci/release-log.mjs)"]);
  } catch {
    // 422: the label already exists.
  }
  const issue = ghJson(["api", "-X", "POST", `repos/${REPO}/issues`, "-f", `title=${TITLE}`, "-f", `body=${ISSUE_BODY}`, "-f", `labels[]=${LABEL}`]);
  try {
    // Pinning has no REST endpoint. Best effort: cloud sessions and GITHUB_TOKEN may not reach GraphQL.
    gh(["api", "graphql", "-f", `query=mutation { pinIssue(input: {issueId: "${issue.node_id}"}) { issue { number } } }`]);
  } catch (error) {
    err(`created ${issue.html_url} but could not pin it (${String(error.stderr || error.message).trim()}); pin it from the issue page`);
  }
  return { number: issue.number, url: issue.html_url };
}

function postComment(body) {
  const issue = findLogIssue({ create: true });
  const comment = ghJson(["api", "-X", "POST", `repos/${REPO}/issues/${issue.number}/comments`, "--input", "-"], {
    input: JSON.stringify({ body }),
  });
  return comment?.html_url ?? issue.url;
}

// Best effort: a log write never fails the caller's release step.
export function appendNote(text, { out = console.log, err = console.error } = {}) {
  try {
    out(`logged: ${postComment(formatNote(text))}`);
    return true;
  } catch (error) {
    err(`WARN: could not write the release log (${String(error.stderr || error.message).trim()})`);
    return false;
  }
}

function readEntries(issue) {
  if (!issue) return [];
  return parseEntries(ghPages(`repos/${REPO}/issues/${issue.number}/comments?per_page=100`));
}

function compareMessages(base, head) {
  const compare = ghJson(["api", `repos/${REPO}/compare/${base}...${head}`]);
  return (compare?.commits ?? []).map((c) => c.commit?.message ?? "");
}

function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith("--") || i + 1 >= args.length) throw new Error(`unexpected argument ${args[i]}`);
    flags[args[i].slice(2)] = args[++i];
  }
  return flags;
}

export async function main(args, env = process.env, out = console.log, err = console.error) {
  const [command, ...rest] = args;
  let flags;
  try {
    flags = parseFlags(rest);
  } catch (error) {
    err(error.message);
    return 2;
  }
  switch (command) {
    case "show": {
      const issue = findLogIssue();
      const releases = releaseHistory(REPO);
      out(formatShow({ production: currentProduction(releases), entries: readEntries(issue), issueUrl: issue?.url, limit: Number(flags.limit) || 5 }));
      return 0;
    }
    case "init": {
      out(findLogIssue({ create: true, err }).url);
      return 0;
    }
    case "note": {
      if (!flags.text) {
        err("note needs --text");
        return 2;
      }
      return appendNote(flags.text, { out, err }) ? 0 : 1;
    }
    case "append": {
      const { variant, tag, sha } = flags;
      if (!variant || !tag || !sha) {
        err("append needs --variant, --tag and --sha");
        return 2;
      }
      let previous = null;
      let prs = [];
      try {
        if (variant === "render") {
          const issue = findLogIssue();
          previous = readEntries(issue).findLast((e) => e.kind === "release" && e.variant === "render" && e.sha !== sha)?.sha ?? null;
        } else {
          previous = previousPublishedTag(releaseHistory(REPO), variant, tag);
        }
        if (previous) prs = prNumbers(compareMessages(previous, sha));
      } catch (error) {
        err(`WARN: could not list the PRs since the previous release (${String(error.stderr || error.message).trim()})`);
      }
      const body = formatEntry({
        variant,
        tag,
        sha,
        publishedAt: flags["published-at"] || new Date().toISOString(),
        publisher: flags.publisher || publisherFromBody(env.RELEASE_BODY, flags.actor),
        previous: variant === "render" && previous ? previous.slice(0, 12) : previous,
        prs,
        deploy: flags.deploy,
        smoke: flags.smoke,
        runUrl: flags["run-url"],
      });
      try {
        out(`logged: ${postComment(body)}`);
        return 0;
      } catch (error) {
        err(`WARN: could not write the release log (${String(error.stderr || error.message).trim()})`);
        out(body);
        return 1;
      }
    }
    default:
      err("usage: release-log.mjs show [--limit N] | append --variant V --tag T --sha S [...] | note --text T | init");
      return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
