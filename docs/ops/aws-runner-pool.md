# AWS runner pool for E2E shards

**This is the default pool** for the daily regression's E2E shards since 2026-12-03. The [GCP pool](gcp-runner-pool.md) it was copied from is retired: no workflow selects `gcp-conf` any more, but its VMs, wakers, webhooks and runner registrations still exist (see that page).

The pool was built on 2026-11-24 to spend the AWS Activate credit (AWS account `Diagramly`, $9,000, valid to 2028-11-30; EC2 is an eligible service). It serves only the `test` shards of `e2e-test.yml` in the daily regression (`staging-transaction.yml`): Lite, Full and Diagramly run 16 shards each on the pool; AsyncAPI keeps 8 hosted shards. PR jobs never use it (see [Which jobs use it](#which-jobs-use-it)).

```
job queued (runs-on: aws-conf)
   │ workflow_job webhook (HMAC)
   ▼
Lambda conf-ci-waker (function URL, ap-southeast-2) ── start once per burst + tag ──►  3 × m6i.8xlarge On-Demand (primary)
   │                                                                                      us-east-1, us-west-2, us-east-2
   │  a primary start fails with a capacity error ───────────────────────────────────►  1 × m6i.8xlarge On-Demand (standby), ap-southeast-2
   ▲
EventBridge Scheduler conf-ci-waker-sweep (5 min): starts an instance                     ├ 16 runner services each (user gha)
if a job was queued < 15 min ago                                                          │   each shard = Playwright container
                                                                                          └ e2e-idle-stop.timer: power off (= stop) after 10 idle min
```

| Piece | Value |
|---|---|
| Instances | `scripts/aws-runner/pool.sh`: three primaries, `m6i.8xlarge` (32 vCPU, 128 GB) On-Demand, in us-east-1 (`i-03e0bf5be9e4231a8`), us-west-2 (`i-0346068363921ca19`) and us-east-2 (`i-0b4be8d57c81e393f`), and one standby of the same type in ap-southeast-2 (`i-08b44575c2beb23ac`, tag `pool-role=standby`); shutdown behaviour `stop`, Ubuntu 24.04, 200 GB gp3, tag `conf-ci-pool=aws-conf`. Launched 2026-12-03; the Spot instances they replaced are terminated |
| Why On-Demand | Spot failed on this account: no `m6i.8xlarge` Spot capacity in ap-southeast-2 in 2 of 2 runs, and two instances reclaimed mid-run in run 47077608822 (see [Measured runs](#measured-runs)). Quotas (read 2026-12-03): 256 vCPU On-Demand (`L-1216C47A`) and 256 vCPU Spot (`L-34B43A08`) in each pool region; an earlier note of 32 Spot / 16 On-Demand was wrong. One instance per region keeps the scripts' one-instance-per-region model |
| Runners | `/opt/gha/runner-1..16` per instance, names `conf-aws-use1-<n>`, `conf-aws-usw2-<n>`, `conf-aws-use2-<n>`, `conf-aws-apse2-<n>` (standby), label `aws-conf` only |
| Standby | Started only when a primary start fails with `InsufficientInstanceCapacity`, `InsufficientCapacity`, `MaxSpotInstanceCountExceeded` or `SpotMaxPriceTooLow` (On-Demand can also return the first two). It is in its own region, so a capacity miss in a primary region does not hit it. Stopped, it costs only its disk |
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
| Run 1, [47052520346](https://github.com/ZenUml/conf-app/actions/runs/47052520346) (2026-12-03, Spot, old waker) | 32: use1 16, usw2 16, apse2 0 | 48 green | 28 s / 401 s | 393 s / 535 s | 869 s |
| Run 2, [47077608822](https://github.com/ZenUml/conf-app/actions/runs/47077608822) (2026-12-03, Spot, new waker, Spot standby in us-east-2) | 48: use1 16, usw2 16, use2 16, apse2 0 | 36 green, 12 cancelled | 2 s / 14 s | 371 s / 529 s | 530 s |
| Run 3, [47086227730](https://github.com/ZenUml/conf-app/actions/runs/47086227730) (2026-12-03, On-Demand) | 48: use1 16, usw2 16, use2 16 (standby not needed) | 48 green | 2 s / 27 s | 398 s / 560 s | 609 s |

Run 1: the waker could not start the `ap-southeast-2` Spot instance (47 `InsufficientInstanceCapacity`, 4 `MaxSpotInstanceCountExceeded`), and `us-east-1` took 13 `RequestLimitExceeded` because the old waker called `StartInstances` for every queued job. 16 of the 48 shards waited for a second wave.

Run 2 (after PR #1393's waker fix): 2 `StartInstances` calls per primary and no throttling, so timing matched GCP. But `ap-southeast-2` again had no Spot capacity (50 misses), and AWS reclaimed the us-east-2 Spot standby at 09:49:39Z (`Server.SpotInstanceShutdown`; it had already been reclaimed once at 09:35Z and resumed by AWS at 09:36Z) and us-east-1 at 09:50:11Z, one minute after its shards ended. The 12 shards on us-east-2 were cancelled.

Run 3 (On-Demand): every start succeeded at once, with no capacity or throttling errors. The waker made 9, 9 and 7 `StartInstances` calls for the three primaries: the 0–1.5 s coalescing wait reduces the calls but does not bring them to one, because an On-Demand start can take longer than the wait to show `pending`; none was throttled. Shards ran slightly slower than on GCP (max 560 s against 449–526 s), so the run took 609 s against 506–566 s. Idle stop powered off all three primaries before the run (`User initiated`, 2026-12-03 10:27Z).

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

```bash
aws ec2 terminate-instances --region <r> --instance-ids <id>
```

Then remove the runner registrations (`gh api repos/ZenUml/conf-app/actions/runners`), the webhook, the Lambda, the schedule and the roles. (The Spot instances of 2026-11-24..12-03 had persistent Spot requests, which relaunch a terminated instance; their requests were cancelled before they were terminated.)

## Cost

Charged against the Activate credit. Estimates from list prices on 2026-12-03, not charges:

- `m6i.8xlarge` On-Demand: $1.536 an hour in us-east-1, us-west-2 and us-east-2, $1.92 in ap-southeast-2 (the standby, normally stopped);
- a daily run plus the 10-minute idle tail is about 30 minutes on each of the three primaries: about $2.30 a day, about $70 a month;
- 4 × 200 GB gp3: about $67 a month in all, even when stopped;
- total about $137 a month, against about $80–90 a month for the Spot pool ($0.37–0.86 an hour per instance plus 3 disks), which in practice did not deliver 48 runners.
