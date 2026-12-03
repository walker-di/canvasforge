// Mode 2 (CF-402): `exportEditableProject`, the editable HTML + Web Animations HyperFrames project.
import {
	FPS_VALUES,
	encodeUtf8,
	frameToMs,
	invertMatrix,
	layoutText,
	multiplyMatrix,
	parseDocument,
	resolveTemplate,
	resolveTimeline,
	sha256Hex,
	type CFDocument,
	type Fps,
	type Matrix,
	type Node,
	type PathNode,
	type Rect,
	type Scene,
	type ShapeNode,
	type TextMeasurer,
	type TextNode
} from '@canvasforge/core';
import { audioElements } from '../audio.js';
import { prepareDocument, type ExportAssetLoader } from '../document.js';
import { HyperFramesExportError, type ExportSignal, type HyperFramesAssetProgress, type HyperFramesExportWarning } from '../errors.js';
import { INDEX_PATH } from '../html.js';
import { MAX_INDEX_HTML_BYTES, type HyperFramesProject } from '../project.js';
import { buildEditableComposition, rasterKey, type RasterImage } from './build.js';
import { rasterBox, worldMatrix } from './geometry.js';
import { planEditableExport, sceneNodes, sceneParents, walkDrawn, type EditableExportPlan, type EditableUnsupportedNode, type EditableUnsupportedReason } from './support.js';

/**
 * The mask a raster of a masked node must include (reason `mask`): draw
 * `target` (a copy of the mask target whose transform, anchor 0, places it
 * in the masked node's own px at that time; clip window, effects and
 * visibility already resolved) as the node's mask.
 */
export interface EditableRasterMask {
	readonly target: ShapeNode | PathNode;
	readonly inverse: boolean;
}

/** One raster `exportEditableProject` asks for (see {@link EditableExportOptions.rasterize}). */
export interface EditableRasterRequest {
	readonly sceneId: string;
	readonly nodeId: string;
	/** Scene-local time of the frame. */
	readonly localMs: number;
	/** Node-local px the PNG must cover exactly (renderer-pixi `NodeRasterizer.rasterize`'s `box`). */
	readonly box: Rect;
	/** The mask to draw with the node, or `null` (the node's own mask is otherwise ignored, as by the node rasterizer). */
	readonly mask: EditableRasterMask | null;
	readonly reasons: readonly EditableUnsupportedReason[];
	/**
	 * The document the ids refer to: the one passed to `exportEditableProject`,
	 * template resolved, with its own asset sources (not the project's
	 * `assets/…` paths), so the caller's asset loader and font registrations
	 * apply to it unchanged.
	 */
	readonly doc: CFDocument;
}

/**
 * Draws one node alone, as renderer-pixi's `NodeRasterizer.rasterize` does
 * (without its transform, opacity, blend mode, clip window and effects, with
 * its filters), and resolves with PNG bytes whose image covers `box`.
 */
export type EditableRasterizer = (request: EditableRasterRequest) => Promise<Uint8Array>;

/** Progress of {@link exportEditableProject}: asset files (`phase: 'assets'`), then rasters (`'rasters'`). */
export interface EditableExportProgress extends HyperFramesAssetProgress {
	readonly phase: 'assets' | 'rasters';
}

/** Options of {@link exportEditableProject}. */
export interface EditableExportOptions {
	/** Bytes of the document's assets (renderer-pixi's `AssetLoader` fits). */
	assets: ExportAssetLoader;
	/** `data-fps` (a render hint). Default `doc.fps`. One of 24, 25, 30, 50, 60. */
	fps?: number;
	/** Font policy, as mode 1 (`'require'` default). */
	fonts?: 'require' | 'fallback';
	/**
	 * Text measurer of the layout (the one the editor's renderer uses, e.g.
	 * renderer-pixi `createCanvasMeasurer`). Required when the document draws
	 * text (`measurer_required`): text is written as spans at the positions
	 * core `layoutText` gives, so lines break exactly as in the editor.
	 */
	measurer?: TextMeasurer;
	/**
	 * Draws the nodes the composition cannot express ({@link planEditableExport}).
	 * Without it, such a document fails with code `unsupported`.
	 */
	rasterize?: EditableRasterizer;
	/** Most raster frames of one animated node (frames are then spread evenly). Default 900. */
	rasterMaxFrames?: number;
	/** Aborts the export (`aborted`). */
	signal?: ExportSignal;
	onProgress?: (progress: EditableExportProgress) => void;
	/** Called for what the composition draws differently (`transition_fallback`, `rasterized`, `pitch_preserved`). */
	onWarning?: (warning: HyperFramesExportWarning) => void;
}

