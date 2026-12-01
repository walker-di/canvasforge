// Frame-exact decoding of one video asset with mediabunny (CF-303, exact mode).
import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input, VideoSampleSink, type InputVideoTrack, type VideoSample } from 'mediabunny';

/** Timestamps (seconds) closer than this are equal: WebM/MP4 time bases are far coarser. */
export const TIMESTAMP_EPSILON_S = 1e-7;

/** Counters shared by the decoders of one pipeline. */
export interface DecodeCounters {
	/** Samples pulled from mediabunny iterators (each one decoded once). */
	samples: number;
	/** Iterator (re)starts: a seek to the key frame at or before the target, plus decoding up to it. */
	seeks: number;
	/** Samples handed to the pipeline and not closed yet. */
	open: number;
}

/**
 * One open video asset: a mediabunny `Input` over the asset's bytes, its
 * primary video track and a forward `VideoSampleSink.samples()` iterator
 * (which owns the WebCodecs `VideoDecoder`).
 *
 * Strategy ({@link VideoDecodeSession.sampleAt}): the iterator yields every
 * sample in presentation order, so stepping forward reuses the running decoder
 * and decodes each frame once. The session keeps the next decoded sample as a
 * look-ahead (one open `VideoFrame` per session) to know where the current
 * frame ends. A target behind the current frame, or at the current frame
 * after it was handed out, restarts the iterator at the target (mediabunny
 * seeks to the key frame at or before it and decodes up to it). A target past
 * the look-ahead also restarts when a key frame lies after the look-ahead and
 * at or before the target, since decoding from that key frame is shorter than
 * stepping. Either way the sample returned is the last one whose timestamp is
 * `<= target` (the first sample when the target is before it), so in-order and
 * out-of-order requests give the same frame.
 */
export class VideoDecodeSession {
	private iterator: AsyncGenerator<VideoSample, void, unknown> | undefined;
	/** The decoded sample after the one last returned (open), `null` at the end of the stream. */
	private lookahead: VideoSample | null = null;
	/** Timestamp of the sample last returned. */
	private current: number | undefined;
	private closed = false;

	private constructor(
		readonly key: string,
		private readonly input: Input,
		private readonly sink: VideoSampleSink,
		private readonly packets: EncodedPacketSink,
		private readonly counters: DecodeCounters
	) {}

	/**
	 * Open `blob` (identified by `key`) for decoding.
	 * @throws Error when it has no video track or this browser cannot decode its codec.
	 */
	static async open(key: string, blob: Blob, counters: DecodeCounters): Promise<VideoDecodeSession> {
		const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
		try {
			const track: InputVideoTrack | null = await input.getPrimaryVideoTrack();
			if (!track) throw new Error('the file has no video track');
			if (!(await track.canDecode())) throw new Error(`its codec "${track.codec ?? 'unknown'}" cannot be decoded in this browser`);
			return new VideoDecodeSession(key, input, new VideoSampleSink(track), new EncodedPacketSink(track), counters);
		} catch (error) {
			input.dispose();
			throw error;
		}
	}

	/** Timestamp (s) of the sample last returned while the iterator runs (`undefined` before the first or after a restart failed). */
	get position(): number | undefined {
		return this.iterator !== undefined ? this.current : undefined;
	}

	/** Whether a forward iterator (a live `VideoDecoder`) is running. */
	get decoding(): boolean {
		return this.iterator !== undefined;
	}

	/** Timestamp (s) of the sample after the one last returned: where that frame ends (`Infinity` at the end of the stream). */
	get nextTimestamp(): number {
		return this.lookahead ? this.lookahead.timestamp : Infinity;
	}

	/** Close a sample returned by {@link sampleAt} (keeps the open-sample counter exact). */
	closeSample(sample: VideoSample): void {
		sample.close();
		this.counters.open--;
	}

	private async pull(): Promise<VideoSample | null> {
		const iterator = this.iterator;
		if (!iterator) return null;
		const result = await iterator.next();
		if (result.done) return null;
		this.counters.samples++;
		this.counters.open++;
		return result.value;
	}

	private async stop(): Promise<void> {
		if (this.lookahead) this.closeSample(this.lookahead);
		this.lookahead = null;
		this.current = undefined;
		const iterator = this.iterator;
		this.iterator = undefined;
		await iterator?.return();
	}

	/**
	 * The sample to show at `seconds` (see the class strategy). The caller
	 * owns it and must close it with {@link closeSample}. `null` when the
	 * track has no samples.
	 */
	async sampleAt(seconds: number): Promise<VideoSample | null> {
		if (this.closed) throw new Error('decoder closed');
		const lookahead = this.lookahead;
		let step = this.iterator !== undefined && this.current !== undefined && lookahead !== null && seconds >= lookahead.timestamp - TIMESTAMP_EPSILON_S;
		if (step && lookahead) {
			const key = await this.packets.getKeyPacket(seconds, { metadataOnly: true });
			if (key && key.timestamp > lookahead.timestamp + TIMESTAMP_EPSILON_S) step = false;
		}
		let candidate: VideoSample | null;
		if (step) {
			candidate = this.lookahead;
			this.lookahead = null;
		} else {
			await this.stop();
			this.iterator = this.sink.samples(seconds);
			this.counters.seeks++;
			candidate = await this.pull();
		}
		if (!candidate) {
			await this.stop();
			return null;
		}
		try {
			for (;;) {
				const next = await this.pull();
				if (!next) {
					this.lookahead = null;
					break;
				}
				if (next.timestamp <= seconds + TIMESTAMP_EPSILON_S) {
					this.closeSample(candidate);
					candidate = next;
					continue;
				}
				this.lookahead = next;
				break;
			}
		} catch (error) {
			// A decode error while stepping: the candidate is owned by nobody else, so close it here
			// (stop() only sees the look-ahead) and leave the session restartable.
			this.closeSample(candidate);
			await this.stop().catch(() => undefined);
			throw error;
		}
		this.current = candidate.timestamp;
		// Handed to the caller: it is counted as open until the caller closes it.
		return candidate;
	}

	/** Stop decoding and release the input. Idempotent. */
	async close(): Promise<void> {
		if (this.closed) return;
		this.closed = true;
		try {
			await this.stop();
		} finally {
			this.input.dispose();
		}
	}
}
