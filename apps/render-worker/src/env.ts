/**
 * Bindings and variables of the render Worker (see `wrangler.jsonc`).
 * Numeric variables are strings in Wrangler `vars`; {@link readConfig} parses them.
 */
import type { RenderJob } from './render-job.js';

export interface Env {
	/** One RenderJob Durable Object per `jobId` (`idFromName(jobId)`). */
	RENDER_JOB: DurableObjectNamespace<RenderJob>;
	/** Inputs (bundles) and outputs. */
	RENDERS: R2Bucket;
	/** HMAC secret shared with the host application (`wrangler secret put RENDER_SHARED_SECRET`). */
	RENDER_SHARED_SECRET?: string;
	/** The previous secret while rotating (optional; both are accepted). */
	RENDER_SHARED_SECRET_PREVIOUS?: string;
	/** Alarm period while a job runs, ms (default 3000). */
	POLL_INTERVAL_MS?: string;
	/** Wall-clock limit of a job from POST to output, seconds (default 900, the render-server's 15 min). */
	JOB_TIMEOUT_S?: string;
	/** How long the container may take to answer `/health` after a start, seconds (default 300). */
	START_TIMEOUT_S?: string;
	/** How long a finished job and its output are kept, seconds (default 86400). */
	OUTPUT_TTL_S?: string;
	/** How long an expired job's record is kept (so its `jobId` stays taken), seconds (default 2592000). */
	TOMBSTONE_TTL_S?: string;
	/** Container instance type passed to `ctx.container.start` (default `standard-4`; empty = the application's). */
	CONTAINER_INSTANCE?: string;
}

/** Parsed configuration. */
export interface RenderWorkerConfig {
	pollIntervalMs: number;
	jobTimeoutMs: number;
	startTimeoutMs: number;
	outputTtlMs: number;
	tombstoneTtlMs: number;
	instance: string | undefined;
}

function seconds(value: string | undefined, fallback: number, min: number): number {
	const parsed = value === undefined || value.trim() === '' ? fallback : Number(value);
	return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
}

/** Read the variables with their defaults (an invalid value falls back to the default). */
export function readConfig(env: Env): RenderWorkerConfig {
	const instance = env.CONTAINER_INSTANCE ?? 'standard-4';
	return {
		pollIntervalMs: seconds(env.POLL_INTERVAL_MS, 3000, 100),
		jobTimeoutMs: seconds(env.JOB_TIMEOUT_S, 900, 1) * 1000,
		startTimeoutMs: seconds(env.START_TIMEOUT_S, 300, 1) * 1000,
		outputTtlMs: seconds(env.OUTPUT_TTL_S, 86_400, 1) * 1000,
		tombstoneTtlMs: seconds(env.TOMBSTONE_TTL_S, 2_592_000, 1) * 1000,
		instance: instance.trim() === '' ? undefined : instance.trim()
	};
}
