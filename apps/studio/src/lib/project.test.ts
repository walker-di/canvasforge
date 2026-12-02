/**
 * CF-503: the Studio's `.cfz` export and import. The showcase with its real
 * (synthetic) media packs into a bundle that core's strict reader opens again
 * with the same document and bytes; damaged or hostile files are refused with
 * typed errors that read well.
 */
import { BundleError, assetPathFromSrc, unpackBundle, writeZip } from '@canvasforge/core';
import type { CFDocument } from '@canvasforge/editor';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { demoGreenScreenPng } from './demo-greenscreen.js';
import { demoPhotoPng } from './demo-photo.js';
import { DEMO_AUDIO_ASSET, DEMO_GREEN_SCREEN_ASSET, DEMO_MODEL_ASSET, DEMO_PHOTO_ASSET, DEMO_VIDEO_ASSET } from './demo.js';
import { BUNDLE_ERROR_MESSAGES, MAX_BUNDLE_FILE_BYTES, MAX_LISTED_ISSUES, assetBlob, describeBundleError, exportBundle, fileStem, importBundle, type AssetSources } from './project.js';
import { SHOWCASE_ICON_ASSET, showcaseDocument } from './showcase.js';

const require = createRequire(import.meta.url);
const file = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./${name}`, import.meta.url)));
const font = (weight: number): Uint8Array => new Uint8Array(readFileSync(require.resolve(`@fontsource/inter/files/inter-latin-${weight}-normal.woff`)));

/** The page's built-in sources, as bytes (the page gives the fonts and media as URLs). */
function builtins(): AssetSources {
	return {
		'inter-400': font(400),
		'inter-700': font(700),
		[DEMO_PHOTO_ASSET]: demoPhotoPng(),
		[DEMO_GREEN_SCREEN_ASSET]: demoGreenScreenPng(),
		[DEMO_VIDEO_ASSET]: file('demo-video.webm'),
		[DEMO_AUDIO_ASSET]: file('demo-audio.webm'),
		[DEMO_MODEL_ASSET]: file('demo-model.glb')
	};
}

const showcase = (): CFDocument => showcaseDocument({ regular: '/_app/inter-400.woff', bold: '/_app/inter-700.woff' });
const blobOf = (bytes: Uint8Array): Blob => new Blob([bytes as Uint8Array<ArrayBuffer>]);
const bytesOf = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());
/** Packing reads and checks every media file (under a second each time): the tests share one bundle. */
let packed: Promise<Uint8Array> | undefined;
const showcaseBundle = (): Promise<Uint8Array> => (packed ??= exportBundle(showcase(), builtins()));
/** Tests that pack real media get more than the default 5 s on a loaded machine. */
const SLOW = { timeout: 20_000 };

describe('Export .cfz (CF-503)', () => {
	it('packs the showcase with every asset, read by id or from its own data: URL, deterministically', SLOW, async () => {
		const sources = builtins();
		const bytes = await showcaseBundle();
		expect(await exportBundle(showcase(), sources)).toEqual(bytes);
		const { document, files } = await unpackBundle(bytes);
		expect(Object.keys(document.assets).sort()).toEqual(Object.keys(showcase().assets).sort());
		// The inline rocket icon has no entry in the table: its data: URL was read.
		const icon = files.get(assetPathFromSrc(document.assets[SHOWCASE_ICON_ASSET]!.src)!)!;
		expect(new TextDecoder().decode(icon)).toContain('<title>Rocket</title>');
		expect(files.get(assetPathFromSrc(document.assets[DEMO_VIDEO_ASSET]!.src)!)).toEqual(sources[DEMO_VIDEO_ASSET]);
	});

	it('reads Blob sources and refuses an asset it cannot find, naming it', SLOW, async () => {
		const photo = demoPhotoPng();
		expect(await bytesOf(await assetBlob({ id: 'p', kind: 'image', src: 'asset:x.png', mime: 'image/png' }, { p: blobOf(photo) }))).toEqual(photo);
		await expect(assetBlob({ id: 'gone', kind: 'image', src: 'asset:gone.png', mime: 'image/png' }, {})).rejects.toThrow('no bytes for asset "gone"');
		const { [DEMO_MODEL_ASSET]: _model, ...rest } = builtins();
		await expect(exportBundle(showcase(), rest)).rejects.toThrow(`no bytes for asset "${DEMO_MODEL_ASSET}"`);
	});
});

describe('Import .cfz (CF-503)', () => {
	it('round-trips: the imported document and asset bytes pack to the same bundle again', SLOW, async () => {
		const bytes = await showcaseBundle();
		const opened = await importBundle(blobOf(bytes));
		expect(opened.document.scenes).toEqual(showcase().scenes);
		expect(opened.document.title).toBe('CanvasForge showcase');
		expect(Object.keys(opened.sources).sort()).toEqual(Object.keys(showcase().assets).sort());
		expect(opened.sources[DEMO_AUDIO_ASSET]?.type).toBe('audio/webm');
		expect(await bytesOf(opened.sources[DEMO_PHOTO_ASSET]!)).toEqual(demoPhotoPng());
		expect(await exportBundle(opened.document, opened.sources)).toEqual(bytes);
	});

	it('refuses a file that is not a zip, one without a document and a tampered asset, with typed errors', SLOW, async () => {
		const notZip = await importBundle(blobOf(new TextEncoder().encode('{"schemaVersion":"1.0"}'))).catch((error: unknown) => error);
		expect(notZip).toBeInstanceOf(BundleError);
		expect(describeBundleError(notZip)).toMatchObject({ code: 'bad_zip', message: BUNDLE_ERROR_MESSAGES.bad_zip });

		const empty = writeZip([]);
		expect(describeBundleError(await importBundle(blobOf(empty)).catch((error: unknown) => error)).code).toBe('missing_document');

		// One byte of the music changed: its file no longer matches the SHA-256 it is named by.
		const good = await unpackBundle(await showcaseBundle());
		const entries = [{ path: 'document.json', data: new TextEncoder().encode(JSON.stringify(good.document)) }, ...[...good.files].map(([path, data]) => ({ path, data: new Uint8Array(data) }))];
		const music = entries.find((entry) => entry.path === assetPathFromSrc(good.document.assets[DEMO_AUDIO_ASSET]!.src))!;
		music.data[music.data.length - 1]! ^= 0xff;
		const report = describeBundleError(await importBundle(blobOf(writeZip(entries))).catch((error: unknown) => error));
		expect(report.code).toBe('hash_mismatch');
		expect(report.details.join('\n')).toContain(music.path);
	});

	it('refuses a document that points outside the bundle (D14) and lists the issues', async () => {
		const doc = showcase();
		const entries = [
			{
				path: 'document.json',
				data: new TextEncoder().encode(JSON.stringify({ ...doc, assets: { [DEMO_PHOTO_ASSET]: { ...doc.assets[DEMO_PHOTO_ASSET], src: 'https://example.com/photo.png' } } }))
			}
		];
		const report = describeBundleError(await importBundle(blobOf(writeZip(entries))).catch((error: unknown) => error));
		expect(report.code).not.toBeNull();
		expect(report.message).toBe(BUNDLE_ERROR_MESSAGES[report.code!]);
		expect(report.details.length).toBeGreaterThan(0);
	});

	it('refuses a file larger than any bundle before reading it', async () => {
		let read = false;
		const huge = { size: MAX_BUNDLE_FILE_BYTES + 1, arrayBuffer: async () => ((read = true), new ArrayBuffer(0)) } as unknown as Blob;
		const error = await importBundle(huge).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(BundleError);
		expect((error as BundleError).code).toBe('too_large');
		expect(read).toBe(false);
	});
});

describe('Bundle error messages', () => {
	it('has a sentence for every code, lists at most five issues and describes other errors', () => {
		for (const [code, message] of Object.entries(BUNDLE_ERROR_MESSAGES)) {
			expect(message, code).toMatch(/^[A-Z].*\.$/u);
			expect(describeBundleError(new BundleError(code as BundleError['code'], 'x'))).toEqual({ code, message, details: [] });
		}
		const issues = Array.from({ length: 8 }, (_, index) => ({ path: `scenes.${index}`, message: 'bad' }));
		const report = describeBundleError(new BundleError('invalid_document', 'x', issues));
		expect(report.details).toHaveLength(MAX_LISTED_ISSUES + 1);
		expect(report.details[0]).toBe('scenes.0: bad');
		expect(report.details.at(-1)).toBe('…and 3 more');
		expect(describeBundleError(new Error('disk gone.'))).toEqual({ code: null, message: 'Something went wrong: disk gone.', details: [] });
	});

	it('names files after the title', () => {
		expect(fileStem('CanvasForge showcase')).toBe('CanvasForge-showcase');
		expect(fileStem('Café / 絵コンテ #2')).toBe('Café-絵コンテ-2');
		expect(fileStem('***')).toBe('project');
		expect(fileStem('a'.repeat(200))).toHaveLength(80);
	});
});
