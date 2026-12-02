/**
 * `.cfz` bundles of the server benches (CF-505), packed in Node from the documents in `../scenes.ts` and
 * the Studio demo (synthetic media, Inter OFL). Every bundle is deterministic: the same bytes each run.
 */
import { decodeDataUrl, packBundle, type CFDocument } from '@canvasforge/core';
import { demoPhotoPng } from '../../../apps/studio/src/lib/demo-photo.js';
import { interFont, nodeFixtures } from '../../../packages/exporter-hyperframes/test/node-assets.js';
import { BENCH_FONT_ASSET, BENCH_IMAGE_ASSET, firstMs, onlyScenes, s6Document, scaledDocument } from '../scenes.js';

/** A packed bench bundle and the document inside it. */
export interface BenchBundle {
	name: string;
	doc: CFDocument;
	bundle: Uint8Array;
}

/** The Studio demo fixture (nine scenes, 1280 x 720, video, music, 3D, every transition) and its loader. */
function studio(): { doc: CFDocument; load: (id: string) => Promise<Uint8Array> } {
	const fixture = nodeFixtures().find((candidate) => candidate.name === 'studio')!;
	// Inline (`data:`) assets such as the demo's SVG icons carry their own bytes.
	const load = (id: string): Promise<Uint8Array> => {
		const asset = fixture.document.assets[id]!;
		const inline = asset.src.startsWith('data:') ? decodeDataUrl(asset.src) : undefined;
		return inline ? Promise.resolve(inline.bytes) : fixture.assets.loadBytes(asset);
	};
	return { doc: fixture.document, load };
}

async function pack(name: string, doc: CFDocument, load: (id: string) => Promise<Uint8Array>): Promise<BenchBundle> {
	return { name, doc, bundle: await packBundle(doc, (asset) => load(asset.id)) };
}

/** The Studio demo as it is (the SVG pages of the fast path). */
export function studioBundle(): Promise<BenchBundle> {
	const { doc, load } = studio();
	return pack('studio-demo', doc, load);
}

/** The S6 document without its videos (500 mixed nodes at 1920 x 1080), Inter as WOFF so the server can outline it. */
export function s6StillBundle(): Promise<BenchBundle> {
	const font = interFont('inter-latin-400-normal.woff');
	const picture = demoPhotoPng();
	return pack('s6-1080p', s6Document({ videos: 0, fontFormat: 'woff' }), async (id) => {
		if (id === BENCH_FONT_ASSET) return font;
		if (id === BENCH_IMAGE_ASSET) return picture;
		throw new Error(`no bytes for ${id}`);
	});
}

/** The KPI still: the Studio demo's cover drawn at 1920 x 1080 (title text, gradient, picture, vector art; no video, so no FFmpeg). */
export function still1080Bundle(): Promise<BenchBundle> {
	const { doc, load } = studio();
	return pack('cover-1080p', scaledDocument(onlyScenes(doc, ['cover'])), load);
}

/** The KPI clip: the first 10 s of the Studio demo at 1920 x 1080 and 30 fps (video, music, 3D, transitions). */
export function video1080Bundle(): Promise<BenchBundle> {
	const { doc, load } = studio();
	return pack('demo-10s-1080p30', firstMs(scaledDocument({ ...doc, fps: 30 }), 10_000), load);
}
