# PR #1384 evidence: Mixpanel service-account auth for skill scripts

- BEFORE: `9e15c92d15893c1e8a921e57ad8b2b656e89b32e` (`main`), with the three test files of the PR copied in.
- AFTER: `ce384afb9a6714120ef916cc985252b429616a60`.
- Captured 2026-12-02 09:04 AEDT on macOS, Python 3.15, no service-account credential configured.

| File | What it shows |
|---|---|
| `before-unit.log` | The new tests fail on `main`: 8 + 3 + 1 errors. |
| `after-unit.log` | The same suites pass on the PR head: 12 + 5 + 15 tests. |
| `before-live.log` | A live JQL call with the API secret ends in a bare `HTTP Error 401: Unauthorized`. |
| `after-live-service-account.log` | The same call with a service account in `.env.mixpanel` returns HTTP 200 and a one-element array (2026-12-02 09:27 AEDT, head `a07e46a4c`). |
| `after-live.log` | The same call reports Mixpanel's `api_secret_auth_blocked` body and names the two variables to set. |

Commands, run from each tree:

```
cd .claude/skills/mixpanel/scripts && python3 -m unittest test_mp_query test_mp_quota
python3 .claude/skills/paywall/scripts/test_paywall_queries.py
cd .claude/skills/error-radar/scripts && python3 -m unittest test_radar
python3 .claude/skills/mixpanel/scripts/mp_query.py --script '<count of macro_create_succeeded on 2026-12-01>' --pace 0
```

The count in `after-live-service-account.log` is withheld. Absolute paths are replaced by `<repo>`.
