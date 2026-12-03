// The producer's abort signal (CF-505 stress follow-up). `@hyperframes/producer` 0.9.107's
// `encodeWhileCapturing` builds `AbortSignal.any([input.abortSignal, stop.signal])` and adds an abort
// listener that closes over its input and is never removed. Node keeps such a composite alive (with the
// listener and everything it closes over) until one of its sources aborts, so a job signal that never
// aborts retained about 1 MB per successful MP4 job in the render server. The engine hands the producer
// a private signal that it aborts once the render settles. The producer here is a stand-in with that
// same pattern; no Chrome or FFmpeg runs.
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

const producer = vi.hoisted(() => ({
	/** One `WeakRef` per render to the input the leaking listener closes over. */
	inputs: [] as WeakRef<object>[],
	/** The signal each render received. */
	signals: [] as AbortSignal[],
	/** When set, the render waits for its signal to abort instead of finishing. */
	hang: false
}));

vi.mock('@hyperframes/producer', () => ({
	createRenderJob: () => ({ status: 'queued' as string, error: undefined as string | undefined }),
	resolveConfig: (config: unknown) => config,
	async executeRenderJob(job: { status: string; error?: string }, _projectDir: string, _outputPath: string, onProgress: (state: { progress: number }) => void, abortSignal?: AbortSignal) {
		producer.signals.push(abortSignal!);
		// As encodeWhileCapturing: a composite of the caller's signal and a private `stop` that is never
		// aborted on success, with a `once` listener that is never removed and holds the render input.
		const input = { abortSignal, headScripts: [new Uint8Array(1024 * 1024).fill(1)] };
		producer.inputs.push(new WeakRef(input));
		const stop = new AbortController();
		const signal = input.abortSignal ? AbortSignal.any([input.abortSignal, stop.signal]) : stop.signal;
		const nudge = (): void => void input.headScripts.length;
		signal.addEventListener('abort', nudge, { once: true });
		if (producer.hang) {
			await new Promise<void>((resolve) => {
				if (signal.aborted) resolve();
				else signal.addEventListener('abort', () => resolve(), { once: true });
			});
			job.status = 'cancelled';
			throw signal.reason;
		}
		await new Promise((resolve) => setImmediate(resolve));
		onProgress({ progress: 100 });
		job.status = 'complete';
	}
}));

const { hyperframesEngine } = await import('../src/engine.js');

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

/** Full GCs with turns in between (a `WeakRef` target lives at least until the end of the current job). */
async function collect(): Promise<void> {
	for (let round = 0; round < 6; round++) {
		gc();
		await new Promise((resolve) => setImmediate(resolve));
	}
}

const videoJob = (signal: AbortSignal) => ({ projectDir: '/nowhere', outputPath: '/nowhere/out.mp4', format: 'mp4' as const, fps: 30, quality: 'draft' as const, signal, onProgress: () => {} });

afterEach(() => {
	producer.inputs.length = 0;
	producer.signals.length = 0;
	producer.hang = false;
});

describe('hyperframesEngine: the signal handed to the producer', () => {
	it('lets the producer composite signal and its listener go after renders under a job signal that never aborts', async () => {
		const engine = hyperframesEngine();
		// One long-lived signal, as a server whose jobs all succeed.
		const outer = new AbortController();
		for (let i = 0; i < 5; i++) await engine.renderVideo(videoJob(outer.signal));
		expect(producer.inputs).toHaveLength(5);
		await collect();
		const retained = producer.inputs.filter((ref) => ref.deref() !== undefined).length;
		expect(retained, 'render inputs still reachable after GC').toBe(0);
		// The producer got a private signal, aborted once the render settled; the caller's stays untouched.
		expect(producer.signals.every((signal) => signal !== outer.signal && signal.aborted)).toBe(true);
		expect(outer.signal.aborted).toBe(false);
	});

	it('aborts the producer signal when the job signal aborts mid-render', async () => {
		producer.hang = true;
		const engine = hyperframesEngine();
		const outer = new AbortController();
		const render = engine.renderVideo(videoJob(outer.signal));
		await vi.waitFor(() => expect(producer.signals).toHaveLength(1));
		expect(producer.signals[0]!.aborted).toBe(false);
		const reason = new Error('cancelled by the caller');
		outer.abort(reason);
		await expect(render).rejects.toBe(reason);
		expect(producer.signals[0]!.aborted).toBe(true);
		expect(producer.signals[0]!.reason).toBe(reason);
	});

	it('does not start the producer when the job signal is already aborted', async () => {
		const engine = hyperframesEngine();
		const outer = new AbortController();
		outer.abort(new Error('too late'));
		await expect(engine.renderVideo(videoJob(outer.signal))).rejects.toThrow('too late');
		expect(producer.signals).toHaveLength(0);
	});
});
