/**
 * `renderBundle`: a self-contained `.cfz` bundle to a video, a still, an SVG
 * or a PDF (plan section 2.12). Steps:
 *
 * 1. `unpackBundle` (core; zip structure, names, sizes, hashes, document
 *    limits, self-containment and asset content checked, CF-405), template
 *    `variables` applied and self-containment and document limits checked
 *    again, SVG assets sanitised, limits enforced. Nothing here starts Chrome
 *    or FFmpeg.
 * 2. SVG / PDF: exporter-svg / exporter-pdf in Node, text outlined with the
 *    bundle's own font files (never system fonts, spike S5).
 * 3. Media assets: every video asset the project can load (drawn or only
 *    heard) is probed and transcoded by FFmpeg to VP9/Opus WebM, constant
 *    frame rate at the output fps, 1 s GOP (spike S3), cut just past the
 *    duration limit; audio assets are probed for their length. FFmpeg and
 *    FFprobe only read local files with the demuxer of the verified type.
 * 4. `exportFrameSourceProject` (mode 1) into a temp project folder.
 * 5. The frame engine (HyperFrames producer by default) renders the video,
 *    or one frame as a PNG (converted / scaled by FFmpeg when asked).
 * 6. The temp folder is always deleted; abort and the wall-clock limit kill
 *    every child process.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import {
	BundleError,
	FPS_VALUES,
	TemplateError,
	applyTemplateVariables,
	assertDocumentLimits,
	assetPathFromSrc,
	assertSelfContained,
	decodeUtf8Strict,
	frameToMs,
	proceduralFontFamily,
	resolveTemplate,
	resolveTimeline,
	sanitizeSvgDetailed,
	scenePosterMs,
	totalDurationMs,
	unpackBundle,
	type AssetRef,
	type CFDocument,
	type Fps,
	type Node,
	type Scene
} from '@canvasforge/core';
import type { PdfDom } from '@canvasforge/exporter-pdf';
import { hyperframesEngine, type RenderEngine } from './engine.js';
import { RenderError } from './errors.js';
import { convertStill, inputFormatForMime, probeMedia, transcodeToWebm, type FfmpegOptions, type MediaProbe } from './ffmpeg.js';
import { assertFits, bundleLimits, renderLimitOf, resolveLimits, type RenderLimits } from './limits.js';

/** What to render. */
export type RenderOutput =
	| { kind: 'video'; format: 'mp4' | 'webm'; fps?: number; quality?: 'draft' | 'standard' | 'high' }
	| { kind: 'image'; format: 'png' | 'jpeg'; sceneId?: string; atMs?: number; scale?: number }
	| { kind: 'svg'; sceneId?: string; atMs?: number }
	| { kind: 'pdf'; sceneIds?: string[] };

/** Progress of a render: the current stage and the fraction 0..1 of it. */
export interface RenderProgress {
	stage: 'unpack' | 'transcode' | 'export' | 'render' | 'convert' | 'svg' | 'pdf' | 'done';
	fraction: number;
}

/** Input of {@link renderBundle}. */
export interface RenderBundleInput {
	/** The `.cfz` bytes, or the path of a `.cfz` file. */
	bundle: Uint8Array | string;
	output: RenderOutput;
	/** Template values (core `applyTemplateVariables`, strict). Without them the template view is drawn, as in the editor. */
	variables?: Record<string, string>;
	/** Overrides of {@link DEFAULT_RENDER_LIMITS}. */
	limits?: Partial<RenderLimits>;
	/** Folder for the temp project (a fresh sub-folder, always deleted) and, by default, the output file. Created if missing. */
	workDir: string;
	/** Output file; default `<workDir>/canvasforge-<uuid>.<ext>`. Deleted again when the render fails. */
	outputPath?: string;
	signal?: AbortSignal;
	onProgress?: (progress: RenderProgress) => void;
	/** FFmpeg / FFprobe binaries for the transcode and still steps (default `FFMPEG_PATH` / `FFPROBE_PATH`, else `PATH`). */
	ffmpeg?: FfmpegOptions;
	/** Draws exported projects; default {@link hyperframesEngine} (`@hyperframes/producer` 0.9.107, loaded on first use). */
	engine?: RenderEngine;
}

/** Something the output does not reproduce exactly; the render still succeeded. */
export interface RenderWarning {
	/** The step that reported it (`bundle`: the unpack step, e.g. `svg_sanitized` when unsafe SVG content was removed). */
	source: 'bundle' | 'svg' | 'pdf' | 'hyperframes';
	code: string;
	message: string;
	nodeId?: string;
	sceneId?: string;
}

