// CF-405: a seeded, deterministic mutation fuzz of unpackBundle. Valid bundles (stored, deflated, with a data
// descriptor and a directory entry) are mutated byte by byte, field by field and by splicing; every result must
// either unpack to a valid, hash-consistent bundle or reject with a BundleError, quickly, and never with any other
// error type. The same seed always produces the same mutations and the same outcomes.
import { describe, expect, it } from 'vitest';
import { BundleError, mulberry32, packBundle, parseDocument, sha256Hex, unpackBundle, type CFDocument } from '../src/index.js';
import { doc, identity, scene } from './helpers.js';
import { buildZip, fakePng } from './zip-builder.js';

const PNG_A = fakePng('fuzz-a', 4, 3);
const PNG_B = fakePng('fuzz-b', 2, 2);

function source(): CFDocument {
	const image = (id: string, assetId: string) => ({ id, type: 'image' as const, visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId, width: 4, height: 3, fit: 'cover' as const });
	return doc([scene('s1', 1000, [image('n1', 'a'), image('n2', 'b')])], {
		assets: {
			a: { id: 'a', kind: 'image', src: 'https://example.com/a.png', mime: 'image/png' },
			b: { id: 'b', kind: 'image', src: 'https://example.com/b.png', mime: 'image/png' }
		}
	});
}

async function seeds(): Promise<Uint8Array[]> {
	const packed = await packBundle(source(), async (asset) => (asset.id === 'a' ? PNG_A : PNG_B));
	const { document } = await unpackBundle(packed);
	const json = JSON.stringify(document);
	const names = [`assets/${await sha256Hex(PNG_A)}.png`, `assets/${await sha256Hex(PNG_B)}.png`];
	const deflated = buildZip([
		{ name: 'document.json', data: json, method: 8 },
		{ name: names[0]!, data: PNG_A, method: 8, descriptor: 'signed' },
		{ name: names[1]!, data: PNG_B }
	]);
	const withDirectory = buildZip([
		{ name: 'assets/' },
		{ name: 'document.json', data: json },
		{ name: names[0]!, data: PNG_A, descriptor: 'unsigned' },
		{ name: names[1]!, data: PNG_B, method: 8 }
	]);
	return [packed, deflated, withDirectory];
}

/** Offsets of header fields worth corrupting: every local header, central record and the end record. */
function fieldOffsets(zip: Uint8Array): number[] {
	const offsets: number[] = [];
	for (let index = 0; index + 4 <= zip.length; index++) {
		const sig = zip[index]! | (zip[index + 1]! << 8) | (zip[index + 2]! << 16) | (zip[index + 3]! << 24);
		if (sig === 0x04034b50) for (const field of [4, 6, 8, 14, 18, 22, 26, 28]) offsets.push(index + field);
		if (sig === 0x02014b50) for (const field of [4, 8, 10, 16, 20, 24, 28, 30, 32, 34, 38, 42]) offsets.push(index + field);
		if (sig === 0x06054b50) for (const field of [4, 6, 8, 10, 12, 16, 20]) offsets.push(index + field);
	}
	return offsets;
}

const INTERESTING = [0, 1, 2, 7, 8, 0x7f, 0x80, 0xff, 0xffff, 0x10000, 0x7fffffff, 0xffffffff, 0xfffffff0];

function mutate(base: Uint8Array, random: () => number, fields: number[]): Uint8Array {
	const pick = (n: number): number => Math.floor(random() * n);
	const out = base.slice();
	switch (pick(6)) {
		case 0: {
			// Flip a few random bits anywhere.
			for (let count = 1 + pick(8); count > 0; count--) out[pick(out.length)]! ^= 1 << pick(8);
			return out;
		}
		case 1: {
			// Write an interesting 16- or 32-bit value into a header field.
			const at = fields[pick(fields.length)]!;
			const value = INTERESTING[pick(INTERESTING.length)]!;
			const width = random() < 0.5 ? 2 : 4;
			for (let k = 0; k < width && at + k < out.length; k++) out[at + k] = (value >>> (8 * k)) & 0xff;
			return out;
		}
		case 2:
			// Truncate.
			return out.subarray(0, pick(out.length));
		case 3: {
			// Insert random bytes.
			const at = pick(out.length + 1);
			const extra = Uint8Array.from({ length: 1 + pick(32) }, () => pick(256));
			const grown = new Uint8Array(out.length + extra.length);
			grown.set(out.subarray(0, at));
			grown.set(extra, at);
			grown.set(out.subarray(at), at + extra.length);
			return grown;
		}
		case 4: {
			// Delete a slice.
			const at = pick(out.length);
			const count = 1 + pick(Math.min(64, out.length - at));
			const shrunk = new Uint8Array(out.length - count);
			shrunk.set(out.subarray(0, at));
			shrunk.set(out.subarray(at + count), at);
			return shrunk;
		}
		default: {
			// Copy one slice over another (duplicated headers, overlapping records).
			const length = 1 + pick(64);
			const from = pick(Math.max(1, out.length - length));
			const to = pick(Math.max(1, out.length - length));
			out.copyWithin(to, from, from + length);
			return out;
		}
	}
}

