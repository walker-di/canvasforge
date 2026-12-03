import type * as EditorApi from '@canvasforge/editor';
import type { AssetLoader, CFDocument, Editor, EditorOptions, EditorZoom, FontLoader } from '@canvasforge/editor';
import { createElement, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { EditorContext } from './context.js';
import { useEditorSelector } from './hooks.js';
import { formatMessage, resolveMessages, type ReactMessageOverrides } from './messages.js';

/** The editor module (`@canvasforge/editor`), as `loadEditor` resolves it. */
export type EditorModule = Pick<typeof EditorApi, 'createEditor' | 'createMemoryAssetLoader'>;

/** Further `createEditor` options (everything but the document, the mount element, assets and fonts). Read once, on mount. */
export type StageEditorOptions = Omit<EditorOptions, 'document' | 'mount' | 'assets' | 'fonts'>;

/** Props of {@link CanvasForgeStage}. */
export interface CanvasForgeStageProps {
	/**
	 * The document. Read when the editor is created. A later value that is
	 * neither a document this stage reported through `onChange` nor the
	 * editor's current document replaces the editor's document
	 * (`editor.replaceDocument`: history reset), and `onChange` reports the
	 * replaced, frozen copy (as the Svelte `<Studio>`; passing it back is no
	 * change). The editor works on a `structuredClone`, so the host's object is
	 * never frozen or changed; `onChange` reports new, deeply frozen documents
	 * that can be passed straight back. When the stage's effects run again
	 * while it stays mounted (React `<Activity>` hidden then visible, Fast
	 * Refresh), the new editor starts from the last committed document, not
	 * from this prop; history and selection start empty.
	 */
	document: CFDocument;
	/**
	 * Called with the new document once per committed change: each store
	 * transaction (commands, inserts, undo, redo, direct store edits) and each
	 * stage drag once, when it commits (the live updates during a drag are not
	 * reported).
	 */
	onChange?: (document: CFDocument) => void;
	/** Asset bytes for the renderer. Default an empty memory loader (inserted images are `data:` assets and need none). Read once, on mount. */
	assets?: AssetLoader;
	/** Font loader; default the renderer's browser loader. Read once, on mount. */
	fonts?: FontLoader;
	/** Further `createEditor` options (history, resolution, media, pdf, svgExporter, …). Read once, on mount. */
	options?: StageEditorOptions;
	/** Zoom, applied when the editor starts and whenever this prop changes. Default `'fit'`. */
	zoom?: EditorZoom;
	/** Message overrides (`en` default; `ja` and `ptBR` are exported). */
	messages?: ReactMessageOverrides;
	/** Accessible name of the stage group; default the `stage` message with the active scene's name. */
	label?: string;
	/**
	 * Keyboard shortcuts for keys pressed inside the component (default `true`):
	 * the stage interaction first (arrows, Delete, Escape, Ctrl/Cmd+A, …, from
	 * the focused stage; Ctrl/Cmd shortcuts from anywhere inside), then
	 * Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y redo, and Space on the
	 * stage to play or pause.
	 */
	keyboard?: boolean;
	/** Called once the editor runs (after it is mounted). */
	onReady?: (editor: Editor) => void;
	/** Called when the editor could not start, and with the editor's own `error` events. */
	onError?: (error: unknown) => void;
	/** Replaces `import('@canvasforge/editor')` (tests, or a host that preloads the module). */
	loadEditor?: () => Promise<EditorModule>;
	/** Class of the root element. */
	className?: string;
	/** Style of the root element (a flex column; give it a height). */
	style?: CSSProperties;
	/** Rendered above the stage, inside the editor context: toolbars that call the hooks. */
	children?: ReactNode;
}

/** At most this many reported documents are remembered while the host has not rendered them back. */
const MAX_PENDING = 64;

const STAGE_CSS = `.cf-react-stage__mount .cf-editor-overlay:focus-visible{outline:3px solid var(--cf-focus,#1a5fd1);outline-offset:3px}
.cf-react-stage__mount canvas{flex:none;margin:auto;box-shadow:0 1px 3px rgb(0 0 0 / .25),0 6px 24px rgb(0 0 0 / .12)}
.cf-react-stage__status{position:absolute;top:8px;left:50%;transform:translateX(-50%);margin:0;padding:2px 10px;border-radius:4px;background:#111318;color:#fff;font:12px/1.4 system-ui,sans-serif}`;

const defaultLoad = (): Promise<EditorModule> => import('@canvasforge/editor');

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function isTextEntry(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	if (target.isContentEditable) return true;
	if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
	return target instanceof HTMLInputElement && !['button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset', 'image'].includes(target.type);
}

/**
 * The CanvasForge stage: creates an editor on mount (the editor module is
 * imported then, so importing this package loads neither Pixi nor the editor,
 * and server rendering only emits the empty frame), shows its canvas, keeps
 * it in step with `document` / `onChange`, and destroys it on unmount. Safe
 * under `StrictMode`: an editor created for a discarded mount is destroyed as
 * soon as it resolves. Effects that run again on a mounted stage (`<Activity>`,
 * Fast Refresh) recreate the editor from the last committed document. `children` render above the stage with the editor in
 * context ({@link useEditor} and the other hooks).
 */
export function CanvasForgeStage(props: CanvasForgeStageProps): ReactElement {
	const { document, zoom = 'fit', keyboard = true, className, style, children, label } = props;
	const host = useRef<HTMLDivElement | null>(null);
	const [editor, setEditor] = useState<Editor | null>(null);
	const [failure, setFailure] = useState<unknown>(null);
	const latest = useRef(props);
	latest.current = props;
	/** The document the editor and the host last agreed on. */
	const synced = useRef<CFDocument | null>(null);
	/** Documents reported through `onChange` that the host has not rendered back yet, oldest first. */
	const pending = useRef<CFDocument[]>([]);
	/** The `document` prop value already handled (the initial one, or the last one compared or swapped in). */
	const handled = useRef<CFDocument | null>(null);
	/** The editor's last committed document, kept across effect re-runs on a mounted stage. */
	const committed = useRef<CFDocument | null>(null);
	const m = resolveMessages(props.messages);

	useEffect(() => {
		const target = host.current;
		if (!target) return;
		let disposed = false;
		let created: Editor | undefined;
		const offs: (() => void)[] = [];
		setFailure(null);
		const fail = (error: unknown): void => {
			if (disposed) return;
			setFailure(error);
			latest.current.onError?.(error);
		};
		(async () => {
			const start = latest.current;
			const module = await (start.loadEditor ?? defaultLoad)();
			if (disposed) return;
			// An effect re-run on a stage that stays mounted (Activity hidden then shown, Fast Refresh)
			// continues from the last committed document instead of the initial prop.
			const resumed = committed.current;
			const initial = resumed ?? start.document;
			const next = await module.createEditor({
				...start.options,
				document: structuredClone(initial),
				assets: start.assets ?? module.createMemoryAssetLoader({}),
				...(start.fonts ? { fonts: start.fonts } : {})
			});
			if (disposed) {
				next.destroy();
				return;
			}
			created = next;
			if (resumed === null) {
				synced.current = initial;
				handled.current = initial;
				pending.current = [];
				committed.current = initial;
			}
			const report = (doc: CFDocument): void => {
				committed.current = doc;
				synced.current = doc;
				pending.current.push(doc);
				if (pending.current.length > MAX_PENDING) pending.current.shift();
				latest.current.onChange?.(doc);
			};
			offs.push(
				next.on('change', (doc, _patches, source) => {
					// Live drag updates (and a cancelled drag's restore) are not committed changes. A
					// replacement the host asked for through `document` is reported, as in the Svelte
					// <Studio>: the frozen copy is pending, so rendering it back is no change.
					if (source === 'gesture') return;
					report(doc);
				}),
				next.on('commit', (doc) => report(doc)),
				next.on('error', (error) => latest.current.onError?.(error))
			);
			next.mount(target);
			setEditor(next);
			try {
				latest.current.onReady?.(next);
			} catch (error) {
				if (latest.current.onError) latest.current.onError(error);
				else {
					for (const off of offs.splice(0)) off();
					created = undefined;
					next.destroy();
					setEditor(null);
					setFailure(error);
				}
			}
		})().catch(fail);
		return () => {
			disposed = true;
			for (const off of offs.splice(0)) off();
			created?.destroy();
			created = undefined;
			setEditor(null);
		};
	}, []);

	useEffect(() => {
		editor?.setZoom(zoom);
	}, [editor, zoom]);

	// A new `document` from the host replaces the editor's document, unless it is one this stage reported.
	useEffect(() => {
		if (!editor) return;
		// The same prop as before (also when a re-run stage gets a new editor) is nothing new.
		if (document === handled.current) return;
		handled.current = document;
		const seen = pending.current.indexOf(document);
		if (seen >= 0) {
			// The host rendered a reported document back (possibly an older one while newer reports are on the way).
			pending.current.splice(0, seen + 1);
			return;
		}
		if (document === synced.current) return;
		synced.current = document;
		pending.current = [];
		if (document === editor.getState().document) return;
		try {
			editor.replaceDocument(structuredClone(document));
		} catch (error) {
			latest.current.onError?.(error);
		}
	}, [editor, document]);

	const sceneName = useEditorSelector((state) => {
		if (!state) return null;
		const scene = state.document.scenes[state.activeSceneIndex];
		return scene?.name || formatMessage(m.untitledScene, { number: state.activeSceneIndex + 1 });
	}, editor);
	const scrollable = useEditorSelector((state) => state !== null && state.zoom !== 'fit', editor);

	const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
		if (!keyboard || !editor) return;
		const native = event.nativeEvent;
		if (native.defaultPrevented || native.isComposing) return;
		const target = native.target;
		if (isTextEntry(target)) return;
		const mod = native.ctrlKey || native.metaKey;
		if (native.altKey && !mod) return;
		const onStage = target instanceof Node && editor.overlay !== null && editor.overlay.contains(target);
		if ((onStage || mod) && editor.handleKeydown(native)) return;
		if (native.altKey) return;
		const key = native.key.toLowerCase();
		let handled: boolean;
		if (mod && key === 'z') handled = native.shiftKey ? editor.redo() : editor.undo();
		else if (mod && key === 'y' && !native.shiftKey) handled = editor.redo();
		else if (!mod && !native.repeat && native.key === ' ' && onStage) {
			editor.togglePlay();
			handled = true;
		} else handled = false;
		if (handled) native.preventDefault();
	};

	const status = failure !== null ? formatMessage(m.loadFailed, { error: errorText(failure) }) : editor === null ? m.loading : null;

	return createElement(
		'div',
		{ className: className ? `cf-react ${className}` : 'cf-react', style: { display: 'flex', flexDirection: 'column', minHeight: 0, ...style }, onKeyDown },
		createElement('style', null, STAGE_CSS),
		createElement(EditorContext.Provider, { value: editor }, children),
		createElement(
			'div',
			{
				className: 'cf-react-stage',
				role: 'group',
				'aria-label': label ?? formatMessage(m.stage, { scene: sceneName ?? '' }),
				'aria-busy': editor === null && failure === null ? true : undefined,
				style: {
					position: 'relative',
					flex: '1 1 auto',
					minWidth: 0,
					minHeight: 0,
					backgroundColor: 'var(--cf-stage, #e9ebef)',
					backgroundImage: 'conic-gradient(var(--cf-checker, #dde0e6) 25%, transparent 0 50%, var(--cf-checker, #dde0e6) 0 75%, transparent 0)',
					backgroundSize: '24px 24px'
				}
			},
			createElement('div', {
				ref: host,
				className: 'cf-react-stage__mount',
				'data-cf-react-mount': '',
				style: { position: 'absolute', inset: 0, display: 'flex', boxSizing: 'border-box', padding: 32, overflow: scrollable ? 'auto' : 'hidden' }
			}),
			status === null ? null : createElement('p', { className: 'cf-react-stage__status', role: failure !== null ? 'alert' : 'status' }, status)
		)
	);
}

/** Props of {@link EditorProvider}. */
export interface EditorProviderProps {
	/** The editor the hooks below get (`null` while there is none). */
	editor: Editor | null;
	children?: ReactNode;
}

/** Provide an editor created elsewhere (e.g. from `onReady`) to the hooks in `children`. */
export function EditorProvider({ editor, children }: EditorProviderProps): ReactElement {
	return createElement(EditorContext.Provider, { value: editor }, children);
}