/** Result of {@link renderBundle}. */
export interface RenderResult {
	path: string;
	mime: string;
	bytes: number;
	warnings: RenderWarning[];
}

const MIME = { mp4: 'video/mp4', webm: 'video/webm', png: 'image/png', jpeg: 'image/jpeg', svg: 'image/svg+xml', pdf: 'application/pdf' } as const;

function* walk(nodes: readonly Node[]): Generator<Node> {
	for (const node of nodes) {
		yield node;
		if (node.type === 'group') yield* walk(node.children);
	}
}

function* sceneNodes(scene: Scene, guides = false): Generator<Node> {
	for (const layer of scene.layers) if (guides || layer.role !== 'guide') yield* walk(layer.children);
}

/** Validate the output options; returns the normalised output. Also used by the server before it accepts a job. */
export function checkOutput(output: unknown): RenderOutput {
	const bad = (message: string): never => {
		throw new RenderError('invalid_options', message);
	};
	if (output === null || typeof output !== 'object') return bad('output must be an object');
	const o = output as Record<string, unknown>;
	const optionalString = (key: string): void => {
		if (o[key] !== undefined && (typeof o[key] !== 'string' || o[key] === '')) bad(`output.${key} must be a non-empty string`);
	};
	const optionalTime = (): void => {
		if (o.atMs !== undefined && (typeof o.atMs !== 'number' || !Number.isFinite(o.atMs) || o.atMs < 0)) bad('output.atMs must be a finite number >= 0');
	};
	switch (o.kind) {
		case 'video':
			if (o.format !== 'mp4' && o.format !== 'webm') bad(`output.format must be 'mp4' or 'webm'`);
			if (o.fps !== undefined && !(FPS_VALUES as readonly unknown[]).includes(o.fps)) bad(`output.fps must be one of ${FPS_VALUES.join(', ')}`);
			if (o.quality !== undefined && o.quality !== 'draft' && o.quality !== 'standard' && o.quality !== 'high') bad(`output.quality must be 'draft', 'standard' or 'high'`);
			break;
		case 'image':
			if (o.format !== 'png' && o.format !== 'jpeg') bad(`output.format must be 'png' or 'jpeg'`);
			optionalString('sceneId');
			optionalTime();
			if (o.scale !== undefined && (typeof o.scale !== 'number' || !Number.isFinite(o.scale) || o.scale <= 0 || o.scale > 8)) bad('output.scale must be a number in (0, 8]');
			break;
		case 'svg':
			optionalString('sceneId');
			optionalTime();
			break;
		case 'pdf':
			if (o.sceneIds !== undefined && (!Array.isArray(o.sceneIds) || o.sceneIds.length === 0 || o.sceneIds.some((id) => typeof id !== 'string' || id === ''))) {
				bad('output.sceneIds must be a non-empty array of scene ids');
			}
			break;
		default:
			bad(`output.kind must be 'video', 'image', 'svg' or 'pdf'`);
	}
	return output as RenderOutput;
}

/** Validate template `variables` (an object of strings, or absent). */
export function checkVariables(variables: unknown): Record<string, string> | undefined {
	if (variables === undefined) return undefined;
	if (variables === null || typeof variables !== 'object' || Array.isArray(variables) || Object.values(variables).some((value) => typeof value !== 'string')) {
		throw new RenderError('invalid_options', 'variables must be an object of strings');
	}
	return variables as Record<string, string>;
}

function findScene(doc: CFDocument, sceneId: string | undefined): Scene {
	const scene = sceneId === undefined ? doc.scenes[0] : doc.scenes.find((candidate) => candidate.id === sceneId);
	if (!scene) throw new RenderError('unknown_scene', `scene ${JSON.stringify(sceneId)} is not in the document`);
	return scene;
}

/** Text faces of the drawn scenes that the measurer cannot outline (SVG and PDF need outlines). */
function missingOutlineFamilies(scenes: readonly Scene[], canOutline: (family: string, weight?: number, italic?: boolean) => boolean): string[] {
	const missing = new Set<string>();
	for (const scene of scenes) {
		for (const node of sceneNodes(scene)) {
			if (node.type === 'text') {
				const faces = [node.base, ...node.runs.map((run) => ({ ...node.base, ...run.style }))];
				for (const face of faces) if (!canOutline(face.fontFamily, face.fontWeight, face.italic)) missing.add(face.fontFamily);
			} else if (node.type === 'procedural') {
				const family = proceduralFontFamily(node);
				if (family !== undefined && !canOutline(family)) missing.add(family);
			}
		}
	}
	return [...missing].sort();
}

