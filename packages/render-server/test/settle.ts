/**
 * Poll a job until `accept` holds (used by the Docker integration tests). Fails instead of hanging:
 * when the job reaches a final status that `accept` rejects (it can never change again), and when
 * `timeoutMs` passes.
 */
import type { JobInfo } from '../src/index.js';

const FINAL: readonly JobInfo['status'][] = ['succeeded', 'failed', 'cancelled'];

/** Default `accept`: any final status. */
export const finished = (job: JobInfo): boolean => FINAL.includes(job.status);

export async function settle(
	read: () => Promise<JobInfo>,
	accept: (job: JobInfo) => boolean = finished,
	{ timeoutMs = 10 * 60 * 1000, intervalMs = 500 }: { timeoutMs?: number; intervalMs?: number } = {}
): Promise<JobInfo> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const job = await read();
		if (accept(job)) return job;
		if (FINAL.includes(job.status)) throw new Error(`the job ended ${job.status} before the awaited state: ${JSON.stringify(job)}`);
		if (Date.now() >= deadline) throw new Error(`the job did not reach the awaited state within ${timeoutMs} ms: ${JSON.stringify(job)}`);
		await new Promise((resolve) => setTimeout(resolve, intervalMs));
	}
}
