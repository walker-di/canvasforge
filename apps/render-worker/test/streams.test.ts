import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import { parseRange, renderForm, streamToR2, UploadCancelled } from '../src/streams.js';

const MiB = 1024 * 1024;

/** A stream of `bytes` in chunks of `chunk` bytes (odd sizes, so part boundaries fall inside chunks). */
function streamOf(bytes: Uint8Array, chunk = 333_333): ReadableStream<Uint8Array> {
	let offset = 0;
	return new ReadableStream({
		pull(controller) {
			if (offset >= bytes.length) return controller.close();
			controller.enqueue(bytes.slice(offset, offset + chunk));
			offset += chunk;
		}
	});
}

const pattern = (size: number): Uint8Array => {
	const out = new Uint8Array(size);
	for (let i = 0; i < size; i++) out[i] = (i * 31 + (i >> 11)) % 256;
	return out;
};

/** SHA-256 hex: large byte arrays are compared by digest (a deep equal of megabytes is slow and memory hungry). */
async function digest(bytes: Uint8Array | ArrayBuffer): Promise<string> {
	return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

describe('streamToR2', () => {
	test('a known size up to the single-put limit is one put', async () => {
		const bytes = pattern(100_000);
		expect(await streamToR2(env.RENDERS, 's/one', streamOf(bytes), { size: bytes.length, contentType: 'image/png' })).toEqual({ bytes: 100_000, multipart: false });
		const object = await env.RENDERS.get('s/one');
		expect(object!.httpMetadata?.contentType).toBe('image/png');
		expect(new Uint8Array(await object!.arrayBuffer())).toEqual(bytes);
	});

	test('larger outputs go through equal parts of a multipart upload, one part in memory', async () => {
		const bytes = pattern(11 * MiB + 17);
		const result = await streamToR2(env.RENDERS, 's/multi', streamOf(bytes), { size: bytes.length, singlePutMaxBytes: 5 * MiB, partBytes: 5 * MiB, contentType: 'video/mp4' });
		expect(result).toEqual({ bytes: bytes.length, multipart: true });
		const object = await env.RENDERS.get('s/multi');
		expect(object!.size).toBe(bytes.length);
		expect(await digest(await object!.arrayBuffer())).toBe(await digest(bytes));
	});

	test('a stream shorter than its Content-Length fails and writes nothing', async () => {
		const bytes = pattern(6 * MiB);
		await expect(streamToR2(env.RENDERS, 's/short', streamOf(bytes), { size: bytes.length + 1, singlePutMaxBytes: 1, partBytes: 5 * MiB })).rejects.toThrow(/expected/u);
		expect(await env.RENDERS.head('s/short')).toBe(null);
		// Miniflare's local R2 logs "Network connection lost" as an uncaught rejection inside the runtime for this
		// aborted put; the Worker's own promises all settle (the call rejects and nothing is stored).
		await expect(streamToR2(env.RENDERS, 's/short-put', streamOf(pattern(10)), { size: 11 })).rejects.toThrow();
		expect(await env.RENDERS.head('s/short-put')).toBe(null);
	});

	test('cancelled() stops the upload and aborts it', async () => {
		let parts = 0;
		const bytes = pattern(11 * MiB);
		await expect(
			streamToR2(env.RENDERS, 's/cancel', streamOf(bytes), { size: null, partBytes: 5 * MiB, cancelled: () => ++parts > 1 })
		).rejects.toBeInstanceOf(UploadCancelled);
		expect(await env.RENDERS.head('s/cancel')).toBe(null);
		await expect(streamToR2(env.RENDERS, 's/cancel-put', streamOf(pattern(10)), { size: 10, cancelled: () => true })).rejects.toBeInstanceOf(UploadCancelled);
		expect(await env.RENDERS.head('s/cancel-put')).toBe(null);
	});

	test('an empty output of unknown size is an empty object', async () => {
		expect(await streamToR2(env.RENDERS, 's/empty', streamOf(new Uint8Array(0)), { size: null })).toEqual({ bytes: 0, multipart: true });
		expect((await env.RENDERS.head('s/empty'))!.size).toBe(0);
	});
});

describe('renderForm', () => {
	test('streams options + bundle as multipart/form-data of exactly the announced length', async () => {
		const bundle = pattern(200_000);
		const options = JSON.stringify({ output: { kind: 'pdf' }, variables: { name: 'A "quoted" value' } });
		const form = renderForm(options, streamOf(bundle, 4096), bundle.length);
		const request = new Request('http://container/render', { method: 'POST', headers: { 'content-type': form.contentType }, body: form.body });
		const raw = new Uint8Array(await request.arrayBuffer());
		await form.pump;
		expect(raw.length).toBe(form.length);
		const parsed = await new Request('http://x/', { method: 'POST', headers: { 'content-type': form.contentType }, body: raw }).formData();
		expect(parsed.get('options')).toBe(options);
		expect(await digest(await (parsed.get('bundle') as File).arrayBuffer())).toBe(await digest(bundle));
		expect([...parsed.keys()]).toEqual(['options', 'bundle']);
	});

	test('abort() releases the bundle stream when the container answered without reading the body', async () => {
		let cancelled: unknown = null;
		let pulled = 0;
		const bundle = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled++;
				controller.enqueue(new Uint8Array(64 * 1024));
			},
			cancel(reason) {
				cancelled = reason ?? 'cancelled';
			}
		});
		const form = renderForm('{}', bundle, 10 * MiB);
		// Nobody reads form.body (a 429 before the body): the pump waits on backpressure until abort.
		await form.abort(new Error('the render container answered 429'));
		expect(cancelled).toBeInstanceOf(Error);
		await expect(form.pump).rejects.toThrow();
		expect(pulled).toBeLessThan(4);
	});

	test('abort() after the bundle reader was taken cancels it too', async () => {
		let cancelled = false;
		const bundle = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.enqueue(new Uint8Array(1024));
			},
			cancel() {
				cancelled = true;
			}
		});
		const form = renderForm('{}', bundle, 10 * MiB);
		const reader = form.body.getReader();
		await reader.read(); // head written, the pump now reads the bundle
		await reader.read();
		await form.abort(new Error('stop'));
		expect(cancelled).toBe(true);
		await expect(form.pump).rejects.toThrow();
		reader.releaseLock();
	});

	test('a bundle stream of the wrong length errors the body', async () => {
		const form = renderForm('{}', streamOf(pattern(10)), 11);
		await expect(new Response(form.body).arrayBuffer()).rejects.toThrow();
	});
});

describe('parseRange', () => {
	test.each([
		[null, 10, null],
		['bytes=0-0', 10, { offset: 0, length: 1 }],
		['bytes=2-4', 10, { offset: 2, length: 3 }],
		['bytes=5-', 10, { offset: 5, length: 5 }],
		['bytes=-4', 10, { offset: 6, length: 4 }],
		['bytes=-40', 10, { offset: 0, length: 10 }],
		['bytes=3-999', 10, { offset: 3, length: 7 }],
		['bytes=10-', 10, 'unsatisfiable'],
		['bytes=-0', 10, 'unsatisfiable'],
		['bytes=0-', 0, 'unsatisfiable'],
		['bytes=4-2', 10, null],
		['bytes=-', 10, null],
		['bytes=0-1,3-4', 10, null],
		['pages=1-2', 10, null],
		['bytes=a-b', 10, null]
	])('%s of %i bytes', (header, size, expected) => {
		expect(parseRange(header, size)).toEqual(expected);
	});
});
