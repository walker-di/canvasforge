/**
 * Streaming helpers: the bundle goes from R2 to the container and the output
 * from the container to R2 without holding the whole file in memory.
 */

/** Outputs up to this size are written with one `put`; larger ones (or of unknown size) with a multipart upload. */
export const SINGLE_PUT_MAX_BYTES = 90 * 1024 * 1024;

/** Part size of multipart uploads (R2: 5 MiB to 5 GiB, all parts but the last of equal size). */
export const MULTIPART_PART_BYTES = 16 * 1024 * 1024;

/** Options of {@link streamToR2}. */
export interface StreamToR2Options {
	/** Exact size when known (`Content-Length`); a stream of another length fails. */
	size?: number | null;
	contentType?: string;
	/** Override of {@link SINGLE_PUT_MAX_BYTES} (tests). */
	singlePutMaxBytes?: number;
	/** Override of {@link MULTIPART_PART_BYTES} (tests; R2 needs at least 5 MiB). */
	partBytes?: number;
	/** Checked between parts: `true` stops the upload (it is aborted, nothing is written). */
	cancelled?: () => boolean;
}

/** Result of {@link streamToR2}. */
export interface StreamToR2Result {
	bytes: number;
	/** Whether a multipart upload was used. */
	multipart: boolean;
}

/** Thrown by {@link streamToR2} when `cancelled()` turned true. */
export class UploadCancelled extends Error {
	constructor() {
		super('upload cancelled');
		this.name = 'UploadCancelled';
	}
}

/**
 * Write `body` to `bucket` at `key`. With a known `size` up to the single-put
 * limit the stream goes through a `FixedLengthStream` into one `put` (R2
 * needs the length up front); otherwise parts of `partBytes` are filled one at
 * a time and sent with a multipart upload, so memory stays at one part.
 * A failed or cancelled multipart upload is aborted.
 */
export async function streamToR2(bucket: R2Bucket, key: string, body: ReadableStream<Uint8Array>, options: StreamToR2Options = {}): Promise<StreamToR2Result> {
	const size = options.size ?? null;
	const singleMax = options.singlePutMaxBytes ?? SINGLE_PUT_MAX_BYTES;
	const partBytes = options.partBytes ?? MULTIPART_PART_BYTES;
	const httpMetadata = options.contentType ? { contentType: options.contentType } : undefined;
	if (size !== null && size <= singleMax) {
		const fixed = new FixedLengthStream(size);
		let pipeError: unknown = null;
		const pipe = body.pipeTo(fixed.writable).catch((error: unknown) => {
			pipeError = error ?? new Error('the output stream failed');
		});
		let object: R2Object | null;
		let putFailed = false;
		try {
			object = await bucket.put(key, fixed.readable, httpMetadata ? { httpMetadata } : undefined);
		} catch (error) {
			putFailed = true;
			await fixed.readable.cancel(error).catch(() => undefined);
			if (!fixed.readable.locked) await pipe;
			throw error;
		} finally {
			if (!putFailed) await pipe;
		}
		if (pipeError !== null) {
			await bucket.delete(key);
			throw pipeError;
		}
		if (options.cancelled?.()) {
			await bucket.delete(key);
			throw new UploadCancelled();
		}
		return { bytes: object?.size ?? size, multipart: false };
	}
	const upload = await bucket.createMultipartUpload(key, httpMetadata ? { httpMetadata } : undefined);
	const reader = body.getReader();
	const parts: R2UploadedPart[] = [];
	let total = 0;
	try {
		let buffer = new Uint8Array(partBytes);
		let filled = 0;
		let done = false;
		while (!done) {
			const chunk = await reader.read();
			if (chunk.done) {
				done = true;
			} else {
				let offset = 0;
				const bytes = chunk.value;
				while (offset < bytes.length) {
					const take = Math.min(partBytes - filled, bytes.length - offset);
					buffer.set(bytes.subarray(offset, offset + take), filled);
					filled += take;
					offset += take;
					if (filled === partBytes) {
						if (options.cancelled?.()) throw new UploadCancelled();
						parts.push(await upload.uploadPart(parts.length + 1, buffer));
						total += filled;
						buffer = new Uint8Array(partBytes);
						filled = 0;
					}
				}
			}
		}
		if (filled > 0 || parts.length === 0) {
			if (options.cancelled?.()) throw new UploadCancelled();
			parts.push(await upload.uploadPart(parts.length + 1, buffer.subarray(0, filled)));
			total += filled;
		}
		if (size !== null && total !== size) throw new Error(`the output stream had ${total} bytes, expected ${size}`);
		if (options.cancelled?.()) throw new UploadCancelled();
		await upload.complete(parts);
		return { bytes: total, multipart: true };
	} catch (error) {
		await reader.cancel().catch(() => undefined);
		await upload.abort().catch(() => undefined);
		throw error;
	}
}