/** Default of {@link EditableExportOptions.rasterMaxFrames}. */
export const EDITABLE_RASTER_MAX_FRAMES = 900;

function* walkAll(nodes: readonly Node[]): Generator<Node> {
	for (const node of nodes) {
		yield node;
		if (node.type === 'group') yield* walkAll(node.children);
	}
}

/** Asset ids a node and its descendants use. */
function nodeAssetIds(node: Node, doc: CFDocument): string[] {
	const ids: string[] = [];
	for (const item of walkAll([node])) {
		if (item.type === 'image') {
			const id = typeof item.assetId === 'string' ? item.assetId : doc.variables[item.assetId.var]?.default;
			if (id) ids.push(id);
		} else if (item.type === 'svg') ids.push(item.assetId);
		else if (item.type === 'model3d' && item.source.kind === 'asset') ids.push(item.source.assetId);
	}
	return ids;
}

/**
 * Assets only rasterized or 3D nodes use: their bytes are not needed in
 * the project (the rasterizer loads them itself). Video and audio assets
 * always stay (the composition mixes their sound).
 */
function skippedAssets(doc: CFDocument, rasterized: ReadonlySet<string>): Set<string> {
	const skip = new Set<string>();
	const keep = new Set<string>();
	const visit = (nodes: readonly Node[], inside: boolean): void => {
		for (const node of nodes) {
			const here = inside || rasterized.has(node.id) || node.type === 'model3d';
			if (node.type !== 'group') for (const id of nodeAssetIds(node, doc)) (here ? skip : keep).add(id);
			if (node.type === 'group') visit(node.children, here);
		}
	};
	for (const scene of doc.scenes) for (const layer of scene.layers) visit(layer.children, false);
	for (const variable of Object.values(doc.variables)) if (variable.type === 'image' && variable.default) keep.add(variable.default);
	for (const id of keep) skip.delete(id);
	return skip;
}

/** The node's clip window intersected with its groups', scene-local ms. */
function clipWindow(node: Node, parents: ReadonlyMap<string, Node | undefined>): { start: number; end: number } {
	let start = -Infinity;
	let end = Infinity;
	for (let item: Node | undefined = node; item; item = parents.get(item.id)) {
		if (item.clip) {
			start = Math.max(start, item.clip.startMs);
			end = Math.min(end, item.clip.startMs + item.clip.durationMs);
		}
	}
	return { start, end };
}

/** Whether a mask target and its groups are visible at `localMs` (flags and clip windows). */
function targetVisibleAt(target: Node, parents: ReadonlyMap<string, Node | undefined>, localMs: number): boolean {
	for (let item: Node | undefined = target; item; item = parents.get(item.id)) {
		if (!item.visible) return false;
		if (item.clip && !(localMs >= item.clip.startMs && localMs < item.clip.startMs + item.clip.durationMs)) return false;
	}
	return true;
}

/**
 * The mask target of a masked node at `localMs` as a node in the masked
 * node's own px (decomposed affine with rotation 0: `scaleX = |(a, b)|`,
 * `skewY = atan2(b, a)`, `scaleY = |(c, d)|`, `skewX = atan2(c, d)`), or
 * `null` when the target covers nothing then.
 */
function maskAt(scene: Scene, node: Node, localMs: number, textHeight: (node: TextNode) => number): EditableRasterMask | null | 'none' {
	const link = node.mask;
	const byId = sceneNodes(scene);
	const parents = sceneParents(scene);
	const target = link ? byId.get(link.nodeId) : undefined;
	if (!link || !target || (target.type !== 'shape' && target.type !== 'path')) return 'none';
	if (!targetVisibleAt(target, parents, localMs)) return link.inverse ? 'none' : null;
	const nodeWorld = worldMatrix(node, parents, localMs, scene.durationMs, textHeight);
	const inverse = invertMatrix(nodeWorld);
	if (!inverse) return link.inverse ? 'none' : null;
	const m: Matrix = multiplyMatrix(inverse, worldMatrix(target, parents, localMs, scene.durationMs, textHeight));
	const [a, b, c, d, e, f] = m;
	const deg = 180 / Math.PI;
	const copy = {
		...target,
		visible: true,
		opacity: 1,
		transform: { x: e, y: f, scaleX: Math.hypot(a, b), scaleY: Math.hypot(c, d), rotation: 0, skewX: Math.atan2(c, d) * deg, skewY: Math.atan2(b, a) * deg, anchorX: 0, anchorY: 0 }
	} as ShapeNode | PathNode;
	delete copy.clip;
	delete copy.effects;
	delete copy.mask;
	return { target: copy, inverse: link.inverse === true };
}

