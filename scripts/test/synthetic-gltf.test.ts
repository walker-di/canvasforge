import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SYNTHETIC_CLIPS, buildSyntheticGlb, buildSyntheticGltfText } from '../synthetic-gltf.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

describe('synthetic glTF (CF-308)', () => {
	test('builds a valid GLB header and chunks, the same bytes every time', () => {
		const glb = buildSyntheticGlb();
		const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
		expect(view.getUint32(0, true)).toBe(0x46546c67);
		expect(view.getUint32(4, true)).toBe(2);
		expect(view.getUint32(8, true)).toBe(glb.length);
		const jsonLength = view.getUint32(12, true);
		expect(view.getUint32(16, true)).toBe(0x4e4f534a);
		expect(jsonLength % 4).toBe(0);
		const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as { animations: { name: string }[]; buffers: { byteLength: number; uri?: string }[] };
		expect(json.animations.map((clip) => clip.name)).toEqual([...SYNTHETIC_CLIPS]);
		expect(json.buffers[0]?.uri).toBeUndefined();
		const binLength = view.getUint32(20 + jsonLength, true);
		expect(view.getUint32(24 + jsonLength, true)).toBe(0x004e4942);
		expect(binLength).toBeGreaterThanOrEqual(json.buffers[0]?.byteLength ?? Infinity);
		expect(buildSyntheticGlb()).toEqual(glb);
	});

	test('the single-file glTF embeds its buffer as a data: URI', () => {
		const json = JSON.parse(buildSyntheticGltfText()) as { buffers: { byteLength: number; uri: string }[] };
		expect(json.buffers[0]?.uri.startsWith('data:application/octet-stream;base64,')).toBe(true);
		expect(atob(json.buffers[0]?.uri.split(',')[1] ?? '').length).toBe(json.buffers[0]?.byteLength ?? -1);
	});

	test('the committed Studio demo model is the generator output', () => {
		const committed = new Uint8Array(readFileSync(join(ROOT, 'apps/studio/src/lib/demo-model.glb')));
		expect(Array.from(committed)).toEqual(Array.from(buildSyntheticGlb()));
	});
});