const encoder = new TextEncoder();

/** A boundary that cannot occur by chance in the bundle (random, 32 hex digits). */
export function multipartBoundary(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	return `----canvasforge${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The render-server's `POST /render` form (`options` JSON, then the `bundle`
 * file) as a stream of known length: head + R2 object body + tail, through a
 * `FixedLengthStream` so the request carries `Content-Length` and the
 * render-server's body limit applies before it buffers anything.
 */
export function renderForm(
	options: string,
	bundle: ReadableStream<Uint8Array>,
	bundleSize: number,
	boundary = multipartBoundary()
): { body: ReadableStream<Uint8Array>; contentType: string; length: number; pump: Promise<void>; abort: (reason?: unknown) => Promise<void> } {
	const head = encoder.encode(
		`--${boundary}\r\nContent-Disposition: form-data; name="options"\r\nContent-Type: application/json\r\n\r\n${options}\r\n` +
			`--${boundary}\r\nContent-Disposition: form-data; name="bundle"; filename="bundle.cfz"\r\nContent-Type: application/zip\r\n\r\n`
	);
	const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
	const length = head.length + bundleSize + tail.length;
	const fixed = new FixedLengthStream(length);
	const writer = fixed.writable.getWriter();
	let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
	let aborted = false;
	const pump = (async () => {
		try {
			await writer.write(head);
			if (aborted) throw new Error('the render form was aborted');
			reader = bundle.getReader();
			for (;;) {
				const chunk = await reader.read();
				if (chunk.done) break;
				await writer.write(chunk.value);
			}
			if (aborted) throw new Error('the render form was aborted');
			await writer.write(tail);
			await writer.close();
		} catch (error) {
			// Not awaited: an abort waits for a write that is blocked on backpressure.
			writer.abort(error).catch(() => undefined);
			await reader?.cancel(error).catch(() => undefined);
			throw error;
		}
	})();
	// Observed by the caller; this keeps an early failure from being reported as unhandled before it awaits.
	pump.catch(() => undefined);
	/**
	 * Stop sending: cancel the bundle stream (the R2 object body) and abort the
	 * form. For an answer that came before the body was read (429, 401, …),
	 * which would otherwise leave the pump waiting on backpressure forever.
	 */
	const abort = async (reason?: unknown): Promise<void> => {
		if (aborted) return;
		aborted = true;
		writer.abort(reason).catch(() => undefined); // not awaited, as above
		await (reader ? reader.cancel(reason) : bundle.cancel(reason)).catch(() => undefined);
	};
	return { body: fixed.readable, contentType: `multipart/form-data; boundary=${boundary}`, length, pump, abort };
}

/** Parsed single `Range: bytes=…` header. */
export type ByteRange = { offset: number; length: number } | 'unsatisfiable' | null;

/**
 * Parse a `Range` header against an object of `size` bytes: one range of
 * `bytes=a-b`, `bytes=a-` or `bytes=-n`. `null` means "send the whole object"
 * (no header, another unit, several ranges or a malformed value, which RFC 9110
 * lets a server ignore); `'unsatisfiable'` means 416.
 */
export function parseRange(header: string | null, size: number): ByteRange {
	if (header === null) return null;
	const match = /^bytes=(\d*)-(\d*)$/u.exec(header.trim());
	if (!match) return null;
	const [, first, last] = match as unknown as [string, string, string];
	if (first === '' && last === '') return null;
	if (first === '') {
		const suffix = Number(last);
		if (suffix === 0 || size === 0) return 'unsatisfiable';
		const length = Math.min(suffix, size);
		return { offset: size - length, length };
	}
	const start = Number(first);
	if (start >= size) return 'unsatisfiable';
	const end = last === '' ? size - 1 : Math.min(Number(last), size - 1);
	if (end < start) return null;
	return { offset: start, length: end - start + 1 };
}