/**
 * Every asset id the exported project can load: nodes of every layer (guides
 * too), image variable defaults, 3D model sources and audio-track clips.
 * Video assets among them are transcoded (also those only heard through
 * audio nodes or clips), audio assets are measured.
 */
function referencedAssetIds(doc: CFDocument): Set<string> {
	const ids = new Set<string>();
	for (const scene of doc.scenes) {
		for (const node of sceneNodes(scene, true)) {
			const assetId = (node as { assetId?: unknown }).assetId;
			if (typeof assetId === 'string') ids.add(assetId);
			else if (node.type === 'image' && typeof node.assetId === 'object') {
				const value = doc.variables[node.assetId.var]?.default;
				if (value) ids.add(value);
			}
			if (node.type === 'model3d' && node.source.kind === 'asset') ids.add(node.source.assetId);
		}
	}
	for (const track of doc.audioTracks) for (const clip of track.clips) ids.add(clip.assetId);
	for (const variable of Object.values(doc.variables)) if (variable.type === 'image' && variable.default) ids.add(variable.default);
	return ids;
}

/** The referenced assets of `kind`, sorted by id. */
function assetIdsOfKind(doc: CFDocument, kind: 'video' | 'audio'): string[] {
	return [...referencedAssetIds(doc)].filter((id) => doc.assets[id]?.kind === kind).sort();
}

/** The document without sound (a still needs no audio mix): audio nodes and tracks dropped, video nodes muted. */
function silent(doc: CFDocument): CFDocument {
	const strip = (nodes: readonly Node[]): Node[] =>
		nodes.filter((node) => node.type !== 'audio').map((node) => (node.type === 'group' ? { ...node, children: strip(node.children) } : node.type === 'video' ? { ...node, muted: true } : node));
	return { ...doc, audioTracks: [], scenes: doc.scenes.map((scene) => ({ ...scene, layers: scene.layers.map((layer) => ({ ...layer, children: strip(layer.children) })) })) };
}

/**
 * The frame whose time lies in `[startMs, endMs)` nearest to `startMs + atMs`.
 * The HyperFrames runtime draws frame `f` at core `frameToMs(f)` (`round(f * 1000 / fps)` ms), and
 * scene boundaries need not fall on the frame grid, so the plain rounded frame
 * could belong to the neighbouring scene. Exported for tests.
 * @throws RenderError `invalid_options` when no frame time falls in the scene.
 */
export function stillFrame(startMs: number, endMs: number, atMs: number, fps: Fps): number {
	const time = (frame: number): number => frameToMs(frame, fps);
	let first = Math.ceil((startMs * fps) / 1000);
	while (first > 0 && time(first - 1) >= startMs) first -= 1;
	while (time(first) < startMs) first += 1;
	let last = Math.ceil((endMs * fps) / 1000);
	while (time(last) >= endMs) last -= 1;
	while (time(last + 1) < endMs) last += 1;
	if (last < first) throw new RenderError('invalid_options', `no frame at ${fps} fps falls inside the scene (${startMs}..${endMs} ms)`);
	return Math.min(Math.max(Math.round(((startMs + atMs) * fps) / 1000), first), last);
}

/** A core `BundleError` as the `RenderError` of a render: limits become `limit_exceeded`, the rest `bundle_rejected`. */
function bundleRejection(error: BundleError, prefix: string): RenderError {
	const limit = error.code === 'too_large' || error.code === 'too_many_entries' || error.code === 'too_complex';
	return new RenderError(limit ? 'limit_exceeded' : 'bundle_rejected', `${prefix} (${error.code}): ${error.message}`, {
		bundleCode: error.code,
		...(limit ? { limit: renderLimitOf(error.limit) } : {}),
		...(error.issues ? { issues: error.issues } : {}),
		cause: error
	});
}

/** `message` with the server's own folders replaced by placeholders, so errors never reveal its file system layout. */
export function scrubPaths(message: string, folders: readonly { path: string | undefined; label: string }[]): string {
	let out = message;
	for (const { path, label } of [...folders].filter((folder) => folder.path).sort((a, b) => b.path!.length - a.path!.length)) {
		out = out.split(path!).join(label);
	}
	return out;
}

/**
 * The limits a video asset must fit before FFmpeg decodes it: declared
 * `width` / `height` / `durationMs` first (no process at all), then the
 * probe of the file (`probed`), which must report a frame size. A probe
 * without a duration is accepted: the transcode is then cut just past the
 * duration limit (`-t`) and its output measured.
 */
