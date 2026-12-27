// Read the entire release history before exposing any records to a selector.
// Drafts can fill thousands of slots before the first published release.
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { gh } from "./release-github.mjs";

// The pages disagree with each other. A build that creates or removes drafts
// during the read causes this, and so would a history that is really broken.
class ListDisagrees extends Error {}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function requestPage(repo, page, size = 100) {
  const path = `repos/${repo}/releases?per_page=${size}&page=${page}`;
  for (let attempt = 1; ; attempt++) {
    try {
      return gh(["api", "--include", path]);
    } catch (error) {
      // Do not print response bodies or authentication headers.
      const status = String(error.stderr).match(/HTTP (\d{3})/)?.[1];
      const retryable = !status || /^(408|422|429|5\d\d)$/.test(status);
      if (attempt === 3 || !retryable) {
        throw new Error(`page ${page} failed after ${attempt} attempts (HTTP ${status ?? "unknown"})`);
      }
      sleep(250 * attempt);
    }
  }
}

function parsePage(response, page) {
  const split = response.match(/\r?\n\r?\n/);
  if (!split || !/^HTTP\/\S+ 200\b/.test(response)) throw new Error(`page ${page} invalid response`);
  const header = response.slice(0, split.index);
  const links = {};
  for (const [, url, rel] of header.matchAll(/<([^>]+)>;\s*rel="([^"]+)"/g)) {
    links[rel] = Number(new URL(url).searchParams.get("page"));
    if (!Number.isSafeInteger(links[rel]) || links[rel] < 1) throw new Error(`page ${page} invalid link`);
  }
  let items;
  try {
    items = JSON.parse(response.slice(split.index + split[0].length));
  } catch {
    throw new Error(`page ${page} invalid JSON`);
  }
  if (!Array.isArray(items) || items.length > 100) throw new Error(`page ${page} invalid size`);
  if (!items.length) throw new ListDisagrees(`page ${page} invalid size`);
  return { items, links };
}

function readAll(repo) {
  const releases = [];
  const ids = new Set();
  const tags = new Set();
  let last;
  for (let page = 1; ; page++) {
    const { items, links } = parsePage(requestPage(repo, page), page);
    if (page === 1) {
      if (!links.last && items.length === 100) throw new Error("page 1 missing pagination");
      last = links.last ?? 1;
    }
    if (page > 1 && links.prev !== page - 1) throw new ListDisagrees(`page ${page} invalid previous link`);
    if (page < last && (links.last !== last || links.next !== page + 1 || items.length !== 100)) {
      throw new ListDisagrees(`page ${page} incomplete or pagination changed`);
    }
    if (page === last && (links.next || links.last)) throw new ListDisagrees(`page ${page} unexpected continuation`);
    for (const item of items) {
      const { id, tag_name: tag, draft, published_at, created_at } = item;
      if (!Number.isSafeInteger(id) || !tag || typeof draft !== "boolean" || !Number.isFinite(Date.parse(created_at)) ||
          (!draft && !Number.isFinite(Date.parse(published_at)))) throw new Error(`page ${page} invalid release`);
      if (ids.has(id) || tags.has(tag)) throw new ListDisagrees(`page ${page} duplicate release`);
      ids.add(id);
      tags.add(tag);
      releases.push(item);
    }
    if (page === last) break;
  }
  // A short final page can still be valid JSON. With one item per page,
  // GitHub's last page number is an independent count of all releases.
  const count = parsePage(requestPage(repo, 1, 1), 1);
  if (count.items.length !== 1 || count.items[0].id !== releases[0].id ||
      (count.links.last ?? 1) !== releases.length) {
    throw new ListDisagrees("release count or first record changed during pagination");
  }
  return releases;
}

// If the pages disagree, wait for the drafts of one build to finish appearing
// and read the whole list once more. A second disagreement blocks. This only
// repeats reads; callers never repeat a publish.
export function releaseHistory(repo) {
  try {
    return readAll(repo);
  } catch (error) {
    if (!(error instanceof ListDisagrees)) throw error;
    const settle = Number(process.env.RELEASE_HISTORY_SETTLE_MS ?? 30_000);
    console.error(`release history ${error.message}; waiting ${settle / 1000}s, then reading the whole list once more`);
    sleep(settle);
    return readAll(repo);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    console.log(JSON.stringify(releaseHistory(process.argv[2])));
  } catch (error) {
    console.error("BLOCK: release history " + error.message);
    process.exitCode = 1;
  }
}
