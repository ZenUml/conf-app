# E2E artifacts: sealed login state and reports

E2E suites that log in to Confluence seal their login state and their reports
before upload. Every such artifact holds one or more `.enc` files. The tool is
`scripts/ci/e2e-artifact.mjs` (tar + AES-256-GCM, no dependencies).

| Artifact or cache | Content after opening |
|---|---|
| `auth-state-*`, `auth-regression-*`, cache `auth-session-sealed-v1-*` | Playwright `storageState` file |
| `blob-report-*-shard-N` (not `blob-report-preview`) | The shard's `report-*.zip` |
| `playwright-report-*` | The merged HTML report |
| `screenshots-*-shard-N` | Failure screenshots |
| `regression-version-*` | `test-results/` of the version check |

`test-evidence-*`, `test-plan-*` and the flake ranking stay plain text. A check
step reads each uploaded file and stops the upload when it finds login state.
`blob-report-preview` and `export-modal-report` come from jobs that get no
credentials and use a local dev server.

The cloud spot check also uploads `spot-media-*`: screenshots and video only,
sealed to the public key `scripts/ci/spot-evidence.pub`, so that
`E2E_ARTIFACT_KEY` is not needed to read them. How to open:
[spot-check skill](../../.claude/skills/spot-check/SKILL.md#open-the-screenshots-and-video).

## Read a report on your computer

```sh
gh run download <run-id> --repo ZenUml/conf-app --name playwright-report-<suffix> --dir /tmp/report
node scripts/ci/e2e-artifact.mjs open --out /tmp/report/html /tmp/report/*.enc
pnpm exec playwright show-report /tmp/report/html
```

The tool reads the key from `E2E_ARTIFACT_KEY`. On macOS it falls back to the
Keychain item `conf-app-e2e-artifact-key`. Keep an opened report on your
computer and delete it after use. Do not attach it to a PR.

## The key

The repository Secret `E2E_ARTIFACT_KEY` holds the same value as the Keychain
item. Secrets cannot be read back, so replace both together:

```sh
key=$(openssl rand -hex 32)
printf '%s' "$key" | gh secret set E2E_ARTIFACT_KEY --repo ZenUml/conf-app
printf 'add-generic-password -U -a conf-app -s conf-app-e2e-artifact-key -w %s\n' "$key" | security -i
unset key
```

After a change, older artifacts need the older key. A cached session sealed
with the older key counts as a cache miss: the job logs in again.

## When the key is absent

| Run | Result |
|---|---|
| Pull request from a fork, or a run started by Dependabot | Login job stops at "Require the artifact key". No login, no upload |
| Login state from an older workflow version | Shard stops at "Open shared auth state". Update the branch from `main` |
| Sealing or the check fails | The upload step does not run and the job fails |

No case falls back to a plain upload.
