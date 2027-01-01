# Production e-ink board

The Mac-rendered 1404×1872 reMarkable 2 dashboard, maintained as ordinary files in
Conf App's Git repository. This is a source snapshot, not a nested repository or a
submodule. No commits from the former `~/workspaces/ink-display` repository are imported.

## Scope

- `board/`: the running board server, section readers,
  renderer, device pull/install scripts, launchd templates and existing tests.
- `kindle/frame_source.py` and `kindle/render.py`: dependencies of the board's
  token reader. The separate Kindle server, device packaging, jailbreak files,
  experiments, Git worktrees and agent state are deliberately not imported.
- Fixtures contain fictional customers. Runtime configuration, tokens, customer
  notes, billing snapshots, caches and logs stay outside this directory.

The initial snapshot uses the source files in the running board's checkout,
including its uncommitted runtime modules. Those runtime files predate the observed
server start on 23 November 2026. Tests and a deterministic fixture rendering are
checked in the destination before adoption; no behavior or layout change is intended.
The former repository, all its history, uncommitted files and associated worktrees
are left intact as the rollback/archive copy.

## Local checks

Python 3.14 and Pillow 13.0.0 match the existing Mac service environment.
From `ink-display/`, using the existing environment:

```sh
~/.local/share/kindle-quota/venv/bin/python -m unittest discover -s board -p 'test_*.py'
~/.local/share/kindle-quota/venv/bin/python board/preview.py /tmp/ink-board-preview.png
```

A separate environment can install `requirements.txt`. Tests inject external
data providers; they do not need production database or cloud writes.
The fixture preview is synthetic, not the live board or proof of device delivery.

## MCP servers (read-only)

`board/mcp_servers/serve.py <section>` is a stdio MCP server with one tool, `get_<section>`, for each of
`tokens`, `waiting`, `figmamcp`, `diagramly`, `sites`, `revenue`, `aws`, `gcp` and `mixpanel`. It answers from the
cache that `board/cloud_render.py` writes and never reads a source or a credential. The renderer does not call it.

```sh
~/.local/share/ink-board-cloud/venv/bin/pip install -r board/mcp_servers/requirements.txt
```

`board/mcp_servers/mcp.example.json` lists the nine servers. Set `INK_BOARD_CHECKOUT` to the checkout whose
scheduled render writes `ink-display/.cloud-out/`. A tool answer goes into the calling model's context: customer
names are replaced and free text is left out for `waiting`, `sites` and `revenue`; amounts are returned.

## External runtime dependencies

The import does not copy these private files or external projects:

| Dependency | Location / purpose |
|---|---|
| Board configuration and private data | `~/.local/share/remarkable-board/` (including `config.json`, customer notes, billing snapshots and cache) |
| Existing Python environment and GCP credit snapshot | `~/.local/share/kindle-quota/`; credit data is still refreshed by the separate Kindle job |
| Quota provider environment and config | `~/.local/share/epaper-quota/` |
| Quota provider source | `~/workspaces/remarkable/esp32-quota-display/send_quota.py` |
| Marketplace / Mixpanel readers | Conf App's existing `.claude/skills/marketplace/scripts/mp_report.py` and `.claude/skills/mixpanel/scripts/mp_query.py` |
| Marketplace credentials | Conf App's `.env.forge.local` (never copy into this directory) |
| Forge CLI (new-sites section) | The board's own pinned `@forge/cli` in `~/.local/share/remarkable-board/forge-cli`, installed by `board/forge-cli/install.sh` (re-run it after changing `board/forge-cli/package.json`). It runs from the Conf App root for `manifest.yml` only and never uses Conf App's `node_modules`; `FORGE_EMAIL` and `FORGE_API_TOKEN` come from `.env.forge.local` |
| D1 query helper | `~/.claude/skills/conf-app/scripts/d1_query.sh` |
| Cloud command-line readers | Existing authenticated `gcloud` and `bq` |
| AWS inventory and quotes | Existing AWS CLI profile `amp-runner`; private dated credit and pricing observations in the board data directory |
| Tablet display runtime | Existing `/home/root/.local/share/remarkable-dashboard-runtime/` helpers and libraries; `device/install.sh` is not a fresh-device bootstrap |

The allowlist in `.gitignore` prevents accidental inclusion of local state.
Conf App's `.forgeignore` excludes this entire dashboard from Forge deployment.
This local dashboard does not change the Confluence UI or add analytics events.

## Production path and adoption

Canonical source path after changes land on Conf App's `main`:
`~/workspaces/zenuml/conf-app/ink-display/board`.
The two versioned launchd templates point to that path; editing a template does not
install it. Inspect `launchctl print gui/$(id -u)/com.pengxiao.remarkable-board` for
the actual loaded working directory. Device validation may temporarily point only
the board job at an isolated candidate worktree; retain its previous plist for rollback
and keep that worktree while the job uses it. Do not modify the separate Kindle job.

Adoption requires replacing and reloading the relevant LaunchAgent, then checking
`/board-id`, the served PNG and section refreshes. A server PNG is not device proof:
check the tablet's successful draw log and its `/tmp/remarkable-dashboard/board.png`.
Keep the current installed plists as rollback copies.
Do not remove the former checkout while the Kindle job or its worktrees use it.

See `board/DESIGN.md` for section contracts.

## Mac disk recorder (not enabled by this repository)

`board/disk_record.py` runs on the Mac. The Mac sync starts it after each reading is sent, in its own session
so launchd does not end it with the sync job:

    /usr/bin/python3 -B disk_record.py --free BYTES --at EPOCH_SECONDS

| When | Record |
|---|---|
| Every reading | one line in `readings-DAY.jsonl`: used bytes of each APFS volume, swap, local snapshot count, and the two capacities of the Data volume that macOS reports as available (important usage, opportunistic usage), and the cumulative CPU seconds of the `mds` and `mds_stores` processes, summed by name (a sum can fall when a process restarts). Each is `null` when not read. `writers.json` is replaced with the bytes each process has written so far |
| Every hour | light: the big databases, `/private/tmp`, `/private/var/folders` |
| Every 6 hours | full: light plus each folder in `~/Library/Caches` (protected ones not read, under 50 MB merged), agent folders, the system diagnostics logs, Application Support and Orca worktrees (recently changed first) |
| Two readings in a row differ by 1 GB or more | scene at once (volume free space, swap, local snapshot count, process names as the kernel holds them, the 20 processes that wrote most since the reading before, deleted files of 50 MB or more still held open, database sizes), then light, then full unless a full record for a change was made in the last 30 minutes |

The scene is noted even while another record is being made. The top-writers ranking only includes processes
still running at the reading: a program that wrote and then exited during a drop is absent, even if it
started long before. Processes of other users are counted, not read (no sudo). Records hold paths, sizes,
times, volume names and process names only, stay on the Mac in
`~/.local/share/remarkable-board/disk-records/` and are removed after 7 days. Anything it could not read
completely is `incomplete`, never 0. The sync script itself lives
only on the Mac.