function assertVideoAssetFits(id: string, info: { width?: number; height?: number; durationMs?: number }, limits: RenderLimits, probed = false): void {
	if (info.width !== undefined && info.height !== undefined) {
		assertFits(info.width, info.height, limits.maxSourceVideoWidth, limits.maxSourceVideoHeight, 'maxSourceVideoWidth', `video asset ${id}`);
	} else if (probed) {
		throw new RenderError('limit_exceeded', `video asset ${id} has no frame size FFprobe can read, so it cannot be checked against the size limit`, { limit: 'maxSourceVideoWidth' });
	}
	if (info.durationMs !== undefined && info.durationMs > limits.maxSourceVideoDurationMs) {
		throw new RenderError('limit_exceeded', `video asset ${id} is ${info.durationMs} ms long (max ${limits.maxSourceVideoDurationMs})`, { limit: 'maxSourceVideoDurationMs' });
	}
}

/**
 * The duration limit of an audio asset, declared (no process) or probed. A
 * probe without a duration is refused: the producer's audio mix decodes the
 * file as it is, so its length must be known.
 */
function assertAudioAssetFits(id: string, durationMs: number | undefined, limits: RenderLimits, probed = false): void {
	if (durationMs === undefined) {
		if (probed) throw new RenderError('limit_exceeded', `audio asset ${id} has no duration FFprobe can read, so it cannot be checked against the limit`, { limit: 'maxSourceAudioDurationMs' });
		return;
	}
	if (durationMs > limits.maxSourceAudioDurationMs) {
		throw new RenderError('limit_exceeded', `audio asset ${id} is ${durationMs} ms long (max ${limits.maxSourceAudioDurationMs})`, { limit: 'maxSourceAudioDurationMs' });
	}
}

/**
 * Render a `.cfz` bundle (see the module comment for the steps). Resolves
 * with the output file; rejects with a {@link RenderError}. Its message
 * never quotes the engine, producer, exporters or FFmpeg: an untyped failure
 * is `render_failed` "the render failed" and an FFmpeg failure a fixed
 * message per step, with the original error as `cause` (`errorDetail` for
 * logs). The temp folder is removed in every case, and a failed render
 * leaves no output file.
 */