/** One frame of an animated raster: document ms `[startMs, endMs)` showing scene time `localMs`. */
interface RasterFrame {
	startMs: number;
	endMs: number;
	localMs: number;
}

/** Frames of a node drawn per frame over its visible span: one per output frame, identical scene times merged, at most `max` (evenly strided). */
function rasterFrames(spanStart: number, spanEnd: number, sceneStart: number, fps: Fps, max: number): RasterFrame[] {
	const frames: RasterFrame[] = [];
	let k = Math.max(0, Math.floor((spanStart * fps) / 1000) - 1);
	while (frameToMs(k, fps) < spanStart) k++;
	for (; frameToMs(k, fps) < spanEnd; k++) {
		const at = frameToMs(k, fps);
		const localMs = Math.max(0, at - sceneStart);
		const previous = frames[frames.length - 1];
		if (previous && previous.localMs === localMs) continue;
		if (previous) previous.endMs = at;
		frames.push({ startMs: frames.length === 0 ? spanStart : at, endMs: spanEnd, localMs });
	}
	if (frames.length <= max) return frames;
	const stride = Math.ceil(frames.length / max);
	const kept: RasterFrame[] = [];
	for (let i = 0; i < frames.length; i += stride) {
		const frame = frames[i] as RasterFrame;
		const last = frames[Math.min(frames.length - 1, i + stride - 1)] as RasterFrame;
		kept.push({ startMs: frame.startMs, endMs: last.endMs, localMs: frame.localMs });
	}
	return kept;
}

/**
 * Export a document as a HyperFrames project in mode 2 ("editable", plan
 * section 2.9): the document as positioned HTML and SVG whose motion is Web
 * Animations (`element.animate()`, created paused, one per element and
 * property over the whole document), which HyperFrames 0.9.107 seeks
 * natively for each frame; no CanvasForge runtime and no third-party
 * script. Nodes it cannot express (see {@link planEditableExport})
 * are drawn from PNGs that `rasterize` makes (one, or one per frame when
 * their content moves); without `rasterize` such a document fails with
 * `unsupported` listing them.
 *
 * Files: `index.html`, then the asset, font and raster files it references
 * (`assets/<sha256>.<ext>`), sorted by path. The same document, assets and
 * rasters always give the same files.
 * @throws HyperFramesExportError (rejects) `invalid`, `missing_fonts`, `missing_asset`, `unsupported`, `measurer_required`, `too_large` or `aborted`.
 */
