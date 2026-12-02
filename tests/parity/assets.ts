/**
 * Node side of the parity suite: asset bytes of the golden scenes (fixtures/parity) and their `.cfz`
 * bundles. The client and the server both draw from the same bundle bytes.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { decodeDataUrl, packBundle, type AssetRef } from '@canvasforge/core';
import { demoGreenScreenPng } from '../../apps/studio/src/lib/demo-greenscreen.js';
import { demoPhotoPng } from '../../apps/studio/src/lib/demo-photo.js';
import { OUT_DIRS, ROOT } from './paths.js';
import { PARITY_ASSET_SOURCES, PARITY_SCENES, type ParityAssetSource, type ParityScene } from '../../fixtures/parity/scenes.js';

const require = createRequire(import.meta.url);

export { BASELINES, OUT, OUT_DIRS, ROOT } from './paths.js';

/** The bytes of one asset source. */
export function sourceBytes(source: ParityAssetSource): Uint8Array {
	switch (source.from) {
		case 'fontsource':
			return new Uint8Array(readFileSync(require.resolve(`@fontsource/${source.pkg}/files/${source.file}`)));
		case 'studio-file':
			return new Uint8Array(readFileSync(join(ROOT, 'apps/studio/src/lib', source.file)));
		case 'fixture-file':
			return new Uint8Array(readFileSync(join(ROOT, 'fixtures/parity', source.file)));
		case 'studio-photo':
			return demoPhotoPng();
		case 'studio-green-screen':
			return demoGreenScreenPng();
	}
}

/** Asset loader of {@link packBundle}: `data:` sources inline, the rest from {@link PARITY_ASSET_SOURCES}. */
export async function loadParityAsset(asset: AssetRef): Promise<Uint8Array> {
	if (asset.src.startsWith('data:')) {
		const inline = decodeDataUrl(asset.src);
		if (!inline) throw new Error(`asset ${asset.id}: malformed data URL`);
		return inline.bytes;
	}
	const source = PARITY_ASSET_SOURCES[asset.id];
	if (!source) throw new Error(`asset ${asset.id}: no entry in PARITY_ASSET_SOURCES`);
	return sourceBytes(source);
}

/** The `.cfz` bundle of a golden scene. */
export function sceneBundle(scene: ParityScene): Promise<Uint8Array> {
	return packBundle(scene.document, loadParityAsset);
}

/** Path of a scene's bundle in {@link OUT_DIRS}.bundles. */
export function bundlePath(name: string): string {
	return join(OUT_DIRS.bundles, `${name}.cfz`);
}

/**
 * Write every scene's bundle (and `manifest.json`: name, SHA-256 and size per bundle) into
 * {@link OUT_DIRS}.bundles. Deterministic: the same fixtures give the same bytes.
 */
export async function writeBundles(): Promise<{ name: string; sha256: string; bytes: number }[]> {
	await mkdir(OUT_DIRS.bundles, { recursive: true });
	const manifest: { name: string; sha256: string; bytes: number }[] = [];
	for (const scene of PARITY_SCENES) {
		const bytes = await sceneBundle(scene);
		const sha256 = createHash('sha256').update(bytes).digest('hex');
		const path = bundlePath(scene.name);
		const existing = await readFile(path).catch(() => undefined);
		if (!existing || createHash('sha256').update(existing).digest('hex') !== sha256) await writeFile(path, bytes);
		manifest.push({ name: scene.name, sha256, bytes: bytes.length });
	}
	await writeFile(join(OUT_DIRS.bundles, 'manifest.json'), `${JSON.stringify(manifest, null, '\t')}\n`);
	return manifest;
}
