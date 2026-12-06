// Pool-waking logic of conf-ci-waker, free of AWS SDK imports so scripts/ci can test it
// against a fake EC2 (scripts/ci/aws-runner-waker.node-test.mjs). index.mjs wires it to EC2.
//
// api.list()        -> [{ region, id, state, role: "primary" | "standby", lastQueued }]
// api.start(vm)     StartInstances for one instance (throws the AWS error)
// api.tag(vm, now)  sets gha-last-queued = now
//
// Two problems from run 47052520346 (2026-12-03) shape it:
// - Burst: 48 queued shards arrive as 48 concurrent webhook calls. Each one used to call
//   StartInstances on every stopped instance, and us-east-1 throttled (RequestLimitExceeded).
//   Now each call first waits a random 0..coalesceMs, then reads the state once: the first
//   call to finish waiting starts the instance, and the others see it `pending` and skip it.
//   Throttling errors are retried with exponential backoff and full jitter.
// - Capacity: ap-southeast-2 had no Spot capacity (InsufficientInstanceCapacity,
//   MaxSpotInstanceCountExceeded). A `standby` instance (another region, pool.sh) is started
//   only when a primary start fails with such an error, so the pool still gets 48 runners.

const THROTTLING = new Set(["RequestLimitExceeded", "Throttling", "ThrottlingException", "TooManyRequestsException"]);
const CAPACITY = new Set([
	"InsufficientInstanceCapacity",
	"InsufficientCapacity",
	"MaxSpotInstanceCountExceeded",
	"SpotMaxPriceTooLow",
]);

export const isThrottling = (err) => THROTTLING.has(err?.name ?? err?.Code);
export const isCapacityError = (err) => CAPACITY.has(err?.name ?? err?.Code);

// Retries only throttling. Delay before retry i (0-based) is random() * baseMs * 2^i.
export async function withBackoff(fn, { sleep, random = Math.random, attempts = 4, baseMs = 250 } = {}) {
	for (let i = 0; ; i++) {
		try {
			return await fn();
		} catch (err) {
			if (!isThrottling(err) || i >= attempts - 1) throw err;
			const ms = Math.round(random() * baseMs * 2 ** i);
			if (ms > 0) await sleep(ms);
		}
	}
}

async function startIfStopped(api, vm, opts) {
	if (vm.state !== "stopped") return { vm, text: `${vm.id} ${vm.state}` };
	try {
		await withBackoff(() => api.start(vm), opts);
		return { vm, text: `${vm.id} stopped -> start` };
	} catch (err) {
		// `stopping` races and capacity misses are retried by the 5-minute sweep.
		console.error(vm.id, err.name, err.message);
		return { vm, err, text: `${vm.id} start failed (${err.name})` };
	}
}

export async function wakePool(
	api,
	{ now, mode, windowSeconds = 900, sleep, random = Math.random, coalesceMs = 1500, jitterMs } = {},
) {
	const opts = { sleep, random };
	if (mode === "webhook") {
		const wait = jitterMs ? jitterMs() : Math.round(random() * coalesceMs);
		if (wait > 0) await sleep(wait);
	}
	const vms = await withBackoff(() => api.list(), opts);
	const due = (vm) => mode === "webhook" || now - vm.lastQueued <= windowSeconds;
	const primaries = vms.filter((vm) => vm.role !== "standby");
	const standbys = vms.filter((vm) => vm.role === "standby");

	const results = await Promise.all(primaries.filter(due).map((vm) => startIfStopped(api, vm, opts)));
	const capacityMiss = results.some((r) => r.err && isCapacityError(r.err));
	const fallback = capacityMiss
		? await Promise.all(standbys.filter(due).map((vm) => startIfStopped(api, vm, opts)))
		: standbys.map((vm) => ({ vm, text: `${vm.id} ${vm.state}` }));

	let tagFailures = 0;
	if (mode === "webhook") {
		// Best effort: the tag only guards idle power-off and feeds the sweep.
		const tagged = await Promise.allSettled(
			vms.filter((vm) => now - vm.lastQueued > 60).map((vm) => withBackoff(() => api.tag(vm, now), opts)),
		);
		for (const t of tagged) if (t.status === "rejected") (tagFailures += 1), console.error(t.reason);
	}
	const skipped = mode === "sweep" ? primaries.filter((vm) => !due(vm)).map((vm) => `${vm.id} ${vm.state}, last queued ${now - vm.lastQueued}s ago`) : [];
	const summary = [...results.map((r) => r.text), ...skipped, ...fallback.map((r) => `standby ${r.text}`)].join("; ");
	return { summary, tagFailures, started: results.length + fallback.length };
}