describe('unpackBundle fuzz (seeded)', () => {
	it('never fails with anything but a BundleError, and every accepted mutant is a valid bundle', async () => {
		const random = mulberry32(0xcf405);
		const outcomes = new Map<string, number>();
		let accepted = 0;
		let slowest = 0;
		for (const base of await seeds()) {
			const fields = fieldOffsets(base);
			for (let round = 0; round < 400; round++) {
				const mutant = mutate(base, random, fields);
				const started = performance.now();
				try {
					const { document, files } = await unpackBundle(mutant);
					accepted += 1;
					expect(parseDocument(document).ok).toBe(true);
					for (const [path, bytes] of files) expect(path).toBe(`assets/${await sha256Hex(bytes)}.${path.split('.').pop()}`);
				} catch (error) {
					if (!(error instanceof BundleError)) throw new Error(`round ${round}: ${String(error)}`, { cause: error });
					outcomes.set(error.code, (outcomes.get(error.code) ?? 0) + 1);
				}
				slowest = Math.max(slowest, performance.now() - started);
			}
		}
		// Nearly every raw mutant is refused by the zip layer (CRC-32 and the cross-checks cover every byte); a few
		// (bits flipped in ignored fields such as the DOS time) still unpack.
		expect(outcomes.get('bad_zip') ?? 0).toBeGreaterThan(1000);
		expect(accepted).toBeLessThan(100);
		expect(slowest).toBeLessThan(2000);
	}, 60_000);

	it('structurally valid zips with mutated content reach every later check, and never fail otherwise', async () => {
		const random = mulberry32(0x405cf);
		const pick = (n: number): number => Math.floor(random() * n);
		const packed = await packBundle(source(), async (asset) => (asset.id === 'a' ? PNG_A : PNG_B));
		const { document } = await unpackBundle(packed);
		// Without the optional sha256 / bytes fields, so a renamed file can stay consistent.
		for (const asset of Object.values(document.assets)) {
			delete asset.sha256;
			delete asset.bytes;
		}
		const json = JSON.stringify(document);
		const nameA = `assets/${await sha256Hex(PNG_A)}.png`;
		const nameB = `assets/${await sha256Hex(PNG_B)}.png`;
		const URLS = ['https://evil.example/x.png', 'javascript:alert(1)', 'asset:assets/../../etc/passwd', 'asset:assets/%2e%2e', 'data:image/png;base64,AAAA', 'asset:' + nameB];
		const MIMES = ['image/png', 'image/jpeg', 'text/html', 'font/woff', 'image/svg+xml', 'model/gltf+json', ''];
		const outcomes = new Map<string, number>();
		let accepted = 0;
		for (let round = 0; round < 600; round++) {
			let text = json;
			let files: { name: string; data: Uint8Array; method?: number }[] = [
				{ name: nameA, data: PNG_A },
				{ name: nameB, data: PNG_B }
			];
			for (let step = 1 + pick(3); step > 0; step--) {
				switch (pick(10)) {
					case 0: {
						const at = pick(text.length);
						text = text.slice(0, at) + String.fromCharCode(32 + pick(95)) + text.slice(at + 1);
						break;
					}
					case 1:
						text = text.replace(`asset:${random() < 0.5 ? nameA : nameB}`, URLS[pick(URLS.length)]!);
						break;
					case 2:
						text = text.replace('"image/png"', JSON.stringify(MIMES[pick(MIMES.length)]));
						break;
					case 3:
						files.splice(pick(files.length), 1);
						break;
					case 4: {
						const extra = fakePng(`extra-${pick(1000)}`);
						files.push({ name: `assets/${await sha256Hex(extra)}.png`, data: extra });
						break;
					}
					case 5: {
						const file = files[pick(files.length)];
						if (file) file.data = Uint8Array.from(file.data, (byte, index) => (index === 20 ? byte ^ 0xff : byte));
						break;
					}
					case 6: {
						const file = files[pick(files.length)];
						if (file) {
							// A renamed, consistently referenced image whose header announces a size up to 60,000 px a side.
							file.data = fakePng('huge', 1 + pick(60_000), 1 + pick(60_000));
							const renamed = `assets/${await sha256Hex(file.data)}.png`;
							text = text.split(file.name).join(renamed);
							file.name = renamed;
						}
						break;
					}
					case 7:
						files = files.map((file) => ({ ...file, method: random() < 0.5 ? 8 : 0 }));
						break;
					case 8:
						text = text.replace('"scenes":[', `"scenes":[${'{"id":"x","name":"x","durationMs":1000,"layers":[]},'.repeat(pick(3))}`);
						break;
					default:
						if (files[0]) files.push({ ...files[0], name: random() < 0.5 ? files[0].name : files[0].name.toUpperCase() });
				}
			}
			const mutant = buildZip([{ name: 'document.json', data: text, method: random() < 0.3 ? 8 : 0 }, ...files]);
			try {
				const result = await unpackBundle(mutant);
				accepted += 1;
				expect(parseDocument(result.document).ok).toBe(true);
			} catch (error) {
				if (!(error instanceof BundleError)) throw new Error(`round ${round}: ${String(error)}`, { cause: error });
				outcomes.set(error.code, (outcomes.get(error.code) ?? 0) + 1);
			}
		}
		for (const code of ['invalid_document', 'not_self_contained', 'missing_asset', 'hash_mismatch', 'unexpected_entry', 'invalid_asset', 'too_large', 'bad_path']) {
			expect(outcomes.get(code) ?? 0, code).toBeGreaterThan(0);
		}
		expect(accepted).toBeGreaterThan(0);
	}, 60_000);

	it('is deterministic: the same seed gives the same outcomes', async () => {
		const run = async (): Promise<string[]> => {
			const random = mulberry32(7);
			const [base] = await seeds();
			const fields = fieldOffsets(base!);
			const results: string[] = [];
			for (let round = 0; round < 100; round++) {
				try {
					await unpackBundle(mutate(base!, random, fields));
					results.push('ok');
				} catch (error) {
					results.push(error instanceof BundleError ? `${error.code}:${error.message}` : 'other');
				}
			}
			return results;
		};
		const first = await run();
		expect(await run()).toEqual(first);
		expect(first).not.toContain('other');
	}, 30_000);
});
