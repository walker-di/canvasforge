import { createHmac, createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
	EMPTY_BODY_SHA256,
	RENDER_SIGNATURE_TOLERANCE_S,
	bodySha256Hex,
	parseRenderSignature,
	renderSignaturePayload,
	signRenderRequest,
	verifyRenderSignature
} from '../src/index.js';

const secret = 'test-secret-not-a-real-one';
const body = JSON.stringify({ jobId: 'job-1', inputKey: 'inputs/a.cfz', output: { kind: 'video', format: 'mp4' } });
const now = 1_800_000_000;

describe('render request signatures (CF-406, D13)', () => {
	test('matches an independent HMAC-SHA256 of "<t>.<METHOD>.<path>.<sha256(body)>"', async () => {
		const header = await signRenderRequest({ secret, method: 'post', path: '/jobs', body, now });
		const bodyHash = createHash('sha256').update(body).digest('hex');
		const expected = createHmac('sha256', secret).update(`${now}.POST./jobs.${bodyHash}`).digest('hex');
		expect(header).toBe(`t=${now},v1=${expected}`);
		expect(renderSignaturePayload(now, 'post', '/jobs', bodyHash)).toBe(`${now}.POST./jobs.${bodyHash}`);
	});

	test('an empty body hashes the empty string; bytes, strings and a precomputed hash agree', async () => {
		expect(await bodySha256Hex(null)).toBe(EMPTY_BODY_SHA256);
		expect(await bodySha256Hex(undefined)).toBe(createHash('sha256').update('').digest('hex'));
		const bytes = new TextEncoder().encode(body);
		const fromString = await signRenderRequest({ secret, method: 'POST', path: '/jobs', body, now });
		expect(await signRenderRequest({ secret, method: 'POST', path: '/jobs', body: bytes, now })).toBe(fromString);
		expect(await signRenderRequest({ secret, method: 'POST', path: '/jobs', body: bytes.buffer, now })).toBe(fromString);
		expect(await signRenderRequest({ secret, method: 'POST', path: '/jobs', bodySha256: await bodySha256Hex(bytes), now })).toBe(fromString);
	});

	test('accepts the signed request inside the window and returns its timestamp', async () => {
		const header = await signRenderRequest({ secret, method: 'GET', path: '/jobs/job-1', now });
		expect(await verifyRenderSignature({ secret, header, method: 'GET', path: '/jobs/job-1', now })).toEqual({ ok: true, timestamp: now });
		// Both edges of the 300 s window, either way round.
		for (const offset of [-RENDER_SIGNATURE_TOLERANCE_S, RENDER_SIGNATURE_TOLERANCE_S]) {
			expect((await verifyRenderSignature({ secret, header, method: 'GET', path: '/jobs/job-1', now: now + offset })).ok).toBe(true);
		}
	});

	test('refuses a timestamp more than 300 s away (replay after the window, clock skew)', async () => {
		const header = await signRenderRequest({ secret, method: 'GET', path: '/jobs/job-1', now });
		for (const offset of [-301, 301, 86_400]) {
			expect(await verifyRenderSignature({ secret, header, method: 'GET', path: '/jobs/job-1', now: now + offset })).toEqual({ ok: false, reason: 'expired' });
		}
		expect(await verifyRenderSignature({ secret, header, method: 'GET', path: '/jobs/job-1', now: now + 30, toleranceSeconds: 10 })).toEqual({ ok: false, reason: 'expired' });
	});

	test('refuses a changed method, path, query, body or secret', async () => {
		const header = await signRenderRequest({ secret, method: 'POST', path: '/jobs', body, now });
		const mismatch = { ok: false, reason: 'mismatch' };
		expect(await verifyRenderSignature({ secret, header, method: 'PUT', path: '/jobs', body, now })).toEqual(mismatch);
		expect(await verifyRenderSignature({ secret, header, method: 'POST', path: '/jobs/', body, now })).toEqual(mismatch);
		expect(await verifyRenderSignature({ secret, header, method: 'POST', path: '/jobs?x=1', body, now })).toEqual(mismatch);
		expect(await verifyRenderSignature({ secret, header, method: 'POST', path: '/jobs', body: body.replace('mp4', 'webm'), now })).toEqual(mismatch);
		expect(await verifyRenderSignature({ secret, header, method: 'POST', path: '/jobs', body: null, now })).toEqual(mismatch);
		expect(await verifyRenderSignature({ secret: 'other-secret', header, method: 'POST', path: '/jobs', body, now })).toEqual(mismatch);
		// A tampered timestamp breaks the MAC too.
		const moved = header.replace(`t=${now}`, `t=${now + 1}`);
		expect(await verifyRenderSignature({ secret, header: moved, method: 'POST', path: '/jobs', body, now })).toEqual(mismatch);
		// One flipped hex digit.
		const last = header.at(-1) === '0' ? '1' : '0';
		expect(await verifyRenderSignature({ secret, header: header.slice(0, -1) + last, method: 'POST', path: '/jobs', body, now })).toEqual(mismatch);
	});

	test('refuses missing and malformed headers before any HMAC work', async () => {
		const request = { secret, method: 'GET', path: '/jobs/a', now };
		expect(await verifyRenderSignature({ ...request, header: null })).toEqual({ ok: false, reason: 'missing' });
		expect(await verifyRenderSignature({ ...request, header: '' })).toEqual({ ok: false, reason: 'missing' });
		const hex = 'a'.repeat(64);
		for (const header of ['v1=' + hex, `t=${now}`, `t=abc,v1=${hex}`, `t=${now},v1=${'a'.repeat(63)}`, `t=${now},v1=${'g'.repeat(64)}`, `t=${now},t=${now},v1=${hex}`, 'garbage', `t=${now},v1=${hex},${'x'.repeat(1100)}`]) {
			expect(await verifyRenderSignature({ ...request, header })).toEqual({ ok: false, reason: 'malformed' });
		}
		expect(parseRenderSignature(`t=${now},v0=zz,v1=${hex.toUpperCase()}`)).toEqual({ timestamp: now, signatures: [hex] });
	});

	test('key rotation: several secrets or several v1 entries', async () => {
		const header = await signRenderRequest({ secret: 'old-secret', method: 'DELETE', path: '/jobs/a', now });
		expect((await verifyRenderSignature({ secret: ['new-secret', 'old-secret'], header, method: 'DELETE', path: '/jobs/a', now })).ok).toBe(true);
		const fresh = await signRenderRequest({ secret: 'new-secret', method: 'DELETE', path: '/jobs/a', now });
		const both = `${header},v1=${fresh.split('v1=')[1]}`;
		expect((await verifyRenderSignature({ secret: 'new-secret', header: both, method: 'DELETE', path: '/jobs/a', now })).ok).toBe(true);
		expect((await verifyRenderSignature({ secret: 'third', header: both, method: 'DELETE', path: '/jobs/a', now })).ok).toBe(false);
	});

	test('rejects unusable arguments', async () => {
		await expect(signRenderRequest({ secret: '', method: 'GET', path: '/jobs', now })).rejects.toThrow(TypeError);
		await expect(signRenderRequest({ secret, method: 'GET', path: 'https://x.test/jobs', now })).rejects.toThrow(TypeError);
		await expect(signRenderRequest({ secret, method: 'G E T', path: '/jobs', now })).rejects.toThrow(TypeError);
		await expect(signRenderRequest({ secret, method: 'GET', path: '/jobs', now: 1.5 })).rejects.toThrow(TypeError);
		await expect(signRenderRequest({ secret, method: 'GET', path: '/jobs', bodySha256: 'XYZ', now })).rejects.toThrow(TypeError);
		await expect(verifyRenderSignature({ secret: [], header: 't=1,v1=' + 'a'.repeat(64), method: 'GET', path: '/jobs', now })).rejects.toThrow(TypeError);
		for (const badNow of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY]) {
			await expect(verifyRenderSignature({ secret, header: 't=1,v1=' + 'a'.repeat(64), method: 'GET', path: '/jobs', now: badNow })).rejects.toThrow(TypeError);
		}
		for (const badTolerance of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
			await expect(verifyRenderSignature({ secret, header: 't=1,v1=' + 'a'.repeat(64), method: 'GET', path: '/jobs', now, toleranceSeconds: badTolerance })).rejects.toThrow(TypeError);
		}
	});

	test('the example in apps/render-worker/README.md', async () => {
		const secretExample = 'example-secret-do-not-use';
		const exampleBody = '{"jobId":"demo-1","inputKey":"uploads/demo-1.cfz","output":{"kind":"video","format":"mp4"}}';
		expect(await bodySha256Hex(exampleBody)).toBe('355c159c1c465d5ab2d467d23c3868f476afcc73fbdb066ed300a533593d25a6');
		expect(await signRenderRequest({ secret: secretExample, method: 'POST', path: '/jobs', body: exampleBody, now: 1_800_000_000 })).toBe(
			't=1800000000,v1=d9a2ec23060caca594b4ed863a683be1ac4fc896f32dc588699c6eb7b1527368'
		);
		expect(await signRenderRequest({ secret: secretExample, method: 'GET', path: '/jobs/demo-1', now: 1_800_000_000 })).toBe(
			't=1800000000,v1=e4c11453e9f2648261fb6719e85917bc36e630f90832cf189cebfbec02c09488'
		);
	});

	test('defaults to the current clock', async () => {
		const header = await signRenderRequest({ secret, method: 'GET', path: '/jobs/a' });
		expect((await verifyRenderSignature({ secret, header, method: 'GET', path: '/jobs/a' })).ok).toBe(true);
	});
});
