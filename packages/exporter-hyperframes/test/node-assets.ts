/**
 * Asset bytes of the fixture documents for Node and Bun (tests and `bun run lint:hyperframes`):
 * the Inter font (OFL, from `@fontsource/inter`) and the Studio's synthetic demo media.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AssetRef, CFDocument } from '@canvasforge/core';
import { ALL_FORMATS, BufferSource, BufferTarget, EncodedAudioPacketSource, EncodedPacketSink, EncodedVideoPacketSource, Input, Output, WebMOutputFormat, type EncodedPacket } from 'mediabunny';
import { demoGreenScreenPng } from '../../../apps/studio/src/lib/demo-greenscreen.js';
import { demoPhotoPng } from '../../../apps/studio/src/lib/demo-photo.js';
import { encodeRgbPng } from '../../../apps/studio/src/lib/png.js';
import { DEMO_AUDIO_ASSET, DEMO_GREEN_SCREEN_ASSET, DEMO_MODEL_ASSET, DEMO_PHOTO_ASSET, DEMO_VIDEO_ASSET, demoDocument } from '../../../apps/studio/src/lib/demo.js';
import type { ExportAssetLoader } from '../src/index.js';
import { EDITABLE_PHOTO_ASSET, FONT_ASSET, MEDIA_MUSIC_ASSET, MEDIA_VIDEO_ASSET, MEDIA_VOICE_ASSET, fixture2d, fixtureEditable, fixtureMedia } from './fixtures.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const STUDIO_LIB = join(ROOT, 'apps/studio/src/lib');
const require = createRequire(import.meta.url);

/** Bytes of an `@fontsource/inter` file, e.g. `inter-latin-700-normal.woff2`. */
export function interFont(file: string): Uint8Array {
	return new Uint8Array(readFileSync(require.resolve(`@fontsource/inter/files/${file}`)));
}

/** A loader over a table of bytes (or a function making them on first use) keyed by asset id. */
export function tableLoader(table: Readonly<Record<string, Uint8Array | (() => Promise<Uint8Array>)>>): ExportAssetLoader & { calls: string[] } {
	const calls: string[] = [];
	return {
		calls,
		async loadBytes(asset: AssetRef) {
			calls.push(asset.id);
			const bytes = table[asset.id];
			if (!bytes) throw new Error(`no bytes for asset ${asset.id}`);
			return typeof bytes === 'function' ? bytes() : bytes;
		}
	};
}

/**
 * A WebM of `video`'s video track with `audio`'s audio track cut to the video's length: both remuxed
 * (packets copied, nothing decoded, so it runs in Node), deterministic. The demo clip is silent, so a
 * fixture that declares `hasAudio: true` on a video gets its bytes from here: a renderer probing the
 * file (the HyperFrames producer checks an `<audio>` element's file has an audio stream) finds what
 * the document declares.
 */
export async function videoWithSound(video: Uint8Array, audio: Uint8Array): Promise<Uint8Array> {
	const videoInput = new Input({ source: new BufferSource(video), formats: ALL_FORMATS });
	const audioInput = new Input({ source: new BufferSource(audio), formats: ALL_FORMATS });
	const videoTrack = await videoInput.getPrimaryVideoTrack();
	const audioTrack = await audioInput.getPrimaryAudioTrack();
	if (!videoTrack?.codec || !audioTrack?.codec) throw new Error('videoWithSound: needs a video track and an audio track');
	const endS = await videoInput.computeDuration();
	const target = new BufferTarget();
	const output = new Output({ format: new WebMOutputFormat(), target });
	const videoSource = new EncodedVideoPacketSource(videoTrack.codec);
	const audioSource = new EncodedAudioPacketSource(audioTrack.codec);
	output.addVideoTrack(videoSource);
	output.addAudioTrack(audioSource);
	await output.start();
	const packets: { video: boolean; packet: EncodedPacket }[] = [];
	for await (const packet of new EncodedPacketSink(videoTrack).packets()) packets.push({ video: true, packet });
	for await (const packet of new EncodedPacketSink(audioTrack).packets()) {
		if (packet.timestamp >= endS) break;
		packets.push({ video: false, packet });
	}
	// Interleaved by time, video first at equal times.
	packets.sort((a, b) => a.packet.timestamp - b.packet.timestamp || Number(b.video) - Number(a.video));
	const videoConfig = (await videoTrack.getDecoderConfig())!;
	const audioConfig = (await audioTrack.getDecoderConfig())!;
	let firstVideo = true;
	let firstAudio = true;
	for (const { video: isVideo, packet } of packets) {
		if (isVideo) {
			await videoSource.add(packet, firstVideo ? { decoderConfig: videoConfig } : undefined);
			firstVideo = false;
		} else {
			await audioSource.add(packet, firstAudio ? { decoderConfig: audioConfig } : undefined);
			firstAudio = false;
		}
	}
	await output.finalize();
	return new Uint8Array(target.buffer!);
}

