// GitHub reads and writes shared by the release coordination scripts (release-hold, release-log,
// release-gate). Every call goes through `gh` over REST: cloud agent sessions cannot reach GraphQL,
// and tests put a fake `gh` first on PATH (scripts/ci/fake-gh.mjs).
import { execFileSync } from "node:child_process";
import { hostname } from "node:os";
import { pathToFileURL } from "node:url";

export const REPO = process.env.RELEASE_REPO || process.env.GITHUB_REPOSITORY || "ZenUml/conf-app";

// Production targets a hold can name. The four Forge variants plus the render MCP Worker.
export const TARGETS = ["diagramly", "lite", "full", "asyncapi", "render"];

// A run listing is ~13 KB per run, over the 1 MiB default buffer at 100 runs.
const MAX_BUFFER = 64 * 1024 * 1024;

export function gh(args, { input } = {}) {
  return execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: MAX_BUFFER,
    input,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

export const ghJson = (args, options) => JSON.parse(gh(args, options) || "null");

// `gh api --paginate --slurp` wraps each page in an outer array.
export const ghPages = (path) => (ghJson(["api", "--paginate", "--slurp", path]) ?? []).flat();

// True when gh failed with an HTTP 404 (a missing variable or issue, not an outage).
export const isNotFound = (error) => /HTTP 404|Not Found/.test(`${error?.stderr ?? ""}${error?.message ?? ""}`);

// Who is releasing: the GitHub login and the machine. RELEASE_PUBLISHER replaces both,
// RELEASE_MACHINE names the machine when the hostname says nothing useful.
export function publisherIdentity(env = process.env) {
  if (env.RELEASE_PUBLISHER) return env.RELEASE_PUBLISHER;
  let login = "unknown";
  try {
    login = gh(["api", "user", "--jq", ".login"]).trim() || login;
  } catch {
    // A token without user scope still releases; the machine name is the fallback.
  }
  return `${login} on ${env.RELEASE_MACHINE || hostname().split(".")[0]}`;
}

// `node scripts/ci/release-github.mjs identity` prints the publisher (release.sh writes it into the release body).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === "identity") {
  console.log(publisherIdentity());
}
