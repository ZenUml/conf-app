# Browser automation and Forge iframes

Moved from the root `CLAUDE.md` on 2026-12-04. It overrides any skill that still spells browser steps as `mcp__playwright__*` calls.

## Browser automation and Forge iframes

Forge Custom UI apps render inside **sandboxed cross-origin iframes** (OOPIFs). Three tools reach inside them; the rest cannot.

**Default to `agent-browser`** for ad hoc Forge macro work (spot checks, PVT, UI inspection). Checked-in E2E specs stay on standalone `@playwright/test` — that is a test-runner choice, unrelated to the MCP server below.

Every independent headless Playwright context must install Mixpanel interception before opening a page, including PR and staging probes.
Import `newMixpanelIsolatedContext(browser, options)` from `tests/mixpanel-isolation.ts`; for an existing context call `installMixpanelIsolation(context)` before navigation. Staging and tunnel builds send browser events only in a context that installed it (it sets `zenuml.analyticsInNonProduction`). PR previews on whimet6 send to the dev Mixpanel project `4096362` without it ([details](../ops/pr-preview-mixpanel-token.md)), so a probe there needs the interception too.

```bash
agent-browser --session conf-app --restore=stg <command>
```

`--session conf-app --restore=stg` loads a saved login state from `~/.agent-browser/sessions/stg-conf-app.json` (robot1yanhui) and re-saves it after every run; the id.atlassian.com session is valid to 2026-10-09 as of 2026-09-30. Keep this session name fixed — every new session name leaves another cookie file. Without it every invocation starts on a blank profile and lands on the Atlassian login page. The SSO token covers any `*.atlassian.net` site the account belongs to; a site's first visit costs one redirect, then its cookie is cached.

Identity to mechanism:

| Identity | Mechanism | Use for |
|---|---|---|
| robot1yanhui@aol.com (non-admin test user) | `agent-browser --session conf-app --restore=stg` | conf-app staging checks, customer-like view |
| support@zenuml.com (org admin) | `agent-browser --session <name> --profile ~/.agent-browser/profiles/atlassian`, after `~/.claude/skills/browser-check/scripts/atlassian-warmup.zsh <site>...` (subdomains, e.g. `zenuml lite-stg`; exit 0 = signed in) | admin pages, JSM support queue, AsyncAPI |
| eagle.xiao@gmail.com (`FORGE_EMAIL`) | `agent-browser --profile "Profile 8"` | forge tunnel only |

JS inside a cross-origin macro iframe: `agent-browser --session S frame --url <substring>` (or `frame @eNNN` from a snapshot ref), then `eval -b <base64>` / `eval "<js>"`, then `frame main` to return. `localStorage` set/get works in the iframe's origin. When several frames match one `--url`, `eval` runs in one of them — use a more specific substring or a snapshot ref. Read and click inside iframes with snapshot refs (`click @eNNN`); use `keyboard type` for real keystrokes (`fill` bypasses input events). Playwright MCP is the fallback when agent-browser fails, and is still required for file upload inside a Forge iframe (untested with agent-browser).

| Tool | OOPIF snapshot | OOPIF `eval` | OOPIF console | snapshot token |
|---|---|---|---|---|
| **agent-browser** | ✅ | ✅ | ✅ | 9,048 |
| **ego lite** (`ego-browser`) | ✅ | ✅ (`cdp` + `sessionId`) | ✅ (`Runtime.enable` + `drainEvents`) | 12,246 |
| **Playwright MCP** | ✅ | ✅ (snapshot `ref` as `target`) | ✅ (`console-*.log`) | 17,914 |
| **Kimi WebBridge** | ❌ | ❌ | ❌ | 17,888 |
| chrome-devtools-mcp | ❌ | ❌ | ❌ | — |
| browser-use | ❌ | ❌ | ❌ | — |
| claude-in-chrome | ❌ | ❌ | ❌ | — |

Measured 2026-08-16 on lite-stg page 211026061; token counts are one accessibility snapshot of the same page (`cl100k_base`). Wall-clock for a 3-step flow was 13.5–15.7 s for all three capable tools — no measurable speed difference.

**Why agent-browser is the default, and it is not token cost.** Playwright MCP drives one Chrome extension relay with a single global pairing: every concurrent Claude Code session competes for it, the loser's calls hang for 120 s, and recovery needs `/mcp` → Reconnect, which only the user can run. Over 2026-08-10..16 that produced 27 timeouts, 14 `PROFILE_BUSY`, 19 `Target … has been closed`, and **14 forced user interventions**. agent-browser gives each session its own `user-data-dir`, so the failure mode does not exist. Token saving is a rounding error by comparison (~1% of daily spend).

**Nested iframes work as of the 2026-08-17 patch** (`ab-src` `d2d8dbd`). A DrawIO editor inside a Forge macro OOPIF is two `frame` calls deep, and both `frame` and `eval` reach it. Take the ref from a snapshot in the *current* frame's context — `@e` refs are per-snapshot and per-frame, so re-read after every `frame` and every navigation:

```bash
A(){ agent-browser --session conf-app --restore=stg "$@"; }
A frame "@e42"                      # layer 1: editor OOPIF
A snapshot | grep Iframe            # re-read the ref HERE
A frame "@e1"                       # layer 2: DrawIO
A eval "typeof window.mxClient"     # -> "object"
```

Older builds fail two ways worth recognising: `frame @<ref>` reported `✓ Done` while `eval` silently stayed in the top frame (verify with `location.host` — it must be the `cdn.prod.atlassian-dev.net` host), and second-layer `eval` was rejected by the inner frame's CSP for lacking `unsafe-eval`. Both are fixed; the CSP one only ever affected same-origin nested frames.

The DrawIO **instance** is a separate matter: the deployed build keeps its UI object in a closure, so `window.editorUi` does not exist and `graph-macro/SKILL.md`'s `editorUi.editor.graph.insertVertex(...)` fallback has no entry point. Reaching it in the current build is unsolved — use that skill's UI-click primary path.

Kimi WebBridge cannot be used for Forge work at all: its snapshot omits OOPIF subtrees, and its `cdp` passthrough is `chrome.debugger`, which rejects `Target.getTargets` and `Target.attachToTarget` with `Not allowed`.

**This section overrides any skill that still spells browser steps as `mcp__playwright__*` calls.** Their *logic* (which page, which selector, which assertion) is correct — translate the mechanics to agent-browser as you go:

| Playwright MCP | agent-browser (prefix every call with `--session conf-app --restore=stg`) |
|---|---|
| `browser_navigate({url})` | `open <url>` |
| `browser_snapshot()` | `snapshot` |
| `browser_evaluate({function})` | `eval "<expr>"` |
| `browser_click({target})` | `click "@<ref>"` |
| `browser_type` / `browser_fill_form` | `fill "@<ref>" "<value>"` |
| `browser_take_screenshot({filename})` | `screenshot <path>` |
| `frameLocator()` / snapshot `ref` as `target` | `frame "@<ref>"`, then plain `eval` / `click` |
| `browser_console_messages()` | `console` |

Reach for Playwright MCP only when a skill needs something agent-browser lacks, or when agent-browser itself fails. Standalone `@playwright/test` under `tests/e2e-tests/` is unaffected by any of this.

