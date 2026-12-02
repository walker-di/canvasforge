/**
 * `renderBundle`: a self-contained `.cfz` bundle to a video, a still, an SVG
 * or a PDF (plan section 2.12). Steps:
 *
 * 1. `unpackBundle` (core; self-containment, paths, sizes and hashes checked),
 *    template `variables` applied, limits enforced.
 * 2. SVG / PDF: exporter-svg / exporter-pdf in Node, text outlined with the
 *    bundle's own font files (never system fonts, spike S5).
 * 3. Video assets: FFmpeg transcode to VP9/Opus WebM, constant frame rate at
 *    the output fps, 1 s GOP (spike S3).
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
	assetPathFromSrc,
	assertSelfContained,
	frameToMs,
	proceduralFontFamily,
	resolveTemplate,
	resolveTimeline,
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
import { convertStill, describeProcessError, transcodeToWebm, type FfmpegOptions, type MediaProbe } from './ffmpeg.js';
import { assertFits, resolveLimits, type RenderLimits } from './limits.js';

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
	/** The step that reported it. */
	source: 'svg' | 'pdf' | 'hyperframes';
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

/** Video asset ids drawn by video nodes (the transcode set). */
function videoAssetIds(doc: CFDocument): string[] {
	const ids = new Set<string>();
	for (const scene of doc.scenes) for (const node of sceneNodes(scene, true)) if (node.type === 'video') ids.add(node.assetId);
	return [...ids].filter((id) => doc.assets[id]?.kind === 'video').sort();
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

/**
 * Render a `.cfz` bundle (see the module comment for the steps). Resolves
 * with the output file; rejects with a {@link RenderError}. The temp folder
 * is removed in every case, and a failed render leaves no output file.
 */
export async function renderBundle(input: RenderBundleInput): Promise<RenderResult> {
	if (input === null || typeof input !== 'object') throw new RenderError('invalid_options', 'input must be an object');
	if (typeof input.workDir !== 'string' || input.workDir === '') throw new RenderError('invalid_options', 'workDir must be a non-empty path');
	const output = checkOutput(input.output);
	const variables = checkVariables(input.variables);
	const limits = resolveLimits(input.limits);
	const engine = input.engine ?? hyperframesEngine();
	const ffmpeg = input.ffmpeg ?? {};
	const progress = (stage: RenderProgress['stage'], fraction: number): void => input.onProgress?.({ stage, fraction: Math.min(1, Math.max(0, fraction)) });

	// One signal for every step: the caller's abort or the wall clock.
	const controller = new AbortController();
	let timedOut = false;
	const onAbort = (): void => controller.abort(input.signal?.reason);
	if (input.signal?.aborted) throw new RenderError('aborted', 'the render was aborted', { cause: input.signal.reason });
	input.signal?.addEventListener('abort', onAbort, { once: true });
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort(new RenderError('timeout', `the render took longer than ${limits.maxWallClockMs} ms`, { limit: 'maxWallClockMs' }));
	}, limits.maxWallClockMs);
	timer.unref?.();
	const signal = controller.signal;

	const extension = output.kind === 'video' ? output.format : output.kind === 'image' ? (output.format === 'jpeg' ? 'jpg' : 'png') : output.kind;
	const workDir = resolve(input.workDir);
	const outputPath = resolve(input.outputPath ?? join(workDir, `canvasforge-${randomUUID()}.${extension}`));
	let tempDir: string | undefined;
	try {
		await mkdir(workDir, { recursive: true });
		await mkdir(dirname(outputPath), { recursive: true });
		tempDir = await mkdtemp(join(workDir, '.cf-render-'));

		// 1. Unpack, variables, limits.
		progress('unpack', 0);
		let bytes: Uint8Array;
		if (typeof input.bundle === 'string') {
			const info = await stat(input.bundle);
			if (info.size > limits.maxBundleBytes) throw new RenderError('limit_exceeded', `the bundle is ${info.size} bytes (max ${limits.maxBundleBytes})`, { limit: 'maxBundleBytes' });
			bytes = new Uint8Array(await readFile(input.bundle));
		} else if (input.bundle instanceof Uint8Array) {
			bytes = input.bundle;
		} else {
			throw new RenderError('invalid_options', 'bundle must be bytes or a file path');
		}
		if (bytes.length > limits.maxBundleBytes) throw new RenderError('limit_exceeded', `the bundle is ${bytes.length} bytes (max ${limits.maxBundleBytes})`, { limit: 'maxBundleBytes' });
		let unpacked: Awaited<ReturnType<typeof unpackBundle>>;
		try {
			unpacked = await unpackBundle(bytes, { maxExpandedBytes: limits.maxBundleBytes });
		} catch (error) {
			if (error instanceof BundleError) {
				const limit = error.code === 'too_large' || error.code === 'too_many_entries';
				throw new RenderError(limit ? 'limit_exceeded' : 'bundle_rejected', `bundle rejected (${error.code}): ${error.message}`, {
					bundleCode: error.code,
					...(limit ? { limit: 'maxBundleBytes' as const } : {}),
					...(error.issues ? { issues: error.issues } : {}),
					cause: error
				});
			}
			throw error;
		}
		const files = unpacked.files;
		let doc: CFDocument;
		try {
			doc = variables ? applyTemplateVariables(unpacked.document, variables) : unpacked.document;
		} catch (error) {
			if (error instanceof TemplateError) throw new RenderError('invalid_variables', error.message, { cause: error });
			throw error;
		}
		// Variables may only name bundle assets; check again after applying them (D14).
		try {
			assertSelfContained(doc);
		} catch (error) {
			if (error instanceof BundleError) throw new RenderError('bundle_rejected', error.message, { bundleCode: error.code, ...(error.issues ? { issues: error.issues } : {}), cause: error });
			throw error;
		}
		// The document as the renderer draws it: values applied, or the template view.
		const drawn = variables ? doc : resolveTemplate(doc, null);
		const fileOf = (asset: AssetRef): Uint8Array => {
			const path = assetPathFromSrc(asset.src);
			const file = path === null ? undefined : files.get(path);
			if (!file) throw new RenderError('bundle_rejected', `asset ${asset.id} has no file in the bundle`, { bundleCode: 'missing_asset' });
			return file;
		};
		progress('unpack', 1);
		signal.throwIfAborted();

		const warnings: RenderWarning[] = [];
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
			let source = drawn;
			let stillSize = { width: doc.width, height: doc.height };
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

			// 3. Transcode video assets (S3): VP9/Opus WebM, CFR at the output fps, 1 s GOP.
			const transcoded = new Map<string, { bytes: Uint8Array; probe: MediaProbe }>();
			const videos = videoAssetIds(source);
			if (videos.length > 0) {
				progress('transcode', 0);
				const media = join(tempDir, 'media');
				await mkdir(media, { recursive: true });
				const byPath = new Map<string, { bytes: Uint8Array; probe: MediaProbe }>();
				for (const [index, id] of videos.entries()) {
					const asset = source.assets[id]!;
					const path = assetPathFromSrc(asset.src)!;
					let done = byPath.get(path);
					if (!done) {
						const sourceFile = join(media, `${index}-source`);
						const targetFile = join(media, `${index}.webm`);
						await writeFile(sourceFile, fileOf(asset));
						try {
							const { source: probe, result } = await transcodeToWebm(sourceFile, targetFile, { ...ffmpeg, fps, signal });
							done = { bytes: new Uint8Array(await readFile(targetFile)), probe: { ...result, hasAudio: probe.hasAudio && result.hasAudio } };
						} catch (error) {
							if (signal.aborted) throw error;
							throw new RenderError('transcode_failed', `video asset ${id} could not be transcoded: ${describeProcessError(error)}`, { cause: error });
						}
						byPath.set(path, done);
					}
					transcoded.set(id, done);
					progress('transcode', (index + 1) / videos.length);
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
			let project: Awaited<ReturnType<typeof exportFrameSourceProject>>;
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
				await engine.renderFrame({ projectDir, outputPath: still, fps, frame, signal });
				progress('render', 1);
				const scaled = stillSize.width !== doc.width || stillSize.height !== doc.height;
				if (output.format === 'png' && !scaled) {
					await writeFile(outputPath, await readFile(still));
				} else {
					progress('convert', 0);
					try {
						await convertStill(still, outputPath, { ...ffmpeg, format: output.format, ...stillSize, scaled, signal });
					} catch (error) {
						if (signal.aborted) throw error;
						throw new RenderError('render_failed', `the still could not be converted: ${describeProcessError(error)}`, { cause: error });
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
		if (input.signal?.aborted) throw new RenderError('aborted', 'the render was aborted', { cause: input.signal.reason });
		if (error instanceof RenderError) throw error;
		throw new RenderError('render_failed', error instanceof Error ? error.message : String(error), { cause: error });
	} finally {
		clearTimeout(timer);
		input.signal?.removeEventListener('abort', onAbort);
		if (tempDir !== undefined) await rm(tempDir, { recursive: true, force: true });
	}
}
