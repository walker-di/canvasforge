import { describe, expect, test } from 'vitest';
import { multipartBoundaryOf, parseMultipart } from '../src/multipart.js';
import { multipartBody } from './helpers.js';

const enc = new TextEncoder();

describe('parseMultipart', () => {
	test('parts are views into the body: the bundle is never copied', () => {
		const bundle = new Uint8Array(100_000).map((_, i) => i % 253);
		const { body, contentType } = multipartBody({ jobId: 'a', output: { kind: 'pdf' } }, bundle);
		const parts = parseMultipart(body, contentType)!;
		expect(parts.map((part) => [part.name, part.filename])).toEqual([
			['options', undefined],
			['bundle', 'b.cfz']
		]);
		const file = parts[1]!.data;
		expect(file.buffer).toBe(body.buffer);
		expect(file.length).toBe(bundle.length);
		expect(file).toEqual(bundle);
		expect(new TextDecoder().decode(parts[0]!.data)).toBe('{"jobId":"a","output":{"kind":"pdf"}}');
	});

	test('a bundle that contains CRLF and dashes is kept whole; a preamble is skipped; quoted boundaries work', () => {
		const tricky = enc.encode('\r\n--\r\n----xx\r\n--bound\r\n');
		const plain = enc.encode(`preamble\r\n--b0\r\nContent-Disposition: form-data; name="bundle"; filename="b"\r\n\r\n`);
		const end = enc.encode('\r\n--b0--\r\n');
		const ok = parseMultipart(new Uint8Array([...plain, ...tricky, ...end]), 'multipart/form-data; boundary="b0"')!;
		expect(ok).toHaveLength(1);
		expect(ok[0]!.data).toEqual(tricky);
	});

	test('malformed forms are refused', () => {
		const good = multipartBody({}, new Uint8Array([1, 2, 3]));
		const text = new TextDecoder().decode(good.body);
		expect(parseMultipart(good.body, 'multipart/form-data')).toBe(null); // no boundary
		expect(parseMultipart(enc.encode('nothing here'), good.contentType)).toBe(null);
		expect(parseMultipart(enc.encode(text.slice(0, -8)), good.contentType)).toBe(null); // no closing delimiter
		expect(parseMultipart(enc.encode(text.replace('Content-Disposition: form-data; name="options"', 'X-Other: y')), good.contentType)).toBe(null);
		expect(parseMultipart(enc.encode(text.replace('form-data; name="options"', 'attachment; name="options"')), good.contentType)).toBe(null);
		expect(parseMultipart(enc.encode(text.replace('name="options"', `x="${'a'.repeat(20_000)}"; name="options"`)), good.contentType)).toBe(null);
	});

	test('boundary parameter', () => {
		expect(multipartBoundaryOf('multipart/form-data; boundary=abc')).toBe('abc');
		expect(multipartBoundaryOf('multipart/form-data; charset=utf-8; BOUNDARY="a b"')).toBe('a b');
		expect(multipartBoundaryOf('multipart/form-data')).toBe(null);
	});
});
