<!--
@component
Minimal editor shell: a header bar (title, Undo, Redo, Export PNG, Export
JSON, Export SVG (only when `options.svgExporter` is set, CF-207: downloads
`<title>-scene-<n>.svg` of the active scene; the status line reports
elements drawn differently from the stage and failures), Export PDF (only
when `options.pdf` is set, CF-403: downloads `<title>.pdf`, one page per
scene, `aria-busy` while it runs; the status line shows the page being
drawn, the result and elements that look different in the PDF), Export video (CF-305:
a dialog with MP4 / WebM, progress and Cancel, downloading `<title>.mp4` or
`.webm` of the whole document; see `ExportVideo`), Export HyperFrames (CF-401,
CF-402, unless the editor's HyperFrames export is off: a dialog with the mode,
"Exact (canvas)" or "Editable (HTML + Web Animations)", listing what Editable draws as
images; see `ExportHyperframes`. It downloads `<title>.zip`, a HyperFrames
project of the whole document; the status line shows its progress and says
why it failed), then Group, Ungroup and Delete for the stage selection, a "Crop"
toggle (`aria-pressed`, crop mode for one selected image or video, CF-203)
and "Reset crop", a "Snap to
guides" toggle (`aria-pressed`, smart guides on stage drags), a "Camera
view" toggle (`aria-pressed`, CF-309: the stage previews the active scene
through its camera, view-only; playback and exports always use the camera), a text
formatting group shown while text elements are selected or one is edited
inline (CF-204: Bold, Italic, Underline, Strikethrough and Highlight
toggles with `aria-pressed`, `mixed` when only part of the text has it;
font size, text colour and highlight colour fields; while editing they
style the selected text and never end the editing session: the buttons
keep focus and the text selection in the text box, the fields keep the
session open, Alt+F10 in the text box moves into the group),
an "Import SVG" button
(CF-206: a file picker for `.svg` files; an SVG file dropped on the stage,
or SVG markup or an SVG file pasted while focus is not in a text field,
imports too: each import is sanitised, centred in the view, selected and
one undo entry, and the status line reports it or says why it failed), an
SVG colour group shown while one SVG element is selected (a colour field per
colour of the SVG, each change one undo entry per field and drag, and "Reset
colours"), and a status
line with two live regions: export and document status, and the
selection), the stage in the centre (with the
editor's selection overlay: click, Shift-click, marquee, handles), and the
timeline (CF-306, collapsible; see `Timeline`), playback bar and scene strip at the bottom. It creates the editor when it mounts and destroys it when it unmounts.
It renders no page landmarks (`header`, `main`, `footer`), so it can sit inside
a host layout; the title is a heading of level `headingLevel` (default 2).

Give it a height (it fills its parent: `height: 100%`).

Keyboard (ignored while focus is in a text field, a slider or a select):
keys go to the editor's stage interaction first (`editor.handleKeydown`:
Delete/Backspace, arrows, Ctrl/Cmd+A, +G, +Shift+G, +D, +], +[, Escape;
the unmodified ones only while focus is on the stage or the page body, so
arrows, Backspace or Escape on a header button or a scene thumbnail never
edit the stage selection), then to the Studio's own shortcuts: Space plays/pauses (except on buttons and links, which Space activates),
Ctrl/Cmd+Z undoes, Shift+Ctrl/Cmd+Z and Ctrl+Y redo, Page Up/Page Down select
the previous/next scene. Keys count when focus is inside the Studio, or when
nothing is focused (focus on the page body) and this Studio is the one the
user last clicked or focused (with `pageShortcuts`, also before any
interaction). Undo/redo shortcuts are left to the page when there is nothing
to undo/redo (always with `history: 'external'`).
-->
<script lang="ts" module>
	/** Token of the Studio that owns keys pressed while focus is on the page body (one per page). */
	let engagedStudio: object | undefined;