export async function renderBundle(input: RenderBundleInput): Promise<RenderResult> {
	if (input === null || typeof input !== 'object') throw new RenderError('invalid_options', 'input must be an object');
	if (typeof input.workDir !== 'string' || input.workDir === '') throw new RenderError('invalid_options', 'workDir must be a non-empty path');
	let rawBundle: Uint8Array | string | undefined = input.bundle;
	const bundlePath = typeof rawBundle === 'string' ? resolve(rawBundle) : undefined;
	const output = checkOutput(input.output);
	const variables = checkVariables(input.variables);
	const limits = resolveLimits(input.limits);
	const engine = input.engine ?? hyperframesEngine();
	const ffmpeg = input.ffmpeg ?? {};
	const callerSignal = input.signal;
	const onProgress = input.onProgress;
	const rawWorkDir = input.workDir;
	const rawOutputPath = input.outputPath;
	// Drop the caller's input object before any await so `input.bundle` is not pinned in the async frame.
	input = undefined as never;
	const progress = (stage: RenderProgress['stage'], fraction: number): void => onProgress?.({ stage, fraction: Math.min(1, Math.max(0, fraction)) });

	// One signal for every step: the caller's abort or the wall clock.
	const controller = new AbortController();
	let timedOut = false;
	const onAbort = (): void => controller.abort(callerSignal?.reason);
	if (callerSignal?.aborted) throw new RenderError('aborted', 'the render was aborted', { cause: callerSignal.reason });
	callerSignal?.addEventListener('abort', onAbort, { once: true });
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort(new RenderError('timeout', `the render took longer than ${limits.maxWallClockMs} ms`, { limit: 'maxWallClockMs' }));
	}, limits.maxWallClockMs);
	timer.unref?.();
	const signal = controller.signal;

	const extension = output.kind === 'video' ? output.format : output.kind === 'image' ? (output.format === 'jpeg' ? 'jpg' : 'png') : output.kind;
	const workDir = resolve(rawWorkDir);
	const outputPath = resolve(rawOutputPath ?? join(workDir, `canvasforge-${randomUUID()}.${extension}`));
	let tempDir: string | undefined;
	try {
		await mkdir(workDir, { recursive: true });
		await mkdir(dirname(outputPath), { recursive: true });
		tempDir = await mkdtemp(join(workDir, '.cf-render-'));

		// 1. Unpack, variables, limits.
		progress('unpack', 0);
		let bytes: Uint8Array | undefined;
		if (typeof rawBundle === 'string') {
			const info = await stat(rawBundle);
			if (info.size > limits.maxBundleBytes) throw new RenderError('limit_exceeded', `the bundle is ${info.size} bytes (max ${limits.maxBundleBytes})`, { limit: 'maxBundleBytes' });
			bytes = new Uint8Array(await readFile(rawBundle));
		} else if (rawBundle instanceof Uint8Array) {
			bytes = rawBundle;
		} else {
			throw new RenderError('invalid_options', 'bundle must be bytes or a file path');
		}
		rawBundle = undefined;
		if (bytes.length > limits.maxBundleBytes) throw new RenderError('limit_exceeded', `the bundle is ${bytes.length} bytes (max ${limits.maxBundleBytes})`, { limit: 'maxBundleBytes' });
		let unpacked: Awaited<ReturnType<typeof unpackBundle>> | undefined;
		const coreLimits = bundleLimits(limits);
		try {
			unpacked = await unpackBundle(bytes, coreLimits);
		} catch (error) {
			if (error instanceof BundleError) throw bundleRejection(error, 'bundle rejected');
			throw error;
		} finally {
			bytes = undefined;
		}
		const warnings: RenderWarning[] = [];
		// SVG assets are sanitised here with core's allow-list sanitiser (the same rules the renderer, exporter-svg and
		// the HyperFrames runtime apply), so every later step reads the same safe markup; core already refused SVGs
		// the sanitiser cannot read.
		let files: Map<string, Uint8Array> | undefined = new Map(unpacked.files);
		for (const id of Object.keys(unpacked.document.assets).sort()) {
			const asset = unpacked.document.assets[id]!;
			if ((asset.mime.split(';', 1)[0] ?? '').trim().toLowerCase() !== 'image/svg+xml') continue;
			const path = assetPathFromSrc(asset.src)!;
			const original = unpacked.files.get(path)!;
			const { xml, removed } = sanitizeSvgDetailed(decodeUtf8Strict(original) ?? '');
			files.set(path, new TextEncoder().encode(xml));
			const count = removed.elements + removed.attributes + removed.styles;
			if (count > 0) {
				warnings.push({
					source: 'bundle',
					code: 'svg_sanitized',
					message: `SVG asset ${id}: removed ${removed.elements} element(s), ${removed.attributes} attribute(s) and ${removed.styles} style declaration(s) that are unsafe or unsupported`
				});
			}
		}
		let doc: CFDocument | undefined;
		try {
			doc = variables ? applyTemplateVariables(unpacked.document, variables) : unpacked.document;
		} catch (error) {
			if (error instanceof TemplateError) throw new RenderError('invalid_variables', error.message, { cause: error });
			throw error;
		} finally {
			unpacked = undefined;
		}
		// Variables may only name bundle assets and can lengthen text: check both again after applying them (D14).
		try {
			assertSelfContained(doc);
			assertDocumentLimits(doc, coreLimits);
		} catch (error) {
			if (error instanceof BundleError) throw bundleRejection(error, 'document rejected after applying variables');
			throw error;
		}
		// The document as the renderer draws it: values applied, or the template view.
		let drawn: CFDocument | undefined = variables ? doc : resolveTemplate(doc, null);
		const fileOf = (asset: AssetRef): Uint8Array => {
			const path = assetPathFromSrc(asset.src);
			const file = path === null ? undefined : files?.get(path);
			if (!file) throw new RenderError('bundle_rejected', `asset ${asset.id} has no file in the bundle`, { bundleCode: 'missing_asset' });
			return file;
		};
		progress('unpack', 1);
		signal.throwIfAborted();

		let mime: string;
		if (output.kind === 'svg') {
			const scene = findScene(drawn, output.sceneId);
			const atMs = output.atMs ?? scenePosterMs(drawn, scene.id);
			if (atMs >= scene.durationMs) throw new RenderError('invalid_options', `output.atMs must be below the scene duration (${scene.durationMs} ms)`);
			progress('svg', 0);
			const [{ toSVGDetailed }, { documentOutlineMeasurer }] = await Promise.all([import('@canvasforge/exporter-svg'), import('@canvasforge/exporter-pdf')]);
			const fonts = await documentOutlineMeasurer(doc, { loadAsset: async (asset) => fileOf(asset) });
			const missing = missingOutlineFamilies([scene], fonts.measurer.canOutline);
			if (missing.length > 0) {
				throw new RenderError('missing_fonts', `no TrueType, OpenType or WOFF file for ${missing.map((family) => `"${family}"`).join(', ')} in the bundle`, { families: missing });
			}
			const result = await toSVGDetailed(doc, scene.id, { localMs: atMs, measurer: fonts.measurer, textAsPaths: true, camera: true, loadAsset: async (asset) => fileOf(asset) });
			for (const warning of result.warnings) warnings.push({ source: 'svg', code: warning.reason, message: warning.message, nodeId: warning.nodeId, sceneId: scene.id });
			signal.throwIfAborted();
			await writeFile(outputPath, result.svg);
			mime = MIME.svg;
			progress('svg', 1);
		} else if (output.kind === 'pdf') {
			const sceneIds = output.sceneIds ?? doc.scenes.map((scene) => scene.id);
			for (const id of sceneIds) findScene(doc, id);
			progress('pdf', 0);
			const [{ toPDFDetailed, documentOutlineMeasurer, PdfExportError }, { parseHTML }] = await Promise.all([import('@canvasforge/exporter-pdf'), import('linkedom')]);
			const fonts = await documentOutlineMeasurer(doc, { loadAsset: async (asset) => fileOf(asset) });
			const dom = parseHTML('<!doctype html><html><head></head><body></body></html>') as unknown as PdfDom;
			let result: Awaited<ReturnType<typeof toPDFDetailed>>;
			try {
				result = await toPDFDetailed(doc, {
					sceneIds,
					measurer: fonts.measurer,
					loadAsset: async (asset) => fileOf(asset),
					dom,
					signal,
					onProgress: ({ done, total }) => progress('pdf', total === 0 ? 1 : done / total)
				});
			} catch (error) {
				if (error instanceof PdfExportError && error.code === 'missing_fonts') {
					throw new RenderError('missing_fonts', `${error.message} (the bundle needs TrueType, OpenType or WOFF files for PDF text)`, { families: [...(error.families ?? [])], cause: error });
				}
				throw error;
			}
			for (const warning of result.warnings) warnings.push({ source: 'pdf', code: warning.reason, message: warning.message, nodeId: warning.nodeId, sceneId: warning.sceneId });
			await writeFile(outputPath, result.bytes);
			mime = MIME.pdf;
			progress('pdf', 1);
		} else {
			// 2. Limits of the browser renders.
			let fps: number;
			let frame = 0;
			let source: CFDocument | undefined = drawn;
			const docWidth = doc.width;
			const docHeight = doc.height;
			let stillSize = { width: docWidth, height: docHeight };
			if (output.kind === 'video') {
				assertFits(doc.width, doc.height, limits.maxVideoWidth, limits.maxVideoHeight, 'maxVideoWidth', 'the video');
				if (doc.width % 2 !== 0 || doc.height % 2 !== 0) throw new RenderError('invalid_options', `video sizes must be even, the document is ${doc.width} x ${doc.height} px`);
				const durationMs = totalDurationMs(doc);
				if (durationMs > limits.maxDurationMs) throw new RenderError('limit_exceeded', `the video is ${durationMs} ms long (max ${limits.maxDurationMs})`, { limit: 'maxDurationMs' });
				fps = output.fps ?? (doc.fps <= limits.maxFps ? doc.fps : Math.max(...FPS_VALUES.filter((value) => value <= limits.maxFps)));
				if (!Number.isFinite(fps) || fps > limits.maxFps) throw new RenderError('limit_exceeded', `${output.fps ?? doc.fps} fps is above the limit of ${limits.maxFps}`, { limit: 'maxFps' });
				source = doc;
			} else {
				const scale = output.scale ?? 1;
				stillSize = { width: Math.max(1, Math.round(doc.width * scale)), height: Math.max(1, Math.round(doc.height * scale)) };
				// Chrome draws the frame at the document size and FFmpeg scales it afterwards, so both sizes must fit.
				assertFits(doc.width, doc.height, limits.maxImageWidth, limits.maxImageHeight, 'maxImageWidth', 'the drawn frame');
				assertFits(stillSize.width, stillSize.height, limits.maxImageWidth, limits.maxImageHeight, 'maxImageWidth', 'the image');
				const scene = findScene(drawn, output.sceneId);
				const atMs = output.atMs ?? scenePosterMs(drawn, scene.id);
				if (atMs >= scene.durationMs) throw new RenderError('invalid_options', `output.atMs must be below the scene duration (${scene.durationMs} ms)`);
				const segment = resolveTimeline(drawn).find((candidate) => candidate.scene.id === scene.id)!;
				fps = doc.fps;
				frame = stillFrame(segment.startMs, segment.endMs, atMs, doc.fps);
				source = silent(doc);
			}

			// 3. Media assets. Declared sizes and durations are checked before any process starts, probed ones before
			// FFmpeg decodes. Every video asset the project can load is transcoded (S3: VP9/Opus WebM, CFR at the
			// output fps, 1 s GOP), also one that is only heard through audio nodes or clips, so no raw MP4 / WebM
			// reaches Chrome or the producer's audio mix; audio assets are probed for their length.
			const transcoded = new Map<string, { bytes: Uint8Array; probe: MediaProbe }>();
			const byPath = new Map<string, { bytes: Uint8Array; probe: MediaProbe }>();
			const videos = assetIdsOfKind(source, 'video');
			const audios = assetIdsOfKind(source, 'audio');
			for (const id of videos) assertVideoAssetFits(id, source.assets[id]!, limits);
			for (const id of audios) assertAudioAssetFits(id, source.assets[id]!.durationMs, limits);
			if (videos.length + audios.length > 0) {
				progress('transcode', 0);
				const media = join(tempDir, 'media');
				await mkdir(media, { recursive: true });
				const total = videos.length + audios.length;
				const probedAudio = new Set<string>();
				for (const [index, id] of audios.entries()) {
					const asset = source.assets[id]!;
					const path = assetPathFromSrc(asset.src)!;
					if (!probedAudio.has(path)) {
						const sourceFile = join(media, `audio-${index}`);
						await writeFile(sourceFile, fileOf(asset));
						let probe: MediaProbe;
						try {
							probe = await probeMedia(sourceFile, ffmpeg, signal, inputFormatForMime(asset.mime));
						} catch (error) {
							if (signal.aborted) throw error;
							throw new RenderError('transcode_failed', `audio asset ${id} could not be read`, { cause: error });
						}
						if (!probe.hasAudio) throw new RenderError('transcode_failed', `audio asset ${id} has no audio stream`);
						assertAudioAssetFits(id, probe.durationMs, limits, true);
						probedAudio.add(path);
					}
					progress('transcode', (index + 1) / total);
				}
				for (const [index, id] of videos.entries()) {
					const asset = source.assets[id]!;
					const path = assetPathFromSrc(asset.src)!;
					let done = byPath.get(path);
					if (!done) {
						const sourceFile = join(media, `${index}-source`);
						const targetFile = join(media, `${index}.webm`);
						await writeFile(sourceFile, fileOf(asset));
						try {
							const inputFormat = inputFormatForMime(asset.mime);
							const { source: probe, result } = await transcodeToWebm(sourceFile, targetFile, {
								...ffmpeg,
								fps,
								signal,
								// The output is cut a second past the duration limit, so a longer output means a longer source.
								maxDurationMs: limits.maxSourceVideoDurationMs + 1000,
								...(inputFormat ? { inputFormat } : {}),
								check: (probed) => assertVideoAssetFits(id, probed, limits, true)
							});
							assertVideoAssetFits(id, { durationMs: result.durationMs }, limits);
							done = { bytes: new Uint8Array(await readFile(targetFile)), probe: { ...result, hasAudio: probe.hasAudio && result.hasAudio } };
						} catch (error) {
							if (signal.aborted || error instanceof RenderError) throw error;
							throw new RenderError('transcode_failed', `video asset ${id} could not be transcoded`, { cause: error });
						}
						byPath.set(path, done);
					}
					transcoded.set(id, done);
					progress('transcode', (audios.length + index + 1) / total);
				}
				const assets = { ...source.assets };
				for (const [id, { probe }] of transcoded) {
					const { sha256: _sha, bytes: _bytes, ...rest } = assets[id]!;
					assets[id] = {
						...rest,
						mime: 'video/webm',
						hasAudio: probe.hasAudio,
						...(rest.durationMs === undefined && probe.durationMs !== undefined ? { durationMs: probe.durationMs } : {}),
						...(rest.width === undefined && probe.width !== undefined ? { width: probe.width } : {}),
						...(rest.height === undefined && probe.height !== undefined ? { height: probe.height } : {})
					};
				}
				source = { ...source, assets };
			}
			signal.throwIfAborted();

			// 4. Mode 1 HyperFrames project.
			progress('export', 0);
			const { exportFrameSourceProject, HyperFramesExportError } = await import('@canvasforge/exporter-hyperframes');
			let project: Awaited<ReturnType<typeof exportFrameSourceProject>> | undefined;
			try {
				project = await exportFrameSourceProject(source, {
					fps,
					assets: { loadBytes: async (asset) => transcoded.get(asset.id)?.bytes ?? fileOf(asset) },
					signal,
					onProgress: ({ loaded, total }) => progress('export', total === 0 ? 1 : loaded / total),
					onWarning: (warning) => warnings.push({ source: 'hyperframes', code: warning.code, message: warning.message })
				});
			} catch (error) {
				if (error instanceof HyperFramesExportError && error.code === 'missing_fonts') {
					throw new RenderError('missing_fonts', `${error.message} (the bundle must carry every font it draws with)`, { families: [...error.families], cause: error });
				}
				throw error;
			}
			const projectDir = join(tempDir, 'project');
			for (const [path, content] of project) {
				const target = resolve(projectDir, path);
				if (!target.startsWith(projectDir + sep)) throw new RenderError('render_failed', `unsafe project path ${JSON.stringify(path)}`);
				await mkdir(dirname(target), { recursive: true });
				await writeFile(target, content);
			}
			// Everything needed for rendering is now on disk in `projectDir`: release the in-memory bundle,
			// transcoded media, and exported project buffers before Chrome and FFmpeg run.
			project.clear();
			project = undefined;
			transcoded.clear();
			byPath.clear();
			files.clear();
			files = undefined;
			doc = undefined;
			drawn = undefined;
			source = undefined;
			progress('export', 1);
			signal.throwIfAborted();

			// 5. Render.
			progress('render', 0);
			if (output.kind === 'video') {
				await engine.renderVideo({
					projectDir,
					outputPath,
					format: output.format,
					fps,
					quality: output.quality ?? 'standard',
					signal,
					onProgress: (fraction) => progress('render', fraction)
				});
				mime = MIME[output.format];
			} else {
				const still = join(tempDir, 'still.png');
				await engine.renderFrame({ projectDir, outputPath: still, fps, frame, signal, width: docWidth, height: docHeight });
				progress('render', 1);
				const scaled = stillSize.width !== docWidth || stillSize.height !== docHeight;
				if (output.format === 'png' && !scaled) {
					await writeFile(outputPath, await readFile(still));
				} else {
					progress('convert', 0);
					try {
						await convertStill(still, outputPath, { ...ffmpeg, format: output.format, ...stillSize, scaled, signal });
					} catch (error) {
						if (signal.aborted) throw error;
						throw new RenderError('render_failed', 'the still could not be converted', { cause: error });
					}
					progress('convert', 1);
				}
				mime = MIME[output.format];
			}
			progress('render', 1);
		}
		signal.throwIfAborted();
		const info = await stat(outputPath);
		progress('done', 1);
		return { path: outputPath, mime, bytes: info.size, warnings };
	} catch (error) {
		await rm(outputPath, { force: true }).catch(() => undefined);
		if (timedOut) throw new RenderError('timeout', `the render took longer than ${limits.maxWallClockMs} ms`, { limit: 'maxWallClockMs', cause: error });
		if (callerSignal?.aborted) throw new RenderError('aborted', 'the render was aborted', { cause: callerSignal.reason });
		// Typed messages can name the temp, work and output paths: replace them.
		const folders = [
			{ path: tempDir, label: '<temp>' },
			{ path: workDir, label: '<workDir>' },
			{ path: outputPath, label: '<output>' },
			{ path: bundlePath, label: '<bundle>' }
		];
		if (error instanceof RenderError) {
			const scrubbed = scrubPaths(error.message, folders);
			if (scrubbed === error.message) throw error;
			throw new RenderError(error.code, scrubbed, {
				...(error.limit !== undefined ? { limit: error.limit } : {}),
				...(error.bundleCode !== undefined ? { bundleCode: error.bundleCode } : {}),
				...(error.issues !== undefined ? { issues: error.issues } : {}),
				...(error.families !== undefined ? { families: error.families } : {}),
				cause: error
			});
		}
		// Anything untyped (engine, producer, exporter, file system) is internal: its text stays in `cause`, for the log.
		throw new RenderError('render_failed', 'the render failed', { cause: error });
	} finally {
		clearTimeout(timer);
		callerSignal?.removeEventListener('abort', onAbort);
		if (tempDir !== undefined) await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
	}
}