const studioFile = (name: string): Uint8Array => new Uint8Array(readFileSync(join(STUDIO_LIB, name)));

/** A named fixture: document and asset loader. */
export interface NodeFixture {
	name: string;
	document: CFDocument;
	assets: ExportAssetLoader & { calls: string[] };
}

/**
 * The three lint fixtures: `2d` (shapes, text, procedural, a crossfade), `media` (video and audio
 * attributes; the fixture declares an audio track on its video, so the exporter writes the video's
 * `<audio>` element, and the video bytes have one: the Studio's silent demo clip with the demo music
 * muxed in, see {@link videoWithSound}) and `studio` (the Studio demo document: video, audio track,
 * procedural, 3D, every transition kind).
 */
export function nodeFixtures(): NodeFixture[] {
	const font = interFont('inter-latin-700-normal.woff2');
	const audio = studioFile('demo-audio.webm');
	let clip: Promise<Uint8Array> | undefined;
	const clipWithSound = () => (clip ??= videoWithSound(studioFile('demo-video.webm'), audio));
	return [
		{ name: '2d', document: fixture2d(), assets: tableLoader({ [FONT_ASSET]: font }) },
		{
			name: 'media',
			document: fixtureMedia({ durationMs: 3000, width: 480, height: 270, hasAudio: true }),
			assets: tableLoader({ [FONT_ASSET]: font, [MEDIA_VIDEO_ASSET]: clipWithSound, [MEDIA_MUSIC_ASSET]: audio, [MEDIA_VOICE_ASSET]: audio })
		},
		{
			name: 'studio',
			document: demoDocument({ regular: 'asset:inter-400.woff', bold: 'asset:inter-700.woff' }),
			assets: tableLoader({
				// The Studio demo ships WOFF (CF-403: the PDF export outlines text from the font files).
				'inter-400': interFont('inter-latin-400-normal.woff'),
				'inter-700': interFont('inter-latin-700-normal.woff'),
				[DEMO_PHOTO_ASSET]: demoPhotoPng(),
				[DEMO_GREEN_SCREEN_ASSET]: demoGreenScreenPng(),
				[DEMO_VIDEO_ASSET]: studioFile('demo-video.webm'),
				[DEMO_AUDIO_ASSET]: audio,
				[DEMO_MODEL_ASSET]: studioFile('demo-model.glb')
			})
		}
	];
}

/**
 * The mode 2 (CF-402) lint fixtures: `editable` (the supported subset, no rasters) and `media`
 * and `studio` as above (the Studio demo needs `rasterize`: see {@link stubRasterizer}).
 */
export function editableFixtures(): NodeFixture[] {
	const fixtures = nodeFixtures().filter((fixture) => fixture.name !== '2d');
	return [
		{
			name: 'editable',
			document: fixtureEditable(),
			assets: tableLoader({ [FONT_ASSET]: interFont('inter-latin-700-normal.woff2'), [EDITABLE_PHOTO_ASSET]: demoPhotoPng() })
		},
		...fixtures
	];
}

/**
 * A Node stand-in for the editor's node rasterizer (lint reads markup, not pixels): an opaque PNG
 * of the box size (at most 64 px a side), its grey level from the scene time, so frames differ.
 */
export async function stubRasterizer(request: { box: { width: number; height: number }; localMs: number }): Promise<Uint8Array> {
	const width = Math.max(1, Math.min(64, Math.round(request.box.width)));
	const height = Math.max(1, Math.min(64, Math.round(request.box.height)));
	const level = Math.round(request.localMs / 10) % 256;
	return encodeRgbPng(width, height, () => [level, level, level]);
}