export async function exportEditableProject(doc: CFDocument, options: EditableExportOptions): Promise<HyperFramesProject> {
	const fps = options.fps ?? doc.fps;
	if (!(FPS_VALUES as readonly number[]).includes(fps)) {
		throw new HyperFramesExportError('invalid', `fps must be one of ${FPS_VALUES.join(', ')}, got ${String(fps)}`);
	}
	if (options.fonts !== undefined && options.fonts !== 'require' && options.fonts !== 'fallback') {
		throw new HyperFramesExportError('invalid', `fonts must be 'require' or 'fallback', got ${JSON.stringify(options.fonts)}`);
	}
	const maxFrames = options.rasterMaxFrames ?? EDITABLE_RASTER_MAX_FRAMES;
	if (!(Number.isInteger(maxFrames) && maxFrames >= 1)) throw new HyperFramesExportError('invalid', `rasterMaxFrames must be an integer >= 1, got ${String(maxFrames)}`);
	try {
		options.signal?.throwIfAborted();
		const parsed = parseDocument(doc);
		let rasterized = new Set<string>();
		let plan: EditableExportPlan = { unsupported: [], transitionFallbacks: [], blendIsolated: [] };
		// The document as given (template resolved): what `rasterize` draws from, with the caller's own asset sources.
		let source: CFDocument | undefined;
		if (parsed.ok) {
			const resolved = resolveTemplate(parsed.value, null);
			source = resolved;
			plan = planEditableExport(resolved);
			if (plan.unsupported.length > 0 && !options.rasterize) {
				const list = plan.unsupported.map((node) => `${node.nodeId} (${node.reasons.join(', ')})`).join('; ');
				throw new HyperFramesExportError('unsupported', `the editable export cannot express these nodes without a rasterize callback: ${list}`, { unsupported: plan.unsupported });
			}
			let text = false;
			for (const scene of resolved.scenes) walkDrawn(scene, (node) => void (node.type === 'text' && (text = true)));
			if (text && !options.measurer) throw new HyperFramesExportError('measurer_required', 'the document draws text: pass a measurer (the editor renderer’s text measurer)');
			rasterized = new Set(plan.unsupported.map((node) => `${node.sceneId}\u0000${node.nodeId}`));
		}
		const rasterIds = new Set(plan.unsupported.map((node) => node.nodeId));
		const skip = source ? skippedAssets(source, rasterIds) : new Set<string>();
		const prepared = await prepareDocument(doc, options.assets, {
			...(options.fonts ? { fonts: options.fonts } : {}),
			...(options.signal ? { signal: options.signal } : {}),
			...(options.onProgress ? { onProgress: (progress: HyperFramesAssetProgress) => options.onProgress?.({ phase: 'assets', ...progress }) } : {}),
			load: (id) => !skip.has(id)
		});
		const resolved = resolveTemplate(prepared.document, null);
		const files = new Map<string, Uint8Array>(prepared.files);
		const measurer = options.measurer;
		const layouts = new Map<TextNode, number>();
		const textHeight = (node: TextNode): number => {
			let height = layouts.get(node);
			if (height === undefined) {
				if (!measurer) throw new HyperFramesExportError('measurer_required', 'the document draws text: pass a measurer');
				height = layoutText({ text: node.text, runs: node.runs, base: node.base, paragraph: node.paragraph, width: node.width }, measurer).height;
				layouts.set(node, height);
			}
			return height;
		};

		// Rasters.
		const rasters = new Map<string, RasterImage[]>();
		const jobs: { scene: Scene; node: Node; unsupported: EditableUnsupportedNode; frames: RasterFrame[] | null }[] = [];
		const timeline = resolveTimeline(resolved);
		for (const unsupported of plan.unsupported) {
			if (!rasterized.has(`${unsupported.sceneId}\u0000${unsupported.nodeId}`)) continue;
			const index = resolved.scenes.findIndex((scene) => scene.id === unsupported.sceneId);
			const scene = resolved.scenes[index];
			const node = scene ? sceneNodes(scene).get(unsupported.nodeId) : undefined;
			const segment = timeline[index];
			if (!scene || !node || !segment) continue;
			if (!unsupported.animated) {
				jobs.push({ scene, node, unsupported, frames: null });
				continue;
			}
			const previous = timeline[index - 1];
			const transition = scene.transitionIn;
			const transitionMs = index > 0 && previous && transition && transition.kind !== 'cut' && transition.durationMs > 0 ? Math.min(transition.durationMs, previous.durationMs) : 0;
			const window = clipWindow(node, sceneParents(scene));
			const start = window.start <= 0 ? segment.startMs - transitionMs : segment.startMs + window.start;
			const end = Math.min(segment.endMs, segment.startMs + window.end);
			jobs.push({ scene, node, unsupported, frames: end > start ? rasterFrames(start, end, segment.startMs, fps as Fps, maxFrames) : [] });
		}
		const total = jobs.reduce((sum, job) => sum + (job.frames ? job.frames.length : 1), 0);
		let done = 0;
		if (jobs.length > 0) options.onProgress?.({ phase: 'rasters', loaded: 0, total });
		const rasterize = options.rasterize;
		const draw = async (job: (typeof jobs)[number], localMs: number): Promise<RasterImage | null> => {
			options.signal?.throwIfAborted();
			const box = rasterBox(job.node, localMs, job.scene.durationMs, textHeight);
			let mask: EditableRasterMask | null = null;
			if (job.unsupported.reasons.includes('mask')) {
				const at = maskAt(job.scene, job.node, localMs, textHeight);
				if (at === null) return null;
				if (at !== 'none') mask = at;
			}
			if (!(box.width > 0 && box.height > 0) || !rasterize) return null;
			let bytes: Uint8Array;
			try {
				bytes = await rasterize({ sceneId: job.scene.id, nodeId: job.node.id, localMs, box, mask, reasons: job.unsupported.reasons, doc: source ?? resolved });
			} catch (error) {
				options.signal?.throwIfAborted();
				throw new HyperFramesExportError('unsupported', `rasterize failed for node ${job.node.id} at ${localMs} ms: ${error instanceof Error ? error.message : String(error)}`, {
					unsupported: [job.unsupported],
					cause: error
				});
			}
			if (!(bytes instanceof Uint8Array)) throw new HyperFramesExportError('unsupported', `rasterize did not return PNG bytes for node ${job.node.id}`, { unsupported: [job.unsupported] });
			const copy = bytes.slice();
			const path = `assets/${await sha256Hex(copy)}.png`;
			if (!files.has(path)) files.set(path, copy);
			return { path, box, startMs: null, endMs: null };
		};
		for (const job of jobs) {
			const images: RasterImage[] = [];
			if (job.frames === null) {
				const image = await draw(job, 0);
				if (image) images.push(image);
				options.onProgress?.({ phase: 'rasters', loaded: ++done, total });
			} else {
				for (const frame of job.frames) {
					const image = await draw(job, frame.localMs);
					if (image) images.push({ ...image, startMs: frame.startMs, endMs: frame.endMs });
					options.onProgress?.({ phase: 'rasters', loaded: ++done, total });
				}
			}
			rasters.set(rasterKey(job.scene.id, job.node.id), images);
		}
		options.signal?.throwIfAborted();

		// The composition.
		const audio = audioElements(prepared.document, prepared.pathOf);
		const built = await buildEditableComposition({
			doc: resolved,
			fps,
			pathOf: prepared.pathOf,
			fileBytes: (path) => files.get(path),
			...(measurer ? { measurer } : {}),
			rasters,
			audio
		});
		const htmlBytes = encodeUtf8(built.html).length;
		if (htmlBytes > MAX_INDEX_HTML_BYTES) {
			throw new HyperFramesExportError('too_large', `index.html would be ${htmlBytes} bytes (HyperFrames caps it at ${MAX_INDEX_HTML_BYTES})`);
		}
		const project: HyperFramesProject = new Map();
		project.set(INDEX_PATH, built.html);
		const all = new Map<string, Uint8Array>([...files, ...built.extraFiles]);
		for (const path of [...built.usedPaths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
			const bytes = all.get(path);
			if (bytes) project.set(path, bytes);
		}

		// Warnings.
		if (plan.transitionFallbacks.length > 0) {
			options.onWarning?.({
				code: 'transition_fallback',
				message: `HTML has no ${[...new Set(plan.transitionFallbacks.map((item) => item.kind))].join(' / ')} transition: drawn as a crossfade in ${plan.transitionFallbacks.map((item) => item.sceneId).join(', ')}`,
				eventIds: [],
				sceneIds: plan.transitionFallbacks.map((item) => item.sceneId)
			});
		}
		if (plan.unsupported.length > 0) {
			options.onWarning?.({
				code: 'rasterized',
				message: `drawn from rasters (not editable as HTML): ${plan.unsupported.map((node) => `${node.nodeId} (${node.reasons.join(', ')})`).join('; ')}`,
				eventIds: [],
				nodeIds: plan.unsupported.map((node) => node.nodeId)
			});
		}
		if (plan.blendIsolated.length > 0) {
			options.onWarning?.({
				code: 'blend_isolated',
				message: `HTML blends these nodes only with what is inside their group or layer (a CSS stacking context), the editor with everything behind them: ${plan.blendIsolated.map((item) => `${item.nodeId} (in ${item.isolatedBy})`).join('; ')}`,
				eventIds: [],
				nodeIds: plan.blendIsolated.map((item) => item.nodeId)
			});
		}
		const varispeed = audio.filter((spec) => spec.playbackRate !== 1).map((spec) => spec.eventId);
		if (varispeed.length > 0) {
			options.onWarning?.({
				code: 'pitch_preserved',
				message: `HyperFrames keeps the pitch of sped-up or slowed audio, while CanvasForge changes it with the speed: ${varispeed.join(', ')} will sound at the original pitch`,
				eventIds: varispeed
			});
		}
		return project;
	} catch (error) {
		if (options.signal?.aborted && !(error instanceof HyperFramesExportError && error.code !== 'aborted')) {
			throw new HyperFramesExportError('aborted', 'the HyperFrames export was aborted', { cause: options.signal.reason });
		}
		throw error;
	}
}
