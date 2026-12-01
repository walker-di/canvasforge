// CF-303: VideoDecodeSession on its own, with a fake mediabunny sink, for failure paths a real clip
// cannot trigger on demand (a decode error while stepping forward).
import type { Input, VideoSample, VideoSampleSink, EncodedPacketSink } from 'mediabunny';
import { describe, expect, it } from 'vitest';
import { VideoDecodeSession, type DecodeCounters } from '../src/decoder.js';

interface FakeSample {
	timestamp: number;
	closed: boolean;
	close(): void;
}

function fakeSample(timestamp: number, closed: number[]): FakeSample {
	return {
		timestamp,
		closed: false,
		close() {
			this.closed = true;
			closed.push(timestamp);
		}
	};
}

/** A session over a fake sink whose iterator yields `timestamps`, then throws `Decoding error.`. */
function failingSession(timestamps: number[], counters: DecodeCounters, closed: number[]): VideoDecodeSession {
	const sink = {
		async *samples(start: number) {
			for (const t of timestamps) if (t >= start - 1e-9 || t === timestamps[0]) yield fakeSample(t, closed) as unknown as VideoSample;
			throw new Error('Decoding error.');
		}
	} as unknown as VideoSampleSink;
	const packets = { getKeyPacket: async () => null } as unknown as EncodedPacketSink;
	const input = { dispose() {} } as unknown as Input;
	// The constructor is private (sessions come from VideoDecodeSession.open); a fake sink needs it directly.
	const Session = VideoDecodeSession as unknown as new (...args: unknown[]) => VideoDecodeSession;
	return new Session('fake', input, sink, packets, counters);
}

describe('VideoDecodeSession', () => {
	it('closes the frame it holds when decoding fails while stepping forward', async () => {
		const counters: DecodeCounters = { samples: 0, seeks: 0, open: 0 };
		const closed: number[] = [];
		const session = failingSession([0, 0.1], counters, closed);
		const first = await session.sampleAt(0);
		expect(first?.timestamp).toBe(0);
		session.closeSample(first as VideoSample);
		// Steps from the look-ahead (0.1): the next pull throws.
		await expect(session.sampleAt(0.5)).rejects.toThrow('Decoding error.');
		expect(counters.open).toBe(0);
		expect(closed.sort()).toEqual([0, 0.1]);
		await session.close();
		expect(counters.open).toBe(0);
	});

	it('closes the first sample when decoding fails right after a seek', async () => {
		const counters: DecodeCounters = { samples: 0, seeks: 0, open: 0 };
		const closed: number[] = [];
		const session = failingSession([0], counters, closed);
		await expect(session.sampleAt(0.3)).rejects.toThrow('Decoding error.');
		expect(counters).toMatchObject({ open: 0, seeks: 1 });
		expect(closed).toEqual([0]);
		await session.close();
	});
});