</script>
<script lang="ts">
	import {
		MAX_FONT_SIZE,
		MIN_FONT_SIZE,
		MIXED,
		anyColorSlotBound,
		createEditor,
		cropBlocker,
		findNode,
		maskActionState,
		placeholderVariableNames,
		templatePlaceholder,
		type AssetLoader,
		type CFDocument,
		type Editor,
		type EditorState,
		type FontLoader,
		type HyperFramesExportMode,
		type KeyCommand,
		type Node,
		type SvgNode,
		type TextStylePatch,
		type TextToggle
	} from '@canvasforge/editor';
	import { onMount, tick, untrack, type Snippet } from 'svelte';
	import EditorProvider from './EditorProvider.svelte';
	import ExportVideo from './ExportVideo.svelte';
	import ExportHyperframes from './ExportHyperframes.svelte';
	import PlaybackBar from './PlaybackBar.svelte';
	import SceneStrip from './SceneStrip.svelte';
	import Timeline from './Timeline.svelte';
	import Stage from './Stage.svelte';
	import AnimaticPlayer from './AnimaticPlayer.svelte';
	import BoardView from './BoardView.svelte';
	import EkonteView from './EkonteView.svelte';
	import type { TimingMode } from '@canvasforge/storyboard';
	import { formatMessage, resolveMessages, type MessageOverrides, type Messages } from './messages.js';
	import { errorText, svgImportErrorText } from './import-errors.js';
	import { downloadBlob } from './download.js';
	import ElementsPanel from './ElementsPanel.svelte';
	import Inspector from './Inspector.svelte';
	import SvgColors from './SvgColors.svelte';
	import LayersPanel from './LayersPanel.svelte';
	import TemplatesPanel from './TemplatesPanel.svelte';
	import { sameDocument } from './same-document.js';
	import { STUDIO_VIEWS, type StudioEditorOptions, type StudioTheme, type StudioView } from './types.js';

	interface Props {
		/**
		 * The document. Read when the editor is created; a later value that is not
		 * the document last reported by `onchange` replaces the editor's document
		 * (`replaceDocument`, history reset). The editor works on a copy
		 * (`$state.snapshot`), so a `$state` proxy is fine and the host's object
		 * is never frozen or changed; `onchange` reports new, frozen documents.
		 */
		document: CFDocument;
		/** Asset bytes for the renderer. */
		assets: AssetLoader;
		/** Font loader; default the renderer's browser loader for the document's fonts. */
		fonts?: FontLoader;
		/** Message overrides (default English). */
		messages?: MessageOverrides;
		/** `'auto'` (default) follows `prefers-color-scheme`. */
		theme?: StudioTheme;
		/**
		 * Called with the new document after every committed change (commands,
		 * undo, redo, direct store edits, and each stage drag once, when it
		 * commits; the live updates during a drag are not reported).
		 */
		onchange?: (document: CFDocument) => void;
		/** Further `createEditor` options (history, resolution, scheduler, renderer, measurer). */
		options?: StudioEditorOptions;
		/** The editor once created (`bind:editor`); `undefined` before and after. */
		editor?: Editor | undefined;
		/** Extra content at the end of the header (links, buttons). */
		actions?: Snippet;
		/** Optional extension slot rendered inside the Studio header toolbar. */
		toolbar?: Snippet;
		/** Optional extension slot rendered inside the left sidebar panel. */
		leftPanel?: Snippet;
		/** Optional extension slot rendered inside the right sidebar panel. */
		rightPanel?: Snippet;
		/** Optional extension slot rendered at the bottom of the Inspector panel. */
		inspectorExtra?: Snippet;
		/** Optional callback forwarded to LayersPanel for AI layer editing. */
		onAiEditLayer?: (layerId: string) => void;
		/** Optional callback forwarded to LayersPanel for layer decomposition. */
		onDecomposeLayer?: (layerId: string) => void;
		/** Optional callback forwarded to LayersPanel for per-layer PNG export. */
		onExportLayerPng?: (layerId: string) => void;
		/** Heading level of the title (1-6). Default 2; use 1 when the Studio is the whole page. */
		headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
		/**
		 * Let this Studio take keys pressed with nothing focused before the user
		 * has interacted with it (for a page that is only the Studio). Default
		 * `false`: such keys count only after a click or focus inside the Studio.
		 */
		pageShortcuts?: boolean;
		/**
		 * Show the Elements, Layers and Templates panels (left) and the Inspector
		 * (right) around the stage (CF-208, CF-209). Default `true`; `false` keeps the stage
		 * alone (the SVG colour group then sits in the header).
		 */
		panels?: boolean;
		/**
		 * Show the timeline (CF-306: tracks, clip windows, keyframes, easing)
		 * under the stage, above the playback bar. Default `true`.
		 */
		timeline?: boolean;
		/** Whether the timeline's tracks are open (bindable; its heading button opens and collapses them). Default `false` (collapsed, so the stage keeps its room). */
		timelineOpen?: boolean;
		/**
		 * What the Studio shows (bindable, CF-501): `design` (default: the stage, panels, timeline and
		 * scene strip), `board` (`BoardView`), `ekonte` (`EkonteView`) or `animatic` (`AnimaticPlayer`).
		 */
		view?: StudioView;
		/** Show the view switcher (a tab list in the header). Default `true`. */
		views?: boolean;
		/** Duration notation of the storyboard views (bindable). Default `seconds`. */
		timing?: TimingMode;
	}

	let {
		document: documentProp,
		assets,
		fonts,
		messages,
		theme = 'auto',
		onchange,
		options,
		editor = $bindable(),
		actions,
		toolbar,
		leftPanel,
		rightPanel,
		inspectorExtra,
		onAiEditLayer,
		onDecomposeLayer,
		onExportLayerPng,
		headingLevel = 2,
		pageShortcuts = false,
		panels = true,
		timeline = true,
		timelineOpen = $bindable(false),
		view = $bindable('design'),
		views = true,
		timing = $bindable('seconds')
	}: Props = $props();


	/** This instance's identity for {@link engagedStudio}. */
	const token = {};

	const m = $derived(resolveMessages(messages));
	const viewLabel = $derived({ design: m.viewDesign, board: m.viewBoard, ekonte: m.viewEkonte, animatic: m.viewAnimatic } as const);
	let viewTabs: HTMLDivElement | undefined = $state();

	/** The view playback last ran under; any change of `view` pauses (see the effect below). */
	let shownView: StudioView = untrack(() => view);
	// Playback stops whenever the view changes, from the tabs or from outside through `bind:view` (a host's
	// hash routing, Back/Forward), so a view never opens mid-play and no clock or music runs behind a view
	// without a transport.
	$effect.pre(() => {
		const next = view;
		if (next === shownView) return;
		shownView = next;
		untrack(() => editor?.pause());
	});

	/** Switch views from the tab list (the effect above pauses playback). */
	function chooseView(next: StudioView, focus = false): void {
		if (next !== view) {
			editor?.pause();
			view = next;
		}
		if (focus) void tick().then(() => viewTabs?.querySelector<HTMLButtonElement>(`[data-cf-view="${next}"]`)?.focus());
	}

	function onViewKeydown(event: KeyboardEvent): void {
		const index = STUDIO_VIEWS.indexOf(view);
		const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: STUDIO_VIEWS.length - 1 }[event.key];
		if (to === undefined) return;
		event.preventDefault();
		chooseView(STUDIO_VIEWS[(to + STUDIO_VIEWS.length) % STUDIO_VIEWS.length]!, true);
	}
	let snapshot: EditorState | undefined = $state.raw();
	let loadError: string | undefined = $state();
	let status = $state('');
	/** Export SVG is offered only when the host passed an exporter (the editor does not bundle one, plan section 2.1). */
	const svgExportAvailable = untrack(() => options?.svgExporter !== undefined);
	let exporting = $state(false);
	let root: HTMLDivElement | undefined = $state();
	/** Selection status line; set on each selection change after the first, so it is announced. */
	let selectionStatus = $state('');
	/** Selection the status line describes (not reactive on purpose). */
	let describedSelection: readonly string[] = [];
	/** Crop target the status line last saw (not reactive on purpose). */
	let describedCrop: string | null = null;
	/** Text node in inline editing the status line last saw (not reactive on purpose). */
	let describedText: string | null = null;
	/** The document the editor and the host last agreed on (not reactive on purpose). */
	let syncedDocument: CFDocument | undefined;
	/** Recently reported documents not yet echoed back by the host `document` prop, oldest first. */
	let pendingDocuments: CFDocument[] = [];
	const MAX_PENDING_DOCUMENTS = 64;

	const title = $derived(snapshot?.document.title || m.untitled);
	const headingTag = $derived(`h${Math.min(6, Math.max(1, Math.round(headingLevel) || 2))}`);
	/** Heading level of the panel titles: one below the Studio title. */
	const sectionLevel = $derived(Math.min(6, Math.max(1, Math.round(headingLevel) || 2) + 1) as 1 | 2 | 3 | 4 | 5 | 6);
	const selection = $derived(snapshot?.selection ?? []);
	/** The selection buttons work only with a stage interaction and while paused (playing disables it). */
	const canEditSelection = $derived(snapshot !== undefined && !snapshot.playing && editor?.interaction != null);
	const canUngroup = $derived(snapshot !== undefined && selection.some((id) => findNode(snapshot!.document, id)?.node.type === 'group'));
	/** "Use as mask" applies when the top-most selected shape or path can mask the other selected nodes (interaction `planUseAsMask`). */
	const canUseAsMask = $derived(snapshot !== undefined && maskActionState(snapshot.document, selection).canUseAsMask);
	/** "Release mask" applies when a selected node has a mask or masks other nodes (interaction `releasableMasks`). */
	const canReleaseMask = $derived(snapshot !== undefined && maskActionState(snapshot.document, selection).canReleaseMask);
	/** Snapping as the editor will start it (read once, like the other options), shown until its first state arrives. */
	const initialSnapping = untrack(() => options?.snapping ?? options?.interaction?.smartGuides ?? true);
	const snapping = $derived(snapshot?.snapping ?? initialSnapping);
	/** Whether the editor's stage interaction exists yet (it is created on the first mount). */
	const hasInteraction = $derived(snapshot !== undefined && editor?.interaction != null);
	/** Node in crop mode (CF-203), or `null`. */
	const cropTarget = $derived(snapshot?.cropTarget ?? null);
	/** The one selected node the crop buttons act on, or `undefined`. */
	const cropCandidate = $derived(cropTarget ?? (selection.length === 1 ? selection[0] : undefined));
	/** Why the candidate cannot be cropped (`null` when it can). */
	const cropReason = $derived(snapshot !== undefined && cropCandidate !== undefined ? cropBlocker(snapshot.document, cropCandidate) : 'not-found');
	const canCrop = $derived(canEditSelection && cropReason === null);
	const hasCrop = $derived.by(() => {
		if (!canCrop || snapshot === undefined || cropCandidate === undefined) return false;
		const node = findNode(snapshot.document, cropCandidate)?.node;
		return (node?.type === 'image' || node?.type === 'video') && node.crop !== undefined;
	});
	/** Effective style of the selected or edited text (CF-204), or `null` when no text is targeted. */
	const textStyle = $derived(snapshot?.textStyle ?? null);
	/** The text toolbar shows while text elements are selected (disabled when all are locked) or one is edited inline. */
	const showTextTools = $derived.by(() => {
		if (textStyle !== null || (snapshot?.textEditing ?? null) !== null) return true;
		const doc = snapshot?.document;
		return doc !== undefined && selection.length > 0 && selection.every((id) => findNode(doc, id)?.node.type === 'text');
	});
	/** Colour the Highlight toggle applies when the text has none (the last one picked). */
	let highlightColor = $state('#ffff00');
	/** `aria-pressed` of the Highlight toggle. */
	const highlightPressed = $derived(textStyle?.background === MIXED ? 'mixed' : textStyle !== null && textStyle.background !== null ? 'true' : 'false');
	const canStyleText = $derived(canEditSelection && textStyle !== null);
	/**
	 * Outside inline editing the Text colour writes `base.fill`: locked while a selected text binds it
	 * to a colour variable (CF-209), since the binding would hide the edit.
	 */
	const textFillBound = $derived.by(() => {
		const doc = snapshot?.document;
		if (doc === undefined || (snapshot?.textEditing ?? null) !== null) return false;
		return anyColorSlotBound(doc, selection.filter((id) => findNode(doc, id)?.node.type === 'text'), 'fill');
	});
	/** Placeholder names for the text toolbar's Insert placeholder (CF-209): keyboard-reachable with Alt+F10 during inline editing. */
	const placeholderNames = $derived(snapshot ? placeholderVariableNames(snapshot.document) : []);
	let placeholderChoice = $state('');
	const placeholderName = $derived(placeholderNames.includes(placeholderChoice) ? placeholderChoice : (placeholderNames[0] ?? ''));
	const canInsertPlaceholder = $derived(canEditSelection && (snapshot?.textEditing ?? null) !== null && placeholderName !== '');
	const textToggles: readonly { key: TextToggle; label: 'bold' | 'italic' | 'underline' | 'strikethrough'; shortcut?: string }[] = [
		{ key: 'bold', label: 'bold', shortcut: 'Control+B Meta+B' },
		{ key: 'italic', label: 'italic', shortcut: 'Control+I Meta+I' },
		{ key: 'underline', label: 'underline', shortcut: 'Control+U Meta+U' },
		{ key: 'strike', label: 'strikethrough' }
	];
	/** `#rrggbb` for a colour field (alpha dropped); black for a mixed or missing value. */
	function colorValue(value: string | null | undefined): string {
		return typeof value === 'string' && /^#[0-9a-f]{6}/i.test(value) ? value.slice(0, 7).toLowerCase() : '#000000';
	}
	/** The hidden file input of the Import SVG button. */
	let svgInput: HTMLInputElement | undefined = $state();
	let importing = $state(false);
	/** The one selected SVG element (the colour group's target), or `undefined`. */
	const svgTarget = $derived.by((): SvgNode | undefined => {
		if (snapshot === undefined || selection.length !== 1) return undefined;
		const node = findNode(snapshot.document, selection[0]!)?.node;
		return node?.type === 'svg' ? node : undefined;
	});
	const canRecolor = $derived(canEditSelection && svgTarget !== undefined && !svgTarget.locked);
	/** Id of the hidden description of a Crop button disabled for want of an asset size. */
	const uid = $props.id();
	const cropHintId = `${uid}-crop-hint`;

	/** What an unnamed element is called in the status line: the kind of a procedural element, else its type. */
	function typeName(node: Node): string {
		if (node.type === 'procedural') return m.proceduralPresets[node.preset] ?? m.nodeTypes.procedural;
		if (node.type === 'model3d' && node.source.kind === 'primitive') return m.elementKinds[node.source.shape];
		return m.nodeTypes[node.type];
	}

	/** The interaction's strings (overlay label, announcements, type names, new group name) from the Studio's. */
	function interactionStrings(strings: Messages) {
		return {
			viewport: strings.canvasArea,
			selectionNone: strings.selectionNone,
			selectionOne: strings.selectionOne,
			selectionMany: strings.selectionMany,
			cropStart: strings.cropStart,
			cropEnd: strings.cropEnd,
			textEditStart: strings.textEditStart,
			textEditEnd: strings.textEditEnd,
			textEditor: strings.textEditor,
			groupName: strings.groupName,
			nodeTypes: strings.nodeTypes
		};
	}

	onMount(() => {
		let disposed = false;
		let created: Editor | undefined;
		let offChange: (() => void) | undefined;
		let offCommit: (() => void) | undefined;
		const initial = untrack(() => documentProp);
		const editorOptions = untrack(() => options);
		const strings = untrack(() => m);
		if (untrack(() => pageShortcuts) && engagedStudio === undefined) engagedStudio = token;
		createEditor({
			...editorOptions,
			// The status line announces selection changes, so the overlay's own live region stays quiet.
			interaction: { announce: false, textToolbarRoot: () => root ?? null, ...editorOptions?.interaction },
			messages: interactionStrings(strings),
			document: $state.snapshot(initial) as CFDocument,
			assets: untrack(() => assets),
			fonts: untrack(() => fonts)
		}).then(
			(next) => {
				if (disposed) {
					next.destroy();
					return;
				}
				created = next;
				syncedDocument = initial;
				pendingDocuments = [];
				const reportDocument = (doc: CFDocument): void => {
					syncedDocument = doc;
					pendingDocuments.push(doc);
					if (pendingDocuments.length > MAX_PENDING_DOCUMENTS) pendingDocuments.shift();
					onchange?.(doc);
				};
				offChange = next.on('change', (doc, _patches, source) => {
					// Live drag updates (and a cancelled drag's restore) are not committed changes.
					if (source === 'gesture') return;
					reportDocument(doc);
				});
				offCommit = next.on('commit', (doc) => reportDocument(doc));
				editor = next;
			},
			(error: unknown) => {
				if (!disposed) loadError = formatMessage(m.loadFailed, { error: errorText(error) });
			}
		);
		return () => {
			disposed = true;
			if (engagedStudio === token) engagedStudio = undefined;
			offChange?.();
			offCommit?.();
			created?.destroy();
			editor = undefined;
		};
	});

	$effect(() => {
		const current = editor;
		if (!current) {
			snapshot = undefined;
			return;
		}
		return current.subscribe((next) => (snapshot = next));
	});

	// A new `document` from the host (not the one we reported) replaces the editor's
	// document. The store deep-freezes what it gets, so it gets a plain copy: freezing a
	// `$state` proxy throws, and the host's own object must stay untouched.
	$effect(() => {
		const next = documentProp;
		const current = editor;
		if (!current) return;
		const seen = pendingDocuments.findIndex((item) => sameDocument(next, item));
		if (seen >= 0) {
			pendingDocuments.splice(0, seen + 1);
			return;
		}
		if (sameDocument(next, syncedDocument)) return;
		syncedDocument = next;
		pendingDocuments = [];
		if (sameDocument(next, current.getState().document)) return;
		try {
			current.replaceDocument($state.snapshot(next) as CFDocument);
			status = '';
		} catch (error) {
			status = formatMessage(m.replaceFailed, { error: errorText(error) });
		}
	});

	// The interaction's strings follow the `messages` prop (the overlay label, type names, group name).
	$effect(() => {
		const strings = interactionStrings(m);
		if (hasInteraction) untrack(() => editor?.interaction?.setMessages(strings));
	});

	// Describe the selection, and crop mode starting and ending, in its live region whenever they change.
	$effect(() => {
		const current = snapshot;
		if (!current) return;
		const next = current.selection;
		const crop = current.cropTarget;
		const previousCrop = describedCrop;
		describedCrop = crop;
		const textId = current.textEditing;
		const previousText = describedText;
		describedText = textId;
		const name = (id: string): string => {
			const node = findNode(current.document, id)?.node;
			return node?.name || (node ? typeName(node) : id);
		};
		const selectionChanged = !(next === describedSelection || (next.length === 0 && describedSelection.length === 0));
		describedSelection = next;
		const endedCrop = crop === null && previousCrop !== null ? formatMessage(m.cropEnd, { name: name(previousCrop) }) : null;
		const endedText = previousText !== null && textId !== previousText ? formatMessage(m.textEditEnd, { name: name(previousText) }) : null;
		const ended = endedCrop ?? endedText;
		if (textId !== null && textId !== previousText) selectionStatus = endedText === null ? formatMessage(m.textEditStart, { name: name(textId) }) : `${endedText} ${formatMessage(m.textEditStart, { name: name(textId) })}`;
		else if (crop !== null && crop !== previousCrop) selectionStatus = formatMessage(m.cropStart, { name: name(crop) });
		else if (selectionChanged) {
			let text: string;
			if (next.length === 0) text = m.selectionNone;
			else if (next.length === 1) {
				text = formatMessage(m.selectionOne, { name: name(next[0]!) });
				// An image or video whose asset has no pixel size cannot be cropped: say why next to it.
				if (cropBlocker(current.document, next[0]!) === 'no-source-size') text += ` ${m.cropNeedsSize}`;
			} else text = formatMessage(m.selectionMany, { count: next.length });
			// Crop mode ended with this selection change (a press outside, another node, a scene change): say both.
			selectionStatus = ended === null ? text : `${ended} ${text}`;
		} else if (ended !== null) selectionStatus = ended;
	});

	/**
	 * Toggle crop mode from the header button. Entering moves focus to the
	 * stage, so the keys the status line names (arrows, Enter, Escape) work
	 * straight away.
	 */
	function toggleCrop(): void {
		const current = editor;
		if (!current) return;
		if (cropTarget !== null) current.endCrop();
		else if (current.beginCrop(cropCandidate) && current.overlay?.isConnected) current.overlay.focus({ preventScroll: true });
	}

	/**
	 * Keep the inline text box's focus and selection when a text toolbar
	 * button is pressed with the pointer (the click still runs the command).
	 */
	function keepTextFocus(event: MouseEvent): void {
		if (snapshot?.textEditing) event.preventDefault();
	}

	function toggleText(key: TextToggle): void {
		editor?.toggleTextStyle(key);
	}

	function styleText(patch: TextStylePatch): void {
		editor?.setTextStyle(patch);
	}

	/** Insert the chosen `{{name}}` at the caret of the inline text session (focus returns to the text box). */
	function insertPlaceholderAtCaret(): void {
		if (placeholderName !== '') editor?.insertTemplatePlaceholder(placeholderName);
	}

	/** The size field's text for the current state (empty when mixed or nothing is targeted). */
	function shownFontSize(): string {
		return textStyle && textStyle.fontSize !== MIXED ? String(textStyle.fontSize) : '';
	}

	/**
	 * Apply the size field. A size outside [1, 2000] px is clamped (as the
	 * editor would); an empty or invalid entry is not applied. Either way the
	 * field then shows the size actually in effect, never a value that was
	 * not applied.
	 */
	function setFontSize(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		const size = Number(input.value);
		if (input.value.trim() !== '' && Number.isFinite(size)) {
			styleText({ fontSize: Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(size * 100) / 100)) });
		}
		// The state is published synchronously: show what is in effect now.
		input.value = shownFontSize();
	}

	function setHighlight(event: Event): void {
		highlightColor = (event.currentTarget as HTMLInputElement).value;
		styleText({ background: highlightColor });
	}

	/** The Highlight toggle: remove the highlight when the whole text has one, otherwise apply the highlight colour. */
	function toggleHighlight(): void {
		styleText({ background: highlightPressed === 'true' ? null : highlightColor });
	}

	/** `aria-pressed` of a text toggle: `mixed` when only part of the text has it. */
	function pressed(key: TextToggle): 'true' | 'false' | 'mixed' {
		const value = textStyle?.[key];
		return value === MIXED ? 'mixed' : value === true ? 'true' : 'false';
	}

	/** Remove the crop from the header button; it then disables itself, so focus moves to the stage (as in {@link runSelection}). */
	async function resetCropFrom(event: MouseEvent): Promise<void> {
		const current = editor;
		current?.resetCrop(cropCandidate);
		await keepFocusNear(event.currentTarget, current);
	}

	/**
	 * Run a selection command from a header button (same rules as its
	 * shortcut). When the command disables the button that ran it (Delete
	 * empties the selection, Ungroup may leave no group), focus moves to the
	 * stage instead of falling back to the page body.
	 */
	async function runSelection(command: KeyCommand, event: MouseEvent): Promise<void> {
		const button = event.currentTarget;
		const current = editor;
		current?.interaction?.execute(command);
		await keepFocusNear(button, current);
	}

	/** After a header command: when it disabled `button` (which had focus), focus the stage instead of the page body. */
	async function keepFocusNear(button: EventTarget | null, current: Editor | undefined): Promise<void> {
		await tick();
		if (!(button instanceof HTMLButtonElement) || !button.disabled || !current?.overlay?.isConnected) return;
		const active = window.document.activeElement;
		if (active === button || active === null || active === window.document.body) current.overlay.focus({ preventScroll: true });
	}

	/** Whether a file is an SVG by its type or name. */
	function isSvgFile(file: File): boolean {
		return file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
	}

	/** Whether pasted or dropped text is SVG markup (an `<svg>` root, after an optional XML declaration, comments or a doctype). */
	function isSvgMarkup(text: string): boolean {
		return /^\s*(?:<\?xml[\s\S]*?\?>\s*)?(?:(?:<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)\s*)*<svg[\s>/]/i.test(text);
	}

	/** The status line for a failed import. */
	function importErrorText(error: unknown): string {
		return svgImportErrorText(error, m);
	}

	/** Import an SVG (markup or a file) into the active scene: centred in the view, selected, one undo entry. */
	async function importSvgFrom(source: string | Blob): Promise<void> {
		const current = editor;
		if (!current) return;
		if (importing) {
			// A drop or paste while a file is still being read: say so rather than drop it silently.
			status = m.svgImportBusy;
			return;
		}
		importing = true;
		try {
			const result = await current.importSvg(source);
			const node = findNode(current.getState().document, result.nodeId)?.node;
			const cleaned = result.warnings.some((warning) => warning.code === 'sanitized');
			status = formatMessage(cleaned ? m.importedSvgCleaned : m.importedSvg, { name: node?.name || m.nodeTypes.svg });
		} catch (error) {
			status = importErrorText(error);
		} finally {
			importing = false;
		}
	}

	async function onSvgFile(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		// Picking the same file again must fire `change` again.
		input.value = '';
		if (file) await importSvgFrom(file);
	}

	/** SVG content of a drop or paste: the first SVG file, else SVG markup as text; `null` for none, `undefined` for files that are not SVG. */
	function svgFromTransfer(data: DataTransfer | null): string | File | null | undefined {
		if (!data) return null;
		const files = [...data.files];
		const file = files.find(isSvgFile);
		if (file) return file;
		const text = data.getData('text/plain');
		if (isSvgMarkup(text)) return text;
		return files.length > 0 ? undefined : null;
	}

	function onStageDragOver(event: DragEvent): void {
		const types = event.dataTransfer?.types ?? [];
		if (!editor || !(types.includes('Files') || types.includes('text/plain'))) return;
		event.preventDefault();
		event.dataTransfer!.dropEffect = 'copy';
	}

	async function onStageDrop(event: DragEvent): Promise<void> {
		// A drop the inline text editor (or another text field) took is text input, not an import.
		if (!editor || event.defaultPrevented || isTextEntry(event.target)) return;
		const source = svgFromTransfer(event.dataTransfer);
		if (source === null) return;
		event.preventDefault();
		if (source === undefined) status = m.svgErrorNotSvg;
		else await importSvgFrom(source);
	}

	/** Paste of an SVG file or SVG markup while focus is in this Studio (not in a text field), or on the page body once it is engaged. */
	async function onPaste(event: ClipboardEvent): Promise<void> {
		if (!editor || event.defaultPrevented) return;
		const target = event.target;
		const onPage = target === window.document.body || target === window.document.documentElement;
		const inside = target instanceof Node && (root?.contains(target) || (onPage && engagedStudio === token));
		if (!inside || isTextEntry(target)) return;
		const source = svgFromTransfer(event.clipboardData);
		if (source === null) return;
		event.preventDefault();
		// Pasted files that are not SVG: say so, as a drop does.
		if (source === undefined) status = m.svgErrorNotSvg;
		else await importSvgFrom(source);
	}


	function fileStem(): string {
		const stem = title
			.normalize('NFKD')
			.replace(/[^\w-]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.toLowerCase();
		return stem || 'canvasforge';
	}

	async function exportPng(): Promise<void> {
		const current = editor;
		if (!current || exporting) return;
		exporting = true;
		status = m.exporting;
		try {
			const before = current.getState();
			const sceneId = before.document.scenes[before.activeSceneIndex]?.id;
			const name = `${fileStem()}-scene-${before.activeSceneIndex + 1}.png`;
			const blob = await current.export.png(sceneId === undefined ? {} : { sceneId });
			downloadBlob(blob, name);
			status = '';
		} catch (error) {
			status = formatMessage(m.exportFailed, { error: errorText(error) });
		} finally {
			exporting = false;
		}
	}

	async function exportSvg(): Promise<void> {
		const current = editor;
		if (!current || exporting) return;
		exporting = true;
		status = m.exporting;
		try {
			// The export draws the scene and document of this moment: name the file and the warned
			// elements from them, not from what the user selects or edits while it runs.
			const before = current.getState();
			const exported = before.document;
			const sceneId = exported.scenes[before.activeSceneIndex]?.id;
			const name = `${fileStem()}-scene-${before.activeSceneIndex + 1}.svg`;
			const { svg, warnings } = await current.export.svg(sceneId === undefined ? {} : { sceneId });
			downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), name);
			// A malformed path draws nothing in the editor either: not a difference to report.
			const differing = [...new Set(warnings.filter((warning) => warning.reason !== 'path_invalid').map(({ nodeId }) => nodeId))];
			const names = differing.map((nodeId) => {
				const node = findNode(exported, nodeId)?.node;
				return node?.name || (node ? typeName(node) : nodeId);
			});
			status = differing.length === 0 ? '' : formatMessage(m.exportSvgWarnings, { count: differing.length, names: names.join(', ') });
		} catch (error) {
			status = formatMessage(m.exportFailed, { error: errorText(error) });
		} finally {
			exporting = false;
		}
	}

	let exportingPdf = $state(false);
	const pdfAvailable = $derived(editor?.export.pdfAvailable ?? false);

	/** Warning reasons where the PDF looks like the stage (a raster of the node; a malformed path draws nothing on the stage either). */
	const PDF_SAME_LOOK = new Set(['rasterized', 'path_invalid']);

	async function exportPdf(): Promise<void> {
		const current = editor;
		if (!current || exporting) return;
		exporting = true;
		exportingPdf = true;
		status = m.exporting;
		// Named and reported from the document of this moment, like the other exports.
		const exported = current.getState().document;
		const name = `${fileStem()}.pdf`;
		try {
			const { blob, pages, warnings } = await current.export.pdf({
				onProgress: ({ done, total }) => {
					if (done < total) status = formatMessage(m.exportPdfProgress, { page: done + 1, total });
				}
			});
			downloadBlob(blob, name);
			const differing = [...new Set(warnings.filter((warning) => !PDF_SAME_LOOK.has(warning.reason)).map(({ nodeId }) => nodeId))];
			const names = differing.map((nodeId) => {
				const node = findNode(exported, nodeId)?.node;
				return node?.name || (node ? typeName(node) : nodeId);
			});
			status =
				differing.length === 0
					? formatMessage(m.exportPdfDone, { name, pages: pages.length })
					: formatMessage(m.exportPdfWarnings, { name, count: differing.length, names: names.join(', ') });
		} catch (error) {
			status = formatMessage(m.exportFailed, { error: errorText(error) });
		} finally {
			exporting = false;
			exportingPdf = false;
		}
	}

	let exportingHyperframes = $state(false);
	/** Aborts the running HyperFrames export (its Cancel button; the editable mode's raster phase can take minutes). */
	let hyperframesAbort: AbortController | undefined;
	const hyperframesAvailable = $derived(editor?.export.hyperframesAvailable ?? false);

	/** Status line text for a failed HyperFrames export (`HyperFramesExportError` codes get their own messages). */
	function hyperframesErrorText(error: unknown): string {
		const details = (error ?? {}) as { code?: unknown; families?: unknown; assetIds?: unknown };
		if (details.code === 'missing_fonts' && Array.isArray(details.families) && details.families.length > 0) return formatMessage(m.exportHyperframesMissingFonts, { families: details.families.join(', ') });
		if (details.code === 'missing_asset' && Array.isArray(details.assetIds)) return formatMessage(m.exportHyperframesMissingAssets, { count: details.assetIds.length });
		return formatMessage(m.exportFailed, { error: errorText(error) });
	}

	/** A display name of a node of the current document (the HyperFrames dialog's list of rasterized elements). */
	function nodeLabel(nodeId: string): string {
		const node = editor ? findNode(editor.getState().document, nodeId)?.node : undefined;
		return node?.name || (node ? typeName(node) : nodeId);
	}

	async function exportHyperframes(mode: HyperFramesExportMode = 'frame-source'): Promise<void> {
		const current = editor;
		if (!current || exporting) return;
		exporting = true;
		exportingHyperframes = true;
		status = m.exporting;
		// Named from the title of this moment, like the other exports.
		const name = `${fileStem()}.zip`;
		const controller = new AbortController();
		hyperframesAbort = controller;
		try {
			const blob = await current.export.hyperframes({
				mode,
				signal: controller.signal,
				onProgress: ({ phase, loaded, total }) => {
					if (phase === 'assets') status = formatMessage(m.exportHyperframesProgress, { loaded, total });
					else if (phase === 'rasters') status = formatMessage(m.exportHyperframesRasterProgress, { loaded, total });
					else if (phase === 'zip') status = m.exportHyperframesZipping;
				}
			});
			downloadBlob(blob, name);
			status = formatMessage(m.exportHyperframesDone, { name });
		} catch (error) {
			status = controller.signal.aborted ? m.exportHyperframesCancelled : hyperframesErrorText(error);
		} finally {
			if (hyperframesAbort === controller) hyperframesAbort = undefined;
			exporting = false;
			exportingHyperframes = false;
		}
	}

	function cancelHyperframes(): void {
		hyperframesAbort?.abort();
	}

	function exportJson(): void {
		if (!editor) return;
		downloadBlob(new Blob([editor.export.json()], { type: 'application/json' }), `${fileStem()}.json`);
	}

	/** Whether keyboard shortcuts must leave this event to the focused control. */
	function isTextEntry(target: EventTarget | null): boolean {
		if (!(target instanceof HTMLElement)) return false;
		if (target.isContentEditable) return true;
		if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
		return target instanceof HTMLInputElement;
	}

	function activatesOnSpace(target: EventTarget | null): boolean {
		return target instanceof HTMLElement && target.closest('button, a[href], summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"]') !== null;
	}

	/** Track which Studio the user last interacted with (pointer or focus, anywhere on the page). */
	function onEngage(event: Event): void {
		const target = event.target;
		if (target instanceof Node && root?.contains(target)) engagedStudio = token;
		else if (engagedStudio === token && target !== window.document.body && target !== window.document.documentElement && target !== window.document) engagedStudio = undefined;
	}

	function onKeydown(event: KeyboardEvent): void {
		const current = editor;
		if (!current || event.defaultPrevented || event.isComposing) return;
		const target = event.target;
		const onPage = target === window.document.body || target === window.document.documentElement;
		const inside = target instanceof Node && (root?.contains(target) || (onPage && engagedStudio === token));
		if (!inside || isTextEntry(target)) return;
		// Alt is never a Studio shortcut; with Ctrl/Cmd it may be a stage one (Ctrl/Cmd+Alt+M toggles a mask).
		if (event.altKey) {
			if (view === 'design' && (event.ctrlKey || event.metaKey)) current.handleKeydown(event);
			return;
		}
		// The stage interaction first (selection shortcuts); it calls preventDefault when it handles a key.
		// Unmodified keys (arrows, Delete/Backspace, Escape) reach it only from the stage or the page
		// body: on another Studio control they belong to that control.
		const onStage = target instanceof Node && current.overlay !== null && current.overlay.contains(target);
		// Only the Design view shows the stage selection; the other views never edit it from the keyboard.
		if (view === 'design' && (onStage || onPage || event.ctrlKey || event.metaKey) && current.handleKeydown(event)) return;
		const mod = event.ctrlKey || event.metaKey;
		const key = event.key.toLowerCase();
		let handled = true;
		if (mod && key === 'z') {
			// Nothing to undo (or external history): leave the shortcut to the page.
			handled = event.shiftKey ? current.redo() : current.undo();
		} else if (mod && key === 'y' && !event.shiftKey) {
			handled = current.redo();
		} else if (!mod && !event.repeat && event.key === ' ' && !activatesOnSpace(target)) {
			// Only views that show the picture and a transport play: Board and Ekonte have neither.
			if (view === 'design' || view === 'animatic') current.togglePlay();
			else handled = false;
		} else if (!mod && event.key === 'PageUp') {
			current.previousScene();
		} else if (!mod && event.key === 'PageDown') {
			current.nextScene();
		} else {
			handled = false;
		}
		if (handled) event.preventDefault();
	}
