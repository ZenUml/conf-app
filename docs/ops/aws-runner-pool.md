# AWS runner pool for E2E shards

**This is the default pool** for the daily regression's E2E shards since 2026-12-03. The [GCP pool](gcp-runner-pool.md) it was copied from is retired: no workflow selects `gcp-conf` any more, but its VMs, wakers, webhooks and runner registrations still exist (see that page).

The pool was built on 2026-11-24 to spend the AWS Activate credit (AWS account `Diagramly`, $9,000, valid to 2028-11-30; EC2 is an eligible service). It serves only the `test` shards of `e2e-test.yml` in the daily regression (`staging-transaction.yml`): Lite, Full and Diagramly run 16 shards each on the pool; AsyncAPI keeps 8 hosted shards. PR jobs never use it (see [Which jobs use it](#which-jobs-use-it)).

```
job queued (runs-on: aws-conf)
   │ workflow_job webhook (HMAC)
   ▼
Lambda conf-ci-waker (function URL, ap-southeast-2) ── start once per burst + tag ──►  3 × m6i.8xlarge Spot (primary)
   │                                                                                      us-east-1, us-west-2, ap-southeast-2
   │  a primary start fails with a Spot capacity error ──────────────────────────────►  1 × m6a.8xlarge Spot (standby), us-east-2
   ▲
EventBridge Scheduler conf-ci-waker-sweep (5 min): starts an instance                     ├ 16 runner services each (user gha)
if a job was queued < 15 min ago                                                          │   each shard = Playwright container
                                                                                          └ e2e-idle-stop.timer: power off (= stop) after 10 idle min
```

| Piece | Value |
|---|---|
| Instances | `scripts/aws-runner/pool.sh`: three primaries, one `m6i.8xlarge` (32 vCPU, 128 GB) each in us-east-1, us-west-2 and ap-southeast-2, and one standby `m6a.8xlarge` in us-east-2 (tag `pool-role=standby`); each persistent Spot with `InstanceInterruptionBehavior=stop`, shutdown behaviour `stop`, Ubuntu 24.04, 200 GB gp3, tag `conf-ci-pool=aws-conf` |
| Why three regions | the account's standard Spot quota is 32 vCPU per region (On-Demand 16), so one 32-vCPU instance per region is the most a region allows; three regions give the 48 runners the daily regression uses, when all three get Spot capacity (see [Measured runs](#measured-runs)) |
| Runners | `/opt/gha/runner-1..16` per instance, names `conf-aws-use1-<n>`, `conf-aws-usw2-<n>`, `conf-aws-apse2-<n>`, `conf-aws-use2-<n>` (standby), label `aws-conf` only |
| Standby | A Spot instance cannot change type (`UnsupportedOperation`, tried 2026-12-03), so the capacity fallback is a separate instance, in a region with no primary (one 32-vCPU instance fills a region's Spot quota) and of another family (its own capacity pool). The waker starts it only when a primary start fails with `InsufficientInstanceCapacity`, `InsufficientCapacity`, `MaxSpotInstanceCountExceeded` or `SpotMaxPriceTooLow`; it then runs and idles off like the others. Spot placement scores on 2026-12-03: 1–3 of 10 for any single 8xlarge type in these regions |
| Access | no SSH and no inbound rules; scripts go over SSM Run Command (instance role `conf-ci-runner`: SSM core + read of `/conf-ci/runner-token`) |
| Metadata | IMDSv2 only, hop limit 1, instance tags in metadata; iptables drops 169.254.169.254 for job containers (`DOCKER-USER`) and for the `gha` user on the host (`OUTPUT`) |
| Waker | Lambda `conf-ci-waker` (`ap-southeast-2`, role `conf-ci-waker`: describe, start and tag only instances with the pool tag), secret `/conf-ci/gha-webhook-secret` (SSM SecureString). Logic in `waker/core.mjs`, tested by `scripts/ci/aws-runner-waker.node-test.mjs`: each webhook call waits a random 0–1.5 s and then reads the pool once, so in a burst of 48 queued jobs the first call starts a stopped instance and the rest see it `pending`; `RequestLimitExceeded` and other throttling are retried with exponential backoff and full jitter |
| Scripts | `scripts/aws-runner/` (`pool.sh`, `provision.sh`, `install.sh`, `setup.sh`, `idle-stop.sh`, `waker-deploy.sh`, `waker/`); the job hook is shared with `scripts/gcp-runner/runner-job-hook.sh` |

## Which jobs use it

Only the `test` (shard) job of `e2e-test.yml`, and only when the caller passes `runner: aws-conf`. Today only `staging-transaction.yml` does, and only `daily-regression.yml` (schedule and `workflow_dispatch`) calls it. `scripts/ci/daily-regression.node-test.mjs` fails if another workflow routes a job to the pool or calls the transaction.

Never route PR code to the pool. A PR's E2E checks out the PR head, and the instances are persistent. conf-app is public, and fork PR workflows need approval only from first-time contributors (the owner kept that setting on 2026-11-23). So a returning outside contributor could change a workflow to `runs-on: aws-conf` and run code on an instance without review. The defences are:

- the `aws-conf` label is not used by any `pull_request` job;
- job containers and the `gha` user cannot reach the instance metadata service, so they cannot get the instance role's credentials;
- the instances hold no repo secrets on disk.

## Switch pools

```bash
gh variable set E2E_POOL_RUNNER --body hosted -R ZenUml/conf-app  # 8 hosted shards per variant
gh variable delete E2E_POOL_RUNNER -R ZenUml/conf-app             # AWS pool (default)
```

No value selects the GCP pool any more. To go back to it, revert the PR that retired it.

## Measured runs

| Run | Runners that came up | Pool shards | Queue median / max | Shard median / max | First shard queued → last done |
|---|---|---|---|---|---|
| GCP, 4 scheduled runs 2026-11-28..12-02 | 48 | 48 green | 16–35 s / 39–43 s | 329–363 s / 449–526 s | 506–566 s |
| [47052520346](https://github.com/ZenUml/conf-app/actions/runs/47052520346) (2026-12-03, first AWS run since 2026-11-24) | 32: use1 16, usw2 16, apse2 0 | 48 green | 28 s / 401 s | 393 s / 535 s | 869 s |

In run 47052520346 the waker could not start the `ap-southeast-2` instance: its log shows 47 `InsufficientInstanceCapacity` (no `m6i.8xlarge` Spot capacity in `ap-southeast-2c`) and 4 `MaxSpotInstanceCountExceeded`. `us-east-1` took 13 `RequestLimitExceeded` (the waker calls `StartInstances` for each queued job) and 3 capacity misses, and came up about 50 s after `us-west-2`. So 16 of the 48 shards waited for a second wave. One sample (n=1): whether `ap-southeast-2` misses capacity often is not known.

Failure mode when no region starts: a job's `timeout-minutes` counts only time on a runner, so queued shards wait (up to GitHub's 24 h queue limit) and the daily run keeps the `conf-app-staging` lock, which holds back main validation. The sweep only retries jobs queued less than 15 minutes ago. Cancel the run, or set `E2E_POOL_RUNNER=hosted`, and dispatch it again.

## Setup (idempotent)

Needs AWS credentials for the account and `gh` as a repo admin. `pool.sh` defaults to profile `diagramly-bedrock` (`aws login --profile diagramly-bedrock`); set `AWS_PROFILE` to use another. Profile `amp-runner` (IAM user `amp-runner-admin`, same account `137748620667`) can describe the instances and read the waker's CloudWatch logs; `lambda:ListFunctions` and `servicequotas:ListServiceQuotas` are denied (2026-12-03).

```bash
bash scripts/aws-runner/provision.sh    # IAM, security groups, instances
bash scripts/aws-runner/install.sh      # runners (all regions; or pass one region)
bash scripts/aws-runner/waker-deploy.sh # Lambda, URL, sweep, webhook
```

`install.sh` puts a fresh registration token in an SSM SecureString for the run and deletes it afterwards. Package upgrades happen only when `setup.sh` runs (apt timers off, needrestart list-only, as on GCP).

## Teardown

A persistent Spot request relaunches a terminated instance. Cancel the request first:

```bash
aws ec2 describe-instances --region <r> --instance-ids <id> --query 'Reservations[0].Instances[0].SpotInstanceRequestId'
aws ec2 cancel-spot-instance-requests --region <r> --spot-instance-request-ids <sir-id>
aws ec2 terminate-instances --region <r> --instance-ids <id>
```

Then remove the runner registrations (`gh api repos/ZenUml/conf-app/actions/runners`), the webhook, the Lambda, the schedule and the roles.

## Cost

Charged against the Activate credit. Estimates from Spot prices on 2026-11-24, not charges:

- `m6i.8xlarge` Spot: about $0.37 (us-east-1), $0.52 (us-west-2) and $0.86 (ap-southeast-2) an hour while running, about $1.75/h for the pool;
- 3 × 200 GB gp3: about $50 a month in all, even when stopped;
- a daily run plus the 10-minute idle tail is about 30 minutes of instance time.

A Spot interruption stops an instance mid-run; its shards fail and the regression must be run again. The waker starts it again when capacity returns.
