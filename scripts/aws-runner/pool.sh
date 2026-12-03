# Sourced by the scripts in scripts/aws-runner. One line per instance: region, instance
# type, runner-name prefix, role. Each instance is an On-Demand m6i.8xlarge (32 vCPU, 128 GB);
# 16 runners per instance = 2 vCPU and 8 GB per shard, the density the GCP pool settled on
# (docs/ops/gcp-runner-pool.md#density). Quotas on the Diagramly AWS account (read
# 2026-12-03): 256 vCPU On-Demand (L-1216C47A) and 256 vCPU Spot (L-34B43A08) per region.
# Docs: docs/ops/aws-runner-pool.md
AWS_PROFILE=${AWS_PROFILE:-diagramly-bedrock}
export AWS_PROFILE
POOL_LABEL=aws-conf
POOL_TAG=conf-ci-pool
TOKEN_PARAM=/conf-ci/runner-token
WEBHOOK_SECRET_PARAM=/conf-ci/gha-webhook-secret
INSTANCE_ROLE=conf-ci-runner
WAKER_REGION=${WAKER_REGION:-ap-southeast-2}
WAKER_NAME=conf-ci-waker
REPO=${GITHUB_REPO:-ZenUml/conf-app}
RUNNERS_PER_INSTANCE=${RUNNERS:-16}
# Fourth field: `primary` (started for every queued job) or `standby` (started only when a
# primary start fails with a capacity error, e.g. InsufficientInstanceCapacity; waker/core.mjs).
# On-Demand, not Spot: on 2026-12-03 Spot had no capacity in ap-southeast-2 in 2 of 2 runs and
# reclaimed two instances mid-run (run 47077608822). ap-southeast-2 is the standby: a region of
# its own, so an On-Demand capacity miss in a primary region does not hit it too.
POOL_INSTANCES=(
	"us-east-1 m6i.8xlarge conf-aws-use1 primary"
	"us-west-2 m6i.8xlarge conf-aws-usw2 primary"
	"us-east-2 m6i.8xlarge conf-aws-use2 primary"
	"ap-southeast-2 m6i.8xlarge conf-aws-apse2 standby"
)

# Instance ID of the pool instance in a region (empty if none). Terminated ones are ignored.
pool_instance_id() {
	aws ec2 describe-instances --region "$1" \
		--filters "Name=tag:$POOL_TAG,Values=$POOL_LABEL" \
		"Name=instance-state-name,Values=pending,running,stopping,stopped" \
		--query 'Reservations[].Instances[].InstanceId' --output text
}