</script>

<svelte:window onkeydown={onKeydown} onpaste={onPaste} onpointerdowncapture={onEngage} onfocusincapture={onEngage} />

<div class="cf-studio" data-cf-theme={theme} bind:this={root}>
	<div class="cf-studio__header">
		<svelte:element this={headingTag} class="cf-studio__title">{title}</svelte:element>
		{#if views}
			<div class="cf-studio__views" role="tablist" aria-label={m.views} bind:this={viewTabs}>
				{#each STUDIO_VIEWS as item (item)}
					<button
						type="button"
						role="tab"
						id="{uid}-tab-{item}"
						class="cf-studio__view-tab"
						aria-selected={view === item}
						aria-controls="{uid}-view"
						tabindex={view === item ? 0 : -1}
						data-cf-view={item}
						onclick={() => chooseView(item)}
						onkeydown={onViewKeydown}>{viewLabel[item]}</button
					>
				{/each}
			</div>
		{/if}
		<div class="cf-studio__tools" role="group" aria-label={m.toolbar}>
			<!-- While text is edited inline, Undo and Redo first end the session (committing it). -->
			<button type="button" class="cf-studio__button" disabled={!snapshot?.canUndo && !snapshot?.textEditing} onclick={() => editor?.undo()}>{m.undo}</button>
			<button type="button" class="cf-studio__button" disabled={!snapshot?.canRedo && !snapshot?.textEditing} onclick={() => editor?.redo()}>{m.redo}</button>
			<button type="button" class="cf-studio__button" disabled={!editor || exporting} onclick={exportPng}>{m.exportPng}</button>
			<button type="button" class="cf-studio__button" disabled={!editor} onclick={exportJson}>{m.exportJson}</button>
			{#if svgExportAvailable}
				<button type="button" class="cf-studio__button" disabled={!editor || exporting} onclick={exportSvg}>{m.exportSvg}</button>
			{/if}
			{#if pdfAvailable}
				<button type="button" class="cf-studio__button" data-cf-export-pdf="" disabled={!editor || exporting} aria-busy={exportingPdf} onclick={exportPdf}>{m.exportPdf}</button>
			{/if}
			{#if editor}
				<ExportVideo {editor} {m} fileStem={fileStem()} buttonClass="cf-studio__export-video" disabled={exporting} />
			{/if}
			{#if hyperframesAvailable && editor}
				<ExportHyperframes {editor} {m} buttonClass="cf-studio__export-video" disabled={exporting} busy={exportingHyperframes} {nodeLabel} onexport={(mode) => void exportHyperframes(mode)} />
				{#if exportingHyperframes}
					<button type="button" class="cf-studio__button" data-cf-hf-cancel="" onclick={cancelHyperframes}>{m.exportHyperframesStop}</button>
				{/if}
			{/if}
			<button type="button" class="cf-studio__button" disabled={!editor || importing} onclick={() => svgInput?.click()}>{m.importSvg}</button>
			<input
				bind:this={svgInput}
				type="file"
				accept=".svg,image/svg+xml"
				class="cf-studio__visually-hidden"
				tabindex="-1"
				aria-hidden="true"
				data-cf-svg-input=""
				onchange={onSvgFile}
			/>
		</div>
		{#if view === 'design'}
		<div class="cf-studio__tools" role="group" aria-label={m.selectionActions}>
			<button type="button" class="cf-studio__button" disabled={!canEditSelection || selection.length === 0} aria-keyshortcuts="Control+G Meta+G" onclick={(event) => runSelection({ type: 'group' }, event)}>{m.group}</button>
			<button type="button" class="cf-studio__button" disabled={!canEditSelection || !canUngroup} aria-keyshortcuts="Control+Shift+G Meta+Shift+G" onclick={(event) => runSelection({ type: 'ungroup' }, event)}>{m.ungroup}</button>
			<button type="button" class="cf-studio__button" disabled={!canEditSelection || !canUseAsMask} aria-keyshortcuts="Control+Alt+M Meta+Alt+M" onclick={(event) => runSelection({ type: 'use-as-mask' }, event)}>{m.useAsMask}</button>
			<button type="button" class="cf-studio__button" disabled={!canEditSelection || !canReleaseMask} aria-keyshortcuts="Control+Alt+M Meta+Alt+M" onclick={(event) => runSelection({ type: 'release-mask' }, event)}>{m.releaseMask}</button>
			<button type="button" class="cf-studio__button" disabled={!canEditSelection || selection.length === 0} aria-keyshortcuts="Delete Backspace" onclick={(event) => runSelection({ type: 'delete' }, event)}>{m.deleteSelection}</button>
			<button
				type="button"
				class="cf-studio__button cf-studio__toggle"
				aria-pressed={cropTarget !== null}
				disabled={!canCrop}
				aria-keyshortcuts="Enter"
				aria-describedby={cropReason === 'no-source-size' ? cropHintId : undefined}
				title={cropReason === 'no-source-size' ? m.cropNeedsSize : undefined}
				onclick={toggleCrop}>{m.crop}</button
			>
			<button type="button" class="cf-studio__button" disabled={!hasCrop} onclick={resetCropFrom}>{m.resetCrop}</button>
			<span id={cropHintId} class="cf-studio__visually-hidden">{cropReason === 'no-source-size' ? m.cropNeedsSize : ''}</span>
		</div>
		<!-- The context row is always there, so selecting text (which shows its toolbar) does not move the stage. -->
		<div class="cf-studio__context">
		{#if showTextTools}
			<div class="cf-studio__tools cf-studio__text-tools" role="group" aria-label={m.textToolbar} data-cf-text-toolbar="">
				{#each textToggles as toggle (toggle.key)}
					<button
						type="button"
						class="cf-studio__button cf-studio__toggle cf-studio__text-{toggle.key}"
						aria-pressed={pressed(toggle.key)}
						aria-keyshortcuts={toggle.shortcut}
						disabled={!canStyleText}
						onmousedown={keepTextFocus}
						onclick={() => toggleText(toggle.key)}>{m[toggle.label]}</button
					>
				{/each}
				<label class="cf-studio__field"
					><span>{m.fontSize}</span><input
						type="number"
						class="cf-studio__number"
						min={MIN_FONT_SIZE}
						max={MAX_FONT_SIZE}
						step="1"
						disabled={!canStyleText}
						value={shownFontSize()}
						placeholder={textStyle?.fontSize === MIXED ? m.mixed : ''}
						onchange={setFontSize}
					/></label
				>
				<label class="cf-studio__field"
					><span>{m.textColor}</span><input
						type="color"
						class="cf-studio__color"
						disabled={!canStyleText || textFillBound}
						title={textFillBound ? m.boundInSelection : undefined}
						aria-label={textStyle?.fill === MIXED ? formatMessage(m.mixedField, { label: m.textColor }) : undefined}
						value={colorValue(textStyle?.fill)}
						onchange={(event) => styleText({ fill: (event.currentTarget as HTMLInputElement).value })}
					/></label
				>
				<label class="cf-studio__field"
					><span>{m.backgroundColor}</span><input
						type="color"
						class="cf-studio__color"
						disabled={!canStyleText}
						aria-label={highlightPressed === 'true' ? undefined : formatMessage(highlightPressed === 'mixed' ? m.mixedField : m.noneField, { label: m.backgroundColor })}
						value={highlightPressed === 'true' ? colorValue(textStyle?.background as string) : highlightColor}
						onchange={setHighlight}
					/></label
				>
				<button
					type="button"
					class="cf-studio__button cf-studio__toggle cf-studio__text-highlight"
					aria-pressed={highlightPressed}
					disabled={!canStyleText}
					onmousedown={keepTextFocus}
					onclick={toggleHighlight}>{m.highlight}</button
				>
				{#if placeholderNames.length > 0}
					<label class="cf-studio__field"
						><span>{m.placeholderField}</span><select
							class="cf-studio__number cf-studio__placeholder"
							disabled={!canInsertPlaceholder}
							value={placeholderName}
							data-cf-placeholder-choice=""
							onchange={(event) => (placeholderChoice = (event.currentTarget as HTMLSelectElement).value)}
						>
							{#each placeholderNames as name (name)}<option value={name}>{templatePlaceholder(name)}</option>{/each}
						</select></label
					>
					<button
						type="button"
						class="cf-studio__button"
						disabled={!canInsertPlaceholder}
						data-cf-toolbar-insert-placeholder=""
						onmousedown={keepTextFocus}
						onclick={insertPlaceholderAtCaret}>{m.insertPlaceholderGroup}</button
					>
				{/if}
			</div>
		{/if}
		{#if svgTarget && !panels && editor}
			<!-- The CF-206 recolour group (the same component as the Inspector's). -->
			<SvgColors
				{editor}
				node={svgTarget}
				{m}
				disabled={!canRecolor}
				onerror={(message) => (status = message)}
				class="cf-studio__tools cf-studio__svg-tools"
				fieldClass="cf-studio__svg-color"
				buttonClass="cf-studio__svg-button"
			/>
		{/if}
		</div>
		<div class="cf-studio__tools">
			<button
				type="button"
				class="cf-studio__button cf-studio__toggle"
				aria-pressed={snapping}
				disabled={!canEditSelection}
				onclick={() => editor?.setSnapping(!snapping)}>{m.snapToGuides}</button
			>
			<button
				type="button"
				class="cf-studio__button cf-studio__toggle"
				aria-pressed={snapshot?.stageView === 'camera'}
				disabled={!editor || (snapshot?.playing ?? false)}
				data-cf-camera-view=""
				onclick={() => editor?.camera.setView(snapshot?.stageView === 'camera' ? 'canvas' : 'camera')}>{m.cameraView}</button
			>
		</div>
		{/if}
		<!-- Two live regions: an export error never hides selection changes, and the end of an export
		     does not re-announce an unchanged selection. -->
		<div class="cf-studio__status"><span class="cf-studio__status-text" role="status" data-cf-status="document">{status}</span><span
				class="cf-studio__status-text"
				role="status"
				data-cf-status="selection">{selectionStatus}</span
			></div>
		{#if toolbar}
			<div class="cf-studio__toolbar-extra" data-cf-slot="toolbar">{@render toolbar()}</div>
		{/if}
		{#if actions}
			<div class="cf-studio__actions">{@render actions()}</div>
		{/if}
	</div>
	{#if editor}
		<EditorProvider {editor}>
			<div class="cf-studio__view" id="{uid}-view" role={views ? 'tabpanel' : undefined} aria-labelledby={views ? `${uid}-tab-${view}` : undefined} data-cf-current-view={view}>
			{#if view === 'board'}
				<BoardView {editor} {messages} headingLevel={sectionLevel} bind:timing onopen={() => chooseView('design')} />
			{:else if view === 'ekonte'}
				<EkonteView {editor} {messages} headingLevel={sectionLevel} bind:timing />
			{:else if view === 'animatic'}
				<AnimaticPlayer {editor} {messages} headingLevel={sectionLevel} bind:timing />
			{:else}
			<div class="cf-studio__body" class:cf-studio__body--panels={panels || Boolean(leftPanel) || Boolean(rightPanel)}>
				{#if panels || leftPanel}
					<div class="cf-studio__panel cf-studio__panel--left" data-cf-panel="left">
						{#if panels}
							<ElementsPanel {editor} {messages} headingLevel={sectionLevel} />
							<LayersPanel
								{editor}
								{messages}
								headingLevel={sectionLevel}
								{onAiEditLayer}
								{onDecomposeLayer}
								{onExportLayerPng}
							/>
							<TemplatesPanel {editor} {messages} headingLevel={sectionLevel} />
						{/if}
						{#if leftPanel}
							<div class="cf-studio__slot" data-cf-slot="leftPanel">{@render leftPanel()}</div>
						{/if}
					</div>
				{/if}
				<!-- An SVG file (or SVG text) dropped on the stage imports it (CF-206). -->
				<div class="cf-studio__main" role="presentation" ondragover={onStageDragOver} ondrop={onStageDrop}>
					<Stage {editor} {messages} />
				</div>
				{#if panels || rightPanel}
					<div class="cf-studio__panel cf-studio__panel--right" data-cf-panel="right">
						{#if panels}
							<Inspector {editor} {messages} headingLevel={sectionLevel} extra={inspectorExtra} />
						{/if}
						{#if rightPanel}
							<div class="cf-studio__slot" data-cf-slot="rightPanel">{@render rightPanel()}</div>
						{/if}
					</div>
				{/if}
			</div>
			<div class="cf-studio__footer">
				{#if timeline}
					<Timeline {editor} {messages} headingLevel={sectionLevel} height={168} bind:open={timelineOpen} />
				{/if}
				<PlaybackBar {editor} {messages} />
				<SceneStrip {editor} {messages} />
			</div>
			{/if}
			</div>
		</EditorProvider>
	{:else if loadError}
		<p class="cf-studio__message" role="alert">{loadError}</p>
	{:else}
		<p class="cf-studio__message" role="status">{m.loading}</p>
	{/if}
</div>

<style>
	/* Defaults live in :where() (zero specificity), so a host rule such as
	   `.cf-studio { --cf-accent: … }` overrides them. */
	:where(.cf-studio) {
		--cf-bg: #f4f5f7;
		--cf-panel: #ffffff;
		--cf-ink: #1b1d22;
		--cf-muted: #575d6b;
		--cf-accent: #3446c7;
		--cf-on-accent: #ffffff;
		--cf-border: #c9cdd6;
		--cf-focus: #1a5fd1;
		--cf-stage: #e9ebef;
		--cf-checker: #dde0e6;
		--cf-danger: #b3261e;
		color-scheme: light;
	}

	:where(.cf-studio[data-cf-theme='dark']) {
		--cf-bg: #14161b;
		--cf-panel: #1e2128;
		--cf-ink: #eceef3;
		--cf-muted: #a6acba;
		--cf-accent: #9aa6ff;
		--cf-on-accent: #10121a;
		--cf-border: #3a3f4b;
		--cf-focus: #8cc0ff;
		--cf-stage: #0d0f13;
		--cf-checker: #171a20;
		--cf-danger: #ff8a80;
		color-scheme: dark;
	}

	@media (prefers-color-scheme: dark) {
		:where(.cf-studio[data-cf-theme='auto']) {
			--cf-bg: #14161b;
			--cf-panel: #1e2128;
			--cf-ink: #eceef3;
			--cf-muted: #a6acba;
			--cf-accent: #9aa6ff;
			--cf-on-accent: #10121a;
			--cf-border: #3a3f4b;
			--cf-focus: #8cc0ff;
			--cf-stage: #0d0f13;
			--cf-checker: #171a20;
			--cf-danger: #ff8a80;
			color-scheme: dark;
		}
	}

	.cf-studio {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		background: var(--cf-bg);
		color: var(--cf-ink);
		font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
		font-size: 14px;
		line-height: 1.4;
	}

	.cf-studio__header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
		padding: 10px 16px;
		border-bottom: 1px solid var(--cf-border);
		background: var(--cf-panel);
	}

	.cf-studio__title {
		flex: 1 1 12em;
		min-width: 0;
		margin: 0;
		overflow: hidden;
		font-size: 1rem;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cf-studio__tools,
	.cf-studio__actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	.cf-studio__button {
		min-height: 32px;
		padding: 4px 12px;
		border: 1px solid var(--cf-border);
		border-radius: 6px;
		background: var(--cf-panel);
		color: var(--cf-ink);
		font: inherit;
		cursor: pointer;
	}

	.cf-studio__button:hover:not(:disabled) {
		border-color: var(--cf-accent);
	}

	.cf-studio__toggle[aria-pressed='true'] {
		border-color: var(--cf-accent);
		box-shadow: inset 0 0 0 1px var(--cf-accent);
	}

	.cf-studio__toggle[aria-pressed='mixed'] {
		border-color: var(--cf-accent);
		border-style: dashed;
	}

	.cf-studio__text-bold {
		font-weight: 700;
	}

	.cf-studio__text-italic {
		font-style: italic;
	}

	.cf-studio__text-underline {
		text-decoration: underline;
	}

	.cf-studio__text-strike {
		text-decoration: line-through;
	}

	.cf-studio__field {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--cf-muted);
		font-size: 0.8125rem;
	}

	.cf-studio__number,
	.cf-studio__color {
		min-height: 32px;
		border: 1px solid var(--cf-border);
		border-radius: 6px;
		background: var(--cf-panel);
		color: var(--cf-ink);
		font: inherit;
	}

	.cf-studio__number {
		width: 5em;
		padding: 2px 6px;
	}

	.cf-studio__placeholder {
		width: auto;
		max-width: 12em;
	}

	.cf-studio__color {
		width: 40px;
		padding: 2px;
		cursor: pointer;
	}

	.cf-studio__number:focus-visible,
	.cf-studio__color:focus-visible {
		outline: 3px solid var(--cf-focus);
		outline-offset: 2px;
	}

	.cf-studio__number:disabled,
	.cf-studio__color:disabled {
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-studio__button:disabled {
		color: var(--cf-muted);
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-studio__button:focus-visible {
		outline: 3px solid var(--cf-focus);
		outline-offset: 2px;
	}

	/* The Export video and Export HyperFrames buttons are rendered by ExportVideo / ExportHyperframes (the class is passed to them): the header button look. */
	.cf-studio :global(.cf-studio__export-video) {
		min-height: 32px;
		padding: 4px 12px;
		border: 1px solid var(--cf-border);
		border-radius: 6px;
		background: var(--cf-panel);
		color: var(--cf-ink);
		font: inherit;
		cursor: pointer;
	}

	.cf-studio :global(.cf-studio__export-video:hover:not(:disabled)) {
		border-color: var(--cf-accent);
	}

	.cf-studio :global(.cf-studio__export-video:disabled) {
		color: var(--cf-muted);
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-studio :global(.cf-studio__export-video:focus-visible) {
		outline: 3px solid var(--cf-focus);
		outline-offset: 2px;
	}

	/* The header's SVG colour group is rendered by SvgColors (the classes are passed to it). */
	.cf-studio :global(.cf-studio__svg-tools) {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	.cf-studio :global(.cf-studio__svg-color),
	.cf-studio :global(.cf-studio__svg-button) {
		min-height: 32px;
		border: 1px solid var(--cf-border);
		border-radius: 6px;
		background: var(--cf-panel);
		color: var(--cf-ink);
		font: inherit;
		cursor: pointer;
	}

	.cf-studio :global(.cf-studio__svg-color) {
		width: 40px;
		padding: 2px;
	}

	.cf-studio :global(.cf-studio__svg-button) {
		padding: 4px 12px;
	}

	.cf-studio :global(.cf-studio__svg-button:hover:not(:disabled)) {
		border-color: var(--cf-accent);
	}

	.cf-studio :global(.cf-studio__svg-color:focus-visible),
	.cf-studio :global(.cf-studio__svg-button:focus-visible) {
		outline: 3px solid var(--cf-focus);
		outline-offset: 2px;
	}

	.cf-studio :global(.cf-studio__svg-color:disabled),
	.cf-studio :global(.cf-studio__svg-button:disabled) {
		color: var(--cf-muted);
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-studio {
		container-type: inline-size;
	}

	.cf-studio__body {
		display: flex;
		flex: 1 1 auto;
		min-height: 0;
	}

	/* Panels (CF-208): Elements + Layers on the left, the Inspector on the right, the stage between. */
	.cf-studio__body--panels {
		display: grid;
		grid-template-columns: minmax(200px, 240px) minmax(0, 1fr) minmax(240px, 300px);
		grid-template-areas: 'left stage right';
	}

	.cf-studio__panel {
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-width: 0;
		min-height: 0;
		padding: 12px;
		overflow: auto;
		background: var(--cf-panel);
	}

	.cf-studio__panel--left {
		grid-area: left;
		border-inline-end: 1px solid var(--cf-border);
	}

	.cf-studio__panel--right {
		grid-area: right;
		border-inline-start: 1px solid var(--cf-border);
	}

	.cf-studio__body--panels > .cf-studio__main {
		grid-area: stage;
		min-width: 0;
	}

	/* Narrow: the stage on top, the panels side by side below it. The panels keep a usable height
	   (they scroll inside). The whole view (body, timeline, playback bar, scenes) scrolls as one
	   column, so a wrapped header and an open timeline cannot squeeze the stage below its 240 px row. */
	@container (max-width: 900px) {
		.cf-studio__view:has(> .cf-studio__body--panels) {
			overflow-y: auto;
		}

		.cf-studio__view > .cf-studio__body--panels {
			flex: 0 0 auto;
		}

		.cf-studio__body--panels {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			grid-template-rows: minmax(240px, 1fr) minmax(280px, 40%);
			overflow-y: auto;
			grid-template-areas:
				'stage stage'
				'left right';
		}

		.cf-studio__panel--left,
		.cf-studio__panel--right {
			border-inline: 0;
			border-top: 1px solid var(--cf-border);
		}

		.cf-studio__panel--right {
			border-inline-start: 1px solid var(--cf-border);
		}
	}

	/* Phone width: one column. */
	@container (max-width: 560px) {
		.cf-studio__body--panels {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: minmax(240px, 1fr) 320px 420px;
			grid-template-areas:
				'stage'
				'left'
				'right';
			overflow: auto;
		}

		.cf-studio__panel--right {
			border-inline-start: 0;
		}
	}

	/* The tab panel of the view switcher (CF-501): the design body and footer, or a storyboard view. */
	.cf-studio__view {
		display: flex;
		flex-direction: column;
		flex: 1 1 auto;
		min-height: 0;
		min-width: 0;
	}

	.cf-studio__views {
		display: inline-flex;
		gap: 2px;
		padding: 2px;
		border: 1px solid var(--cf-border);
		border-radius: 8px;
		background: var(--cf-bg);
	}

	.cf-studio__view-tab {
		min-height: 28px;
		padding: 2px 12px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--cf-ink);
		font: inherit;
		cursor: pointer;
	}

	.cf-studio__view-tab[aria-selected='true'] {
		background: var(--cf-accent);
		color: var(--cf-on-accent);
		font-weight: 600;
	}

	.cf-studio__view-tab:focus-visible {
		outline: 3px solid var(--cf-focus);
		outline-offset: 2px;
	}

	.cf-studio__main {
		display: flex;
		flex: 1 1 auto;
		min-height: 0;
	}

	.cf-studio__footer {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 10px 16px 12px;
		border-top: 1px solid var(--cf-border);
		background: var(--cf-panel);
	}

	.cf-studio__message {
		flex: 1 1 auto;
		margin: 0;
		padding: 24px 16px;
		color: var(--cf-muted);
	}

	/* Contextual tools (the text toolbar) get their own full-width row of fixed minimum height, kept
	   while empty: a selection showing or hiding them never re-flows the header and so never moves the
	   stage between the two presses of a double-click. (A toolbar that itself wraps on a very narrow
	   header still grows the row.) */
	.cf-studio__context {
		display: flex;
		flex: 1 0 100%;
		order: 1;
		min-width: 0;
		/* The text toolbar's height: its number field (32px control + borders + padding). */
		min-height: 38px;
	}

	/* Its own row of fixed height, last in the header: a status text appearing (a selection, an
	   export) never re-flows the header, which would resize a fitted stage under the pointer
	   mid-drag. */
	.cf-studio__status {
		display: flex;
		flex: 1 0 100%;
		order: 1;
		min-width: 0;
		min-height: 1.4em;
		margin: 0;
		overflow: hidden;
		color: var(--cf-muted);
		font-size: 0.8125rem;
		white-space: nowrap;
	}

	.cf-studio__status-text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.cf-studio__visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		padding: 0;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
		border: 0;
	}

	/* Live regions stay rendered (a hidden region may not announce); only the spacing follows content. */
	.cf-studio__status-text:not(:empty) + .cf-studio__status-text {
		margin-inline-start: 16px;
	}
</style>
