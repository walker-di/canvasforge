import type {
	CFDocument,
	Editor,
	EditorState,
	HyperFramesExportOptions,
	PdfExportOptions,
	PdfExportOutput,
	PngExportOptions,
	SvgExportOptions,
	SvgExportOutput,
	VideoExportOptions
} from '@canvasforge/editor';
import { listCuts, type Cut } from '@canvasforge/storyboard';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useEditor } from './context.js';

const noop = (): void => undefined;
const subscribeNone = (): (() => void) => noop;

function useTarget(editor: Editor | null | undefined): Editor | null {
	const fromContext = useEditor();
	return editor === undefined ? fromContext : editor;
}

function isPlainObject(value: object): boolean {
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

/** Shallow equality of two values: same value, or arrays / plain objects whose entries are `Object.is`. */
export function shallowEqual(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
	const arrayA = Array.isArray(a);
	if (arrayA !== Array.isArray(b)) return false;
	if (!arrayA && (!isPlainObject(a) || !isPlainObject(b))) return false;
	if (arrayA && a.length !== (b as unknown[]).length) return false;
	const ka = Object.keys(a);
	const kb = Object.keys(b);
	if (ka.length !== kb.length) return false;
	return ka.every((key) => Object.hasOwn(b, key) && Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/**
 * A slice of the editor state, kept with `useSyncExternalStore` on
 * `editor.subscribe`: the component re-renders only when `isEqual` (default
 * {@link shallowEqual}) says the slice changed. `selector` gets `null` while
 * there is no editor (loading, failed, unmounted, outside a provider).
 * @param selector Picks the slice; may be an inline function.
 * @param editor The editor; default the context's ({@link useEditor}). Pass `null` for none.
 */
export function useEditorSelector<T>(selector: (state: EditorState | null) => T, editor?: Editor | null, isEqual: (a: T, b: T) => boolean = shallowEqual): T {
	const target = useTarget(editor);
	const selectorRef = useRef(selector);
	const equalRef = useRef(isEqual);
	selectorRef.current = selector;
	equalRef.current = isEqual;
	// Keyed on the selector and isEqual too: a selector that closes over props or React state (or a new
	// isEqual) is run again on the next render even when the editor state is the same object.
	const cache = useRef<{ editor: Editor | null; state: EditorState | null; selector: (state: EditorState | null) => T; isEqual: (a: T, b: T) => boolean; value: T } | null>(null);
	const subscribe = useMemo(
		() =>
			target
				? (notify: () => void) => {
						// `subscribe` calls back at once with the current state; React reads the snapshot itself.
						let first = true;
						const off = target.subscribe(() => {
							if (first) first = false;
							else notify();
						});
						return off;
					}
				: subscribeNone,
		[target]
	);
	const read = useCallback((): T => {
		let state: EditorState | null = null;
		if (target) {
			try {
				state = target.getState();
			} catch {
				// Destroyed: read as no editor.
				state = null;
			}
		}
		const last = cache.current;
		const selectNow = selectorRef.current;
		const equal = equalRef.current;
		if (last && last.editor === target && last.state === state && last.selector === selectNow && last.isEqual === equal) return last.value;
		const value = selectNow(state);
		if (last && last.editor === target && equal(last.value, value)) {
			cache.current = { editor: target, state, selector: selectNow, isEqual: equal, value: last.value };
			return last.value;
		}
		cache.current = { editor: target, state, selector: selectNow, isEqual: equal, value };
		return value;
	}, [target]);
	return useSyncExternalStore(subscribe, read, read);
}

/** The whole editor state (re-renders on every change, playhead ticks included), or `null` without an editor. */
export function useEditorState(editor?: Editor | null): EditorState | null {
	return useEditorSelector((state) => state, editor, Object.is);
}

/** What {@link useSelection} returns. */
export interface SelectionApi {
	/** Selected node ids on the stage, in selection order (empty without an editor). */
	readonly ids: readonly string[];
	/** Select these nodes (the editor's `select`); `false` when nothing changed or there is no editor. */
	readonly select: (ids: readonly string[]) => boolean;
	/** Clear the selection. */
	readonly clear: () => boolean;
}

/** The stage selection; re-renders only when the selected ids change. */
export function useSelection(editor?: Editor | null): SelectionApi {
	const target = useTarget(editor);
	const ids = useEditorSelector((state) => state?.selection ?? EMPTY, target);
	const select = useCallback((next: readonly string[]) => (target ? target.select(next) : false), [target]);
	const clear = useCallback(() => (target ? target.select([]) : false), [target]);
	return useMemo(() => ({ ids, select, clear }), [ids, select, clear]);
}

const EMPTY: readonly string[] = Object.freeze([]);

/** What {@link useTimeline} returns. */
export interface TimelineApi {
	/** Playhead, document time in ms. */
	readonly timeMs: number;
	/** Playhead inside the active scene, ms. */
	readonly sceneLocalMs: number;
	/** Whole document duration, ms. */
	readonly durationMs: number;
	/** Frames per second of the document (30 without an editor). */
	readonly fps: number;
	readonly playing: boolean;
	/** Active scene id (`null` without an editor). */
	readonly activeSceneId: string | null;
	readonly activeSceneIndex: number;
	readonly sceneCount: number;
	readonly play: () => void;
	readonly pause: () => void;
	readonly togglePlay: () => void;
	/** Move the playhead (document ms, clamped by the editor). */
	readonly seek: (ms: number) => void;
	/** Activate a scene and seek to its start. */
	readonly selectScene: (sceneId: string) => void;
	readonly nextScene: () => boolean;
	readonly previousScene: () => boolean;
}

/** The playhead and transport; re-renders on every playhead move. */
export function useTimeline(editor?: Editor | null): TimelineApi {
	const target = useTarget(editor);
	const view = useEditorSelector(
		(state) => ({
			timeMs: state?.timeMs ?? 0,
			sceneLocalMs: state?.sceneLocalMs ?? 0,
			durationMs: state?.durationMs ?? 0,
			fps: state?.document.fps ?? 30,
			playing: state?.playing ?? false,
			activeSceneId: state?.activeSceneId ?? null,
			activeSceneIndex: state?.activeSceneIndex ?? 0,
			sceneCount: state?.document.scenes.length ?? 0
		}),
		target
	);
	const actions = useMemo(
		() => ({
			play: () => target?.play(),
			pause: () => target?.pause(),
			togglePlay: () => target?.togglePlay(),
			seek: (ms: number) => target?.seek(ms),
			selectScene: (sceneId: string) => target?.selectScene(sceneId),
			nextScene: () => target?.nextScene() ?? false,
			previousScene: () => target?.previousScene() ?? false
		}),
		[target]
	);
	return useMemo(() => ({ ...view, ...actions }), [view, actions]);
}

/** The storyboard cuts of the current document (`@canvasforge/storyboard` `listCuts`), recomputed when the document changes. */
export function useCuts(editor?: Editor | null): readonly Cut[] {
	const doc = useEditorSelector<CFDocument | null>((state) => state?.document ?? null, editor, Object.is);
	return useMemo(() => (doc ? listCuts(doc) : []), [doc]);
}

/** Which export {@link useExport} is running. */
export type ExportKind = 'png' | 'svg' | 'pdf' | 'video' | 'hyperframes';

/** What {@link useExport} returns. Every export rejects with `InvalidStateError` while another one runs or without an editor. */
export interface ExportApi {
	/** `editor.export.png` → image `Blob`. */
	readonly png: (options?: PngExportOptions) => Promise<Blob>;
	/** `editor.export.svg` (needs the editor's `svgExporter`). */
	readonly svg: (options?: SvgExportOptions) => Promise<SvgExportOutput>;
	/** `editor.export.pdf` (needs the editor's `pdf` loader), with progress and abort. */
	readonly pdf: (options?: Omit<PdfExportOptions, 'signal'>) => Promise<PdfExportOutput>;
	/** `editor.export.video` (MP4 / WebM), with progress and abort. `null` when streamed into `target`. */
	readonly video: (options: Omit<VideoExportOptions, 'signal'>) => Promise<Blob | null>;
	/** `editor.export.hyperframes` (zip), with progress and abort. */
	readonly hyperframes: (options?: Omit<HyperFramesExportOptions, 'signal'>) => Promise<Blob>;
	/** The running export, or `null`. */
	readonly running: ExportKind | null;
	/** Progress of the running export, 0..1, or `null` when unknown (PNG and SVG report none). */
	readonly progress: number | null;
	/** The last export's error (an `AbortError` after {@link abort}); cleared when the next one starts. */
	readonly error: unknown;
	/** Abort the running export: PDF, video and HyperFrames stop early; PNG and SVG finish but reject with `AbortError`. */
	readonly abort: () => void;
}

function abortError(): DOMException {
	return new DOMException('The export was aborted', 'AbortError');
}

/**
 * `editor.export` with React state: one export at a time, `running`,
 * `progress` (0..1) and `error`, `abort()`; an export still running when the
 * component unmounts is aborted.
 */
export function useExport(editor?: Editor | null): ExportApi {
	const target = useTarget(editor);
	const [running, setRunning] = useState<ExportKind | null>(null);
	const [progress, setProgress] = useState<number | null>(null);
	const [error, setError] = useState<unknown>(null);
	const current = useRef<AbortController | null>(null);
	const mounted = useRef(true);

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			current.current?.abort();
			current.current = null;
		};
	}, []);

	useEffect(() => {
		return () => {
			if (!current.current) return;
			current.current.abort();
			current.current = null;
			if (mounted.current) {
				setRunning(null);
				setProgress(null);
			}
		};
	}, [target]);

	const run = useCallback(
		async <T>(kind: ExportKind, start: (editor: Editor, signal: AbortSignal, report: (fraction: number | null) => void) => Promise<T>): Promise<T> => {
			if (!target) throw new DOMException('No editor yet', 'InvalidStateError');
			if (current.current) throw new DOMException('An export is already running', 'InvalidStateError');
			const controller = new AbortController();
			current.current = controller;
			setRunning(kind);
			setProgress(kind === 'png' || kind === 'svg' ? null : 0);
			setError(null);
			const report = (fraction: number | null): void => {
				if (current.current === controller && mounted.current) setProgress(fraction === null || !Number.isFinite(fraction) ? null : Math.min(1, Math.max(0, fraction)));
			};
			try {
				const result = await start(target, controller.signal, report);
				if (controller.signal.aborted) throw abortError();
				return result;
			} catch (caught) {
				const failure = controller.signal.aborted && !(caught instanceof DOMException && caught.name === 'AbortError') ? abortError() : caught;
				if (current.current === controller && mounted.current) setError(failure);
				throw failure;
			} finally {
				if (current.current === controller) {
					current.current = null;
					if (mounted.current) {
						setRunning(null);
						setProgress(null);
					}
				}
			}
		},
		[target]
	);

	const png = useCallback((options?: PngExportOptions) => run('png', (e) => e.export.png(options)), [run]);
	const svg = useCallback((options?: SvgExportOptions) => run('svg', (e) => e.export.svg(options)), [run]);
	const pdf = useCallback(
		(options: Omit<PdfExportOptions, 'signal'> = {}) =>
			run('pdf', (e, signal, report) =>
				e.export.pdf({
					...options,
					signal,
					onProgress: (p) => {
						report(p.total > 0 ? p.done / p.total : null);
						options.onProgress?.(p);
					}
				})
			),
		[run]
	);
	const video = useCallback(
		(options: Omit<VideoExportOptions, 'signal'>) =>
			run('video', (e, signal, report) =>
				e.export.video({
					...options,
					signal,
					onProgress: (p) => {
						report(p.fraction);
						options.onProgress?.(p);
					}
				})
			),
		[run]
	);
	const hyperframes = useCallback(
		(options: Omit<HyperFramesExportOptions, 'signal'> = {}) =>
			run('hyperframes', (e, signal, report) =>
				e.export.hyperframes({
					...options,
					signal,
					onProgress: (p) => {
						report(p.phase === 'done' ? 1 : p.total > 0 ? p.loaded / p.total : null);
						options.onProgress?.(p);
					}
				})
			),
		[run]
	);
	const abort = useCallback(() => current.current?.abort(), []);

	return useMemo(() => ({ png, svg, pdf, video, hyperframes, running, progress, error, abort }), [png, svg, pdf, video, hyperframes, running, progress, error, abort]);
}

/**
 * Save a `Blob` as a file through a temporary `<a download>` (browser only).
 * The object URL is revoked on the next task.
 */
export function downloadBlob(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = filename;
	link.rel = 'noopener';
	link.style.display = 'none';
	document.body.appendChild(link);
	try {
		link.click();
	} finally {
		link.remove();
		setTimeout(() => URL.revokeObjectURL(url), 0);
	}
}
