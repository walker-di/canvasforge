// The job poller of the Docker integration tests: it must fail fast instead of polling until the 20 min
// test timeout when a job ends in a state the test does not wait for, or never gets there.
import { describe, expect, it } from 'vitest';
import type { JobInfo } from '../src/index.js';
import { settle } from './settle.js';

const job = (status: JobInfo['status'], stage: JobInfo['progress']['stage'] = 'unpack'): JobInfo => ({ id: 'j', status, progress: { stage, fraction: 0 } });

function sequence(...jobs: JobInfo[]): () => Promise<JobInfo> {
	let index = 0;
	return () => Promise.resolve(jobs[Math.min(index++, jobs.length - 1)]!);
}

describe('settle', () => {
	it('returns the first job the predicate accepts (default: a final status)', async () => {
		expect((await settle(sequence(job('queued'), job('running'), job('succeeded')), undefined, { intervalMs: 1 })).status).toBe('succeeded');
		const running = await settle(sequence(job('running', 'unpack'), job('running', 'render')), (j) => j.status === 'running' && j.progress.stage !== 'unpack', { intervalMs: 1 });
		expect(running.progress.stage).toBe('render');
	});

	it('fails at once when the job ends in a state the predicate rejects', async () => {
		const waitingForRunning = (j: JobInfo) => j.status === 'running' && j.progress.stage !== 'unpack';
		await expect(settle(sequence(job('running', 'unpack'), job('failed')), waitingForRunning, { intervalMs: 1, timeoutMs: 60_000 })).rejects.toThrow(/ended failed/);
	}, 2000);

	it('fails after the deadline when the job never gets there', async () => {
		await expect(settle(sequence(job('running')), undefined, { intervalMs: 5, timeoutMs: 50 })).rejects.toThrow(/within 50 ms/);
	}, 2000);
});
