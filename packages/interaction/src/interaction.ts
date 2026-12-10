import {
	StoreError,
	findNode,
	findScene,
	sameTextStyleState,
	type CFDocument,
	type DocumentStore,
	type Gesture,
	type HistoryEntry,
	type Matrix,
	type Rect,
	type TextMeasurer,
	type TextNode,
	type TextStylePatch,
	type TextStyleState,
	type TextToggle
} from '@canvasforge/core';
import {
	TRANSFORM_LABEL,
	duplicateSelection,
	editableSelection,
	groupSelection,
	isLockedInDocument,
	nudgeSelection,
	releaseSelectionMask,
	removeSelection,
	reorderSelection,
	selectionKey,
	ungroupSelection,
	useSelectionAsMask
} from './commands.js';
import {
	CROP_CORNERS,
	CROP_LABEL,
	cropBlocker,
	cropFrameOf,
	cropHistoryTarget,
	cropLayout,
	nudgeCrop,
	panCrop,
	rectCorner,
	sameCropRect,
	scaleCrop,
	writeCrop,
	type CropCorner,
	type CropFrame
} from './crop.js';
import { mapPoint, placeSceneById, unmapPoint, type PlacedNode, type Point } from './geometry.js';
import { hitTest, marqueeHits, normalizeRect, selectableAtLevel, worldCorners } from './hit-test.js';
import { resolveKeyCommand, type KeyCommand, type KeyLike } from './keyboard.js';
import { formatInteractionMessage, resolveInteractionMessages, type InteractionMessageOverrides, type InteractionMessages } from './messages.js';
import {
	DEFAULT_MASK_BRUSH_RADIUS,
	renderBinaryMaskPng,
	renderSoftAnnotationOverlayPng,
	strokeToSvgPath,
	strokesHavePaint,
	type MaskBrushMode,
	type MaskBrushOptions,
	type MaskBrushStyle,
	type MaskStroke,
	type RegionRect
} from './mask-brush.js';
import { RESIZE_HANDLES, boxOfBoxes, handleDirection, handlePoint, nodeBox, type OrientedBox, type ResizeHandle } from './selection-box.js';
import { collectSnapTargets, createSnapHook, type SnapResult, type SnapTargets } from './smart-guides.js';
import { commitTextEdit, editableTextNodes, styleTextNodes, textNodeOf, textNodesStyleState, toggleTextNodes } from './text-commands.js';
import { createTextEditor, type TextEditor, type TextEditorFinish } from './text-editor.js';
import { applyTransformEdits, computeTransform, transformKind, type Modifiers, type SnapHook, type TransformHandle } from './transform-math.js';

/** What the host is showing, read through `getView()` on every event and {@link Interaction.refresh}. */
export interface InteractionView {
	/** Scene on the stage. Changing it clears the selection. */
	sceneId: string;
	/** Scene-local time of the stage, ms (geometry and keyframes are evaluated / written there). */
	localMs: number;
	/** CSS px per scene px of the canvas (and of the viewport, which covers it exactly). */
	displayScale: number;
	/** `false` while playing: no selection changes, no drags, overlay hidden, keys not handled. */
	enabled: boolean;
}

/**
 * Pointer tool. `select`: pick, marquee and transform. `crop`: crop mode on
 * one image or video node (CF-203; see {@link Interaction.beginCrop}).
 * `pan`: dragging scrolls the nearest scrollable ancestor.
 * `mask-brush`: freehand paint/erase mask in scene coordinates.
 * `region`: rectangular region selection in scene coordinates.
 */
export type InteractionTool = 'select' | 'crop' | 'pan' | 'mask-brush' | 'region';

/** The drag in progress, if any. `crop-pan` / `crop-scale`: moving or scaling the image inside its frame in crop mode. */
export type InteractionGestureKind =
	| 'move'
	| 'resize'
	| 'rotate'
	| 'skew'
	| 'marquee'
	| 'pan'
	| 'crop-pan'
	| 'crop-scale'
	| 'mask-paint'
	| 'region-select';

/** Published state of an {@link Interaction}. A new frozen object on every change. */
export interface InteractionState {
	/** Selected node ids, in selection order. */
	readonly selection: readonly string[];
	/** The group the user has entered (double-click), or `null`. */
	readonly enteredGroupId: string | null;
	/** Active pointer tool. */
	readonly tool: InteractionTool;
	/** Node under the pointer at the current level (hover outline), or `null`. */
	readonly hoverId: string | null;
	/** Drag in progress (after the drag threshold), or `null`. */
	readonly gesture: InteractionGestureKind | null;
	/** Whether moves and resizes snap (smart guides, or the host's `snap` hook). See {@link Interaction.setSnapping}. */
	readonly snapping: boolean;
	/** The node in crop mode (then `tool` is `crop` and it is the only selected node), or `null`. */
	readonly cropTarget: string | null;
	/** The text node being edited inline (CF-204; then it is the only selected node), or `null`. */
	readonly textEditing: string | null;
	/**
	 * Effective text style for a toolbar's pressed states: of the text
	 * selection (or the typing style at the caret) while editing, else of the
	 * selected unlocked text nodes as a whole (when every selected node is
	 * text and at least one is unlocked; locked ones are left out, as style
	 * commands skip them); `null` otherwise, so a toolbar can disable its
	 * controls. Properties that differ are `'mixed'`.
	 */
	readonly textStyle: TextStyleState | null;
	/** Active mask brush radius in scene px. */
	readonly maskBrushRadius: number;
	/** Active mask brush mode (`'paint'` or `'erase'`). */
	readonly maskBrushMode: MaskBrushMode;
	/** Active mask style (`'binary'` or `'soft'`). */
	readonly maskStyle: MaskBrushStyle;
	/** Whether the mask overlay currently contains any painted strokes. */
	readonly hasMask: boolean;
	/** Active rectangular region selection in scene coordinates, or `null`. */
	readonly region: RegionRect | null;
}

/** Tuning options of {@link createInteraction}. */
export interface InteractionOptions {
	/**
	 * Smart guides (CF-202): moves and resizes snap to the canvas and to other
	 * nodes' edges and centres within 6 screen px, with guide lines and
	 * equal-spacing markers drawn on the overlay. Default `true`. This is the
	 * initial {@link InteractionState.snapping}; change it with
	 * {@link Interaction.setSnapping}.
	 */
	smartGuides?: boolean | undefined;
	/**
	 * A host snap hook for moves and resizes. When given it replaces the
	 * built-in smart guides (no guides are drawn); it is still called only
	 * while snapping is on. Default none.
	 */
	snap?: SnapHook | undefined;
	/** Arrow-key step, scene px. Default 1. */
	nudge?: number | undefined;
	/** Shift+arrow step, scene px. Default 10. */
	bigNudge?: number | undefined;
	/** Pointer travel (CSS px) before a press becomes a drag. Default 3. */
	dragThreshold?: number | undefined;
	/**
	 * Announce selection changes through the overlay's own `aria-live` region.
	 * Default `true`; hosts with their own status line (the Svelte `Studio`)
	 * pass `false` so screen readers hear each change once.
	 */
	announce?: boolean | undefined;
	/**
	 * Whether focus moving to `element` keeps an inline text editing session
	 * open (a host toolbar's controls), in addition to elements inside an
	 * element with the `data-cf-text-toolbar` attribute (`TEXT_TOOLBAR_ATTR`),
	 * which always do. Default none.
	 */
	keepsTextSession?: ((element: Element) => boolean) | undefined;
	/**
	 * Root element scoping `[data-cf-text-toolbar]` lookup and keep-session
	 * matching so multiple hosts on one page do not interfere with each other.
	 */
	textToolbarRoot?: (() => Element | null) | undefined;
}

/** Arguments of {@link createInteraction}. */
export interface CreateInteractionOptions {
	/** The document store edits go through. */
	store: DocumentStore;
	/**
	 * Element laid exactly over the canvas (same CSS box). The overlay SVG and a
	 * visually hidden live region are appended to it; it receives the pointer
	 * events. A statically positioned viewport is made `position: relative`.
	 */
	viewport: HTMLElement;
	/** Current view; read on every event and on {@link Interaction.refresh}. */
	getView: () => InteractionView;
	/** Text measurer for `autoHeight` text boxes (use the renderer's, so boxes match the pixels). */
	measurer?: TextMeasurer | undefined;
	/** String overrides (see {@link InteractionMessages}); missing keys fall back to English. */
	messages?: InteractionMessageOverrides | undefined;
	/** Tuning. */
	options?: InteractionOptions | undefined;
	/**
	 * Called with the history entry of every committed drag (the store returns
	 * it with external history too, so hosts that own undo can record it).
	 */
	onCommit?: ((entry: HistoryEntry) => void) | undefined;
}

/** Direct manipulation over one canvas. See {@link createInteraction}. */
export interface Interaction {
	/** Selected ids. */
	readonly selection: readonly string[];
	/** Entered group, or `null`. */
	readonly enteredGroupId: string | null;
	/** Active tool. */
	readonly tool: InteractionTool;
	/** The overlay SVG (`aria-hidden`). */
	readonly overlay: SVGSVGElement;
	/** Current state (same object until something changes). */
	getState(): InteractionState;
	/** Select `ids` (unknown ids and ids outside the stage's scene are dropped; locked nodes may be selected and show an outline without handles). */
	setSelection(ids: readonly string[]): void;
	/** Select nothing. */
	clearSelection(): void;
	/** Select every selectable node at the current level (inside the entered group, or the top level). */
	selectAll(): void;
	/** Enter a group (its children become the pick level) or leave with `null`. Unknown ids and non-groups are ignored. */
	enterGroup(id: string | null): void;
	/**
	 * Switch the pointer tool (cancels a drag in progress). `crop` enters crop
	 * mode on the selected node, as {@link Interaction.beginCrop} does, and is
	 * ignored unless exactly one croppable node is selected; switching to
	 * another tool leaves crop mode.
	 */
	setTool(tool: InteractionTool): void;
	/** The node in crop mode, or `null` (see {@link InteractionState.cropTarget}). */
	readonly cropTarget: string | null;
	/**
	 * Enter crop mode on node `id` (default: the only selected node): it
	 * becomes the selection and the tool becomes `crop`. Dragging inside the
	 * frame (or on the dimmed part of the image outside it) moves the image
	 * under the frame, the four corner handles scale it (keeping its aspect
	 * ratio; Alt scales from the centre), arrow keys move it by the nudge step;
	 * each drag or key press is one undo entry labelled `crop`. Only `crop`
	 * changes; the node box never does. Refused (returns `false`) while
	 * disabled, for a node outside the stage's scene, and whenever
	 * `cropBlocker` names a reason: not an image or video node, locked, an
	 * empty box, or an asset without a declared pixel `width` and `height`
	 * (the overlay has no decoded image, so it needs the asset's size).
	 * Leave with Enter, Escape (when no drag is active), a press outside the
	 * node, another selection, a scene change, {@link Interaction.endCrop} or
	 * `setTool('select')`.
	 */
	beginCrop(id?: string): boolean;
	/** Leave crop mode (a crop drag in progress is cancelled). Returns whether crop mode was on. */
	endCrop(): boolean;
	/** The text node being edited inline, or `null` (see {@link InteractionState.textEditing}). */
	readonly textEditing: string | null;
	/**
	 * Start inline text editing (CF-204, plan decision D8) on text node `id`
	 * (default: the only selected node): it becomes the selection, and a
	 * visible `contenteditable` box (`role="textbox"`, `aria-multiline`,
	 * named after the node) is laid over it with the node's world matrix as
	 * its CSS transform, holding the text with its style runs; the whole
	 * text is selected and the box focused. Hosts hide the node's GPU
	 * drawing while {@link InteractionState.textEditing} names it. Refused
	 * (returns `false`) while disabled or destroyed, during a drag, for a
	 * non-text node, a node outside the stage's scene and a locked node.
	 *
	 * The session ends, committing, on Escape, Ctrl/Cmd+Enter, focus leaving
	 * the box (except to a text toolbar, see
	 * {@link InteractionOptions.keepsTextSession}), a press outside the
	 * box, another selection, a scene change, playing, a tool change,
	 * {@link Interaction.endTextEdit} and destroy; an edit that removes the
	 * node discards it. A session is ONE history entry labelled `text`
	 * (never merged with another), committed when it ends; a session that
	 * changed nothing records nothing.
	 */
	beginTextEdit(id?: string): boolean;
	/**
	 * End inline text editing: commit (default) or discard. Focus returns to
	 * the viewport when it was in the box. Returns whether a session was open.
	 */
	endTextEdit(options?: { commit?: boolean }): boolean;
	/**
	 * Toolbar style command (bold = `fontWeight` 700/400, italic, underline,
	 * strike, `fontSize`, `fill`, `background`; `null` removes a property).
	 * While editing it applies to the text selection, keeping it (or sets the
	 * typing style at a collapsed caret); otherwise to the whole of each
	 * selected, unlocked text node as one history entry labelled
	 * `text-style`. Returns whether it applied.
	 */
	setTextStyle(patch: TextStylePatch): boolean;
	/**
	 * Toggle bold, italic, underline or strike like {@link Interaction.setTextStyle}:
	 * off when the whole target already has it, otherwise on.
	 */
	toggleTextStyle(toggle: TextToggle): boolean;
	/**
	 * While editing text inline: replace the text selection with plain
	 * `value`, put the caret after it and focus the box (part of the
	 * session's one history entry). Returns `false` when no session is open, during an IME
	 * composition or for an empty value. Used to insert `{{name}}` template
	 * placeholders (CF-209).
	 */
	insertText(value: string): boolean;
	/** Whether moves and resizes snap (see {@link InteractionOptions.smartGuides}). */
	readonly snapping: boolean;
	/**
	 * Turn snapping on or off (smart guides, or the host's `snap` hook). A drag
	 * in progress follows from its next pointer move. Keyboard nudges never snap.
	 */
	setSnapping(on: boolean): void;
	/** Svelte store contract: `fn(state)` now and on every change. Returns an idempotent unsubscribe. */
	subscribe(fn: (state: InteractionState) => void): () => void;
	/**
	 * Handle a shortcut (see `resolveKeyCommand`). Returns whether it was
	 * handled; when it was, `preventDefault()` has been called, so hosts route
	 * keys here first and fall through to their own shortcuts otherwise.
	 */
	handleKeydown(event: KeyLike & { preventDefault?: () => void }): boolean;
	/**
	 * Run a command of the shortcut table directly (toolbar buttons: group,
	 * ungroup, delete, …) with the same rules as {@link Interaction.handleKeydown}.
	 * Returns whether it did something; `false` while disabled or destroyed.
	 */
	execute(command: KeyCommand): boolean;
	/** Cancel the drag in progress (restoring the document). Returns whether there was one. */
	cancelGesture(): boolean;
	/**
	 * Re-read `getView()` and the store's document, drop selected, entered and
	 * hovered ids that are no longer in the stage's scene, and redraw: call
	 * after zoom, resize, scene, time or play-state changes, and (hosts that
	 * snapshot the selection from their own store listener) after a store
	 * change, so the selection never names removed nodes.
	 */
	refresh(): void;
	/**
	 * Replace the strings (for example when the host's locale changes). The
	 * viewport's `aria-label` follows when the interaction set it. Missing keys
	 * fall back to English, as in {@link CreateInteractionOptions.messages}.
	 */
	setMessages(messages: InteractionMessageOverrides | undefined): void;
	/** Remove listeners and DOM, cancel a drag, restore the viewport. Idempotent. */
	destroy(): void;
	/** Configure the `'mask-brush'` tool (`brushRadius`, `brushMode`, `maskStyle`). */
	setMaskBrushOptions(opts: MaskBrushOptions): void;
	/** Clear all painted mask strokes. */
	clearMask(): void;
	/** Whether any painted mask strokes are currently present. */
	hasMask(): boolean;
	/** Export the painted mask as a lossless binary PNG (white `255` = painted, black `0` = unpainted). */
	exportBinaryMaskPng(width: number, height: number): Promise<Uint8Array>;
	/** Export the painted mask (and optional region) as a semi-transparent red visual-markup overlay PNG. */
	exportSoftAnnotationOverlay(width: number, height: number): Promise<Uint8Array>;
	/** Current rectangular region selection in scene coordinates, or `null`. */
	getRegion(): RegionRect | null;
	/** Set or clear the rectangular region selection in scene coordinates. */
	setRegion(rect: RegionRect | null): void;
	/** Clear the rectangular region selection. */
	clearRegion(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
/**
 * Colour of every overlay stroke (outlines, hover, selection box, marquee,
 * handle borders). Each stroke is drawn over a wider {@link OVERLAY_HALO}
 * stroke; the pair is chosen so that any scene colour has at least 3:1
 * contrast with one of the two (WCAG 1.4.11).
 */
export const OVERLAY_STROKE = '#1d3a9e';
/** Halo drawn under every {@link OVERLAY_STROKE} stroke (and the handles' fill). */
export const OVERLAY_HALO = '#ffffff';
/**
 * Colour of smart-guide lines and equal-spacing markers (CF-202), distinct
 * from {@link OVERLAY_STROKE}. Drawn over an {@link OVERLAY_HALO} stroke
 * like every overlay stroke, so it reads on light and dark scenes (3:1).
 */
export const GUIDE_STROKE = '#880050';
/** Length of the end ticks of an equal-spacing marker, CSS px. */
const SPACING_TICK_PX = 6;
/** Extra width of a halo stroke over the stroke it underlines, CSS px (1 px on each side). */
const HALO_EXTRA_PX = 2;
/** Handle square size, CSS px. */
const HANDLE_PX = 8;
/** Distance of the rotate handle above the top edge, CSS px. */
const ROTATE_OFFSET_PX = 24;
/** Below this on-screen size (CSS px) only the corner handles are drawn. */
const MIN_EDGE_HANDLES_PX = 12;
/** Data attribute naming a handle element (`nw` … `w`, `rotate`). */
const HANDLE_ATTR = 'data-cf-handle';
/** Data attribute naming a crop scale handle (`nw`, `ne`, `se`, `sw` of the source extent). */
const CROP_HANDLE_ATTR = 'data-cf-crop-handle';
/**
 * Opacity of each of the two alternating stripes ({@link OVERLAY_HALO} and
 * {@link OVERLAY_STROKE}, half a period each) of the hatch that marks the
 * hidden part of an image in crop mode (CF-203). Over any scene colour the
 * two stripes differ by at least 2.5:1, so the area reads on light and dark
 * scenes alike; the image pixels themselves are never drawn on the overlay.
 */
export const CROP_SHADE_OPACITY = 0.5;
/** Period of the crop shade's diagonal stripes, CSS px. */
const CROP_SHADE_PERIOD_PX = 8;
/** A crop handle drawn inside its diagonal sits at least this fraction of the way from the opposite corner. */
const MIN_GRIP_FRACTION = 0.05;
const OPPOSITE_CORNER: Readonly<Record<CropCorner, CropCorner>> = Object.freeze({ nw: 'se', ne: 'sw', se: 'nw', sw: 'ne' });
/** Distinct ids for the shade pattern of each overlay on the page. */
let overlayCount = 0;

const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const;

/** Cursor for a resize handle pointing (on screen) along `angleDeg` (y down). */
export function resizeCursor(angleDeg: number): (typeof RESIZE_CURSORS)[number] {
	const folded = ((angleDeg % 180) + 180) % 180;
	return RESIZE_CURSORS[Math.round(folded / 45) % 4]!;
}

interface Drag {
	pointerId: number;
	/** What the press grabbed. */
	mode: 'transform' | 'marquee' | 'pan' | 'crop-pan' | 'crop-scale' | 'mask-paint' | 'region-select';
	/**
	 * Crop drags: the crop node's frame and world matrix at the start, the grabbed corner, and
	 * where its handle was drawn (node-local; off the corner when the corner is out of view).
	 */
	crop: { id: string; frame: CropFrame; matrix: Matrix; corner: CropCorner | null; grip: Point | null } | null;
	handle: TransformHandle;
	startClient: Point;
	startScene: Point;
	startDoc: CFDocument;
	sceneId: string;
	localMs: number;
	ids: readonly string[];
	started: boolean;
	gesture: Gesture | null;
	/** Smart-guide targets, collected when the gesture starts (move and resize drags with snapping on). */
	targets: SnapTargets | null;
	/** Guides to draw for the latest pointer move, or `null`. */
	snapResult: SnapResult | null;
	kind: InteractionGestureKind | null;
	/** Marquee: selection kept from before (Shift). */
	base: readonly string[];
	marquee: { x: number; y: number; width: number; height: number } | null;
	/** Click-through: on release without a drag, select only this id. */
	clickSelect: string | null;
	scroller: HTMLElement | null;
	startScroll: Point;
}

function modifiersOf(e: { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }): Modifiers {
	return { shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey };
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((id, index) => id === b[index]);
}

function svg<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
	const element = document.createElementNS(SVG_NS, name);
	for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
	return element;
}

function points(list: readonly Point[]): string {
	return list.map((p) => `${p.x},${p.y}`).join(' ');
}

function scrollableAncestor(element: HTMLElement): HTMLElement | null {
	for (let current = element.parentElement; current; current = current.parentElement) {
		const style = getComputedStyle(current);
		const scrolls = (value: string): boolean => value === 'auto' || value === 'scroll';
		if ((scrolls(style.overflowX) && current.scrollWidth > current.clientWidth) || (scrolls(style.overflowY) && current.scrollHeight > current.clientHeight)) {
			return current;
		}
	}
	const root = document.scrollingElement;
	return root instanceof HTMLElement ? root : null;
}

/**
 * Create the direct-manipulation layer for one canvas (plan §2.5, CF-201).
 *
 * The overlay is one absolutely positioned SVG inside `viewport`, drawn in
 * CSS px (scene px × `displayScale`): an outline per selected node (its
 * oriented box), the hover outline, the selection box with 8 square resize
 * handles (only the corners when the box is under 12 CSS px on screen) and a
 * round rotate handle above the top edge, and the marquee. Every stroke is
 * {@link OVERLAY_STROKE} over a wider {@link OVERLAY_HALO} stroke, so it
 * reads on any scene colour. It never draws into the canvas, so exports never
 * contain it. Handle cursors follow the
 * box's rotation. A selection of locked nodes only gets outlines.
 *
 * Pointer (primary button, `select` tool): a press on a node selects it
 * (Shift toggles it, Ctrl/Cmd picks the deepest node), dragging moves the
 * selection; a press on empty space starts a marquee (Shift adds to the
 * selection); a press on a handle resizes, rotates, or with Ctrl/Cmd on an
 * edge handle skews. Moves and resizes snap to smart guides (CF-202, on by
 * default; see {@link InteractionOptions.smartGuides}): the canvas edges and
 * centre and the edges and centres of the other drawn nodes, within 6 screen
 * px, plus equal spacing for moves; Ctrl/Cmd held during a move or a corner
 * resize turns snapping off for that move. While dragging, the overlay draws
 * the matched guide lines and equal-spacing markers in {@link GUIDE_STROKE}
 * over a halo; they go away when the drag ends and are never announced.
 * A drag starts after 3 CSS px of travel and is one store
 * gesture (label `transform`, target `selectionKey(selection)`), committed
 * on release and cancelled by Escape, `pointercancel` or a lost pointer
 * capture; a click without travel commits nothing. Double-click on a group
 * enters it (and selects the child under the pointer); a press outside the
 * entered group leaves it. While `getView().enabled` is false nothing reacts
 * and the overlay is hidden.
 *
 * Crop mode (CF-203, tool `crop`): double-click on a selected image or video,
 * Enter with exactly one such node selected, {@link Interaction.beginCrop} or
 * `setTool('crop')`. The overlay then draws the whole source image's extent
 * (dashed outline, its part outside the node's frame dimmed by a two-colour
 * hatch; never the image pixels) with four corner scale handles (brought
 * along the extent's diagonals into the visible part of the stage when a
 * corner is outside it), and the frame outline; no resize or rotate handles. A drag inside the frame or on
 * the extent moves the image under the frame, a corner drag scales it (aspect
 * kept, Alt from the centre), arrows move it by the nudge step; each drag is
 * one store gesture labelled `crop` (smart guides never apply), each key press
 * one `crop` transaction. Only `crop` changes, never the node box. Enter,
 * Escape (outside a drag), a press outside the node, another selection, a
 * scene change, `setTool('select')` and edits that make the node uncroppable
 * (removed, locked) leave crop mode, returning to the tool active before it.
 * Entering and leaving are announced (leaving together with the selection
 * change that caused it).
 *
 * The selection is pruned whenever nodes disappear (undo, removal) and
 * cleared when `getView().sceneId` changes. Each selection change is
 * announced through a visually hidden `aria-live` region; the overlay itself
 * is `aria-hidden`. The viewport is made focusable (`tabindex="0"`, label from
 * messages) unless it already has a `tabindex`, and focuses on press, so the
 * keyboard path (Tab, Ctrl/Cmd-A, arrows, Escape) works without a mouse once
 * the host routes keys to {@link Interaction.handleKeydown}.
 */
export function createInteraction(config: CreateInteractionOptions): Interaction {
	const { store, viewport, getView } = config;
	let messages: InteractionMessages = resolveInteractionMessages(config.messages);
	const tuning = config.options ?? {};
	const threshold = tuning.dragThreshold ?? 3;

	let selection: readonly string[] = Object.freeze([]);
	let enteredGroupId: string | null = null;
	let tool: InteractionTool = 'select';
	let hoverId: string | null = null;
	let snapping = tuning.smartGuides !== false;
	/** Node in crop mode (CF-203), or `null`. */
	let cropId: string | null = null;
	/** Tool to return to when crop mode ends (the tool active when it started). */
	let toolBeforeCrop: InteractionTool = 'select';
	/** The `cropEnd` text of crop mode that ended in this task: a selection announcement right after it keeps it in front. */
	let pendingCropEnd: string | null = null;
	/** Text node in inline editing (CF-204), and its editor, or `null`. */
	let textId: string | null = null;
	let textEditor: TextEditor | null = null;
	/** Where each crop scale handle was last drawn, overlay CSS px. */
	const cropHandleAt = new Map<CropCorner, Point>();
	let drag: Drag | null = null;
	let destroyed = false;
	let view = getView();
	let maskBrushRadius = DEFAULT_MASK_BRUSH_RADIUS;
	let maskBrushMode: MaskBrushMode = 'paint';
	let maskStyle: MaskBrushStyle = 'binary';
	let maskStrokes: MaskStroke[] = [];
	let activeMaskPoints: Point[] | null = null;
	let regionRect: RegionRect | null = null;
	const listeners = new Set<{ fn: (state: InteractionState) => void }>();

	// ------------------------------------------------------------------ DOM

	const restore: (() => void)[] = [];
	if (getComputedStyle(viewport).position === 'static') {
		const previous = viewport.style.position;
		viewport.style.position = 'relative';
		restore.push(() => void (viewport.style.position = previous));
	}
	{
		const touch = viewport.style.touchAction;
		const select = viewport.style.userSelect;
		viewport.style.touchAction = 'none';
		viewport.style.userSelect = 'none';
		restore.push(() => {
			viewport.style.touchAction = touch;
			viewport.style.userSelect = select;
		});
	}
	if (!viewport.hasAttribute('tabindex')) {
		viewport.setAttribute('tabindex', '0');
		restore.push(() => viewport.removeAttribute('tabindex'));
	}
	/** Whether the viewport's `aria-label` is ours (it then follows {@link Interaction.setMessages}). */
	const ownsLabel = !viewport.hasAttribute('aria-label') && !viewport.hasAttribute('aria-labelledby');
	if (ownsLabel) {
		viewport.setAttribute('aria-label', messages.viewport);
		restore.push(() => viewport.removeAttribute('aria-label'));
	}

	const overlay = svg('svg', { 'aria-hidden': 'true', focusable: 'false', 'data-cf-overlay': '' });
	overlay.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;pointer-events:none;';
	const hoverLayer = svg('g', { 'data-cf': 'hover' });
	const outlineLayer = svg('g', { 'data-cf': 'outlines' });
	const guideLayer = svg('g', { 'data-cf': 'guides' });
	const cropLayer = svg('g', { 'data-cf': 'crop' });
	// Hatch dimming the part of an image hidden by its crop: stripes of the stroke and halo colours.
	const shadeId = `cf-crop-shade-${++overlayCount}`;
	const defs = svg('defs');
	const shadePattern = svg('pattern', {
		id: shadeId,
		patternUnits: 'userSpaceOnUse',
		width: CROP_SHADE_PERIOD_PX,
		height: CROP_SHADE_PERIOD_PX,
		patternTransform: 'rotate(45)'
	});
	shadePattern.append(
		svg('rect', { x: 0, width: CROP_SHADE_PERIOD_PX / 2, height: CROP_SHADE_PERIOD_PX, fill: OVERLAY_HALO, 'fill-opacity': CROP_SHADE_OPACITY }),
		svg('rect', { x: CROP_SHADE_PERIOD_PX / 2, width: CROP_SHADE_PERIOD_PX / 2, height: CROP_SHADE_PERIOD_PX, fill: OVERLAY_STROKE, 'fill-opacity': CROP_SHADE_OPACITY })
	);
	defs.append(shadePattern);
	const handleLayer = svg('g', { 'data-cf': 'handles' });
	const marqueeHalo = svg('rect', { 'data-cf-halo': '', fill: 'none', stroke: OVERLAY_HALO, 'stroke-width': 1 + HALO_EXTRA_PX });
	const marqueeRect = svg('rect', { 'data-cf': 'marquee', fill: 'rgba(29,58,158,0.08)', stroke: OVERLAY_STROKE, 'stroke-width': 1, 'stroke-dasharray': '4 3' });
	const marqueeLayer = svg('g', { 'data-cf': 'marquee-layer' });
	marqueeLayer.append(marqueeHalo, marqueeRect);
	marqueeLayer.style.display = 'none';
	const maskOverlayId = `cf-mask-overlay-${++overlayCount}`;
	const maskLayer = svg('g', { 'data-cf': 'mask-layer' });
	const regionLayer = svg('g', { 'data-cf': 'region-layer' });
	overlay.append(defs, hoverLayer, outlineLayer, cropLayer, guideLayer, handleLayer, maskLayer, regionLayer, marqueeLayer);
	const live = document.createElement('div');
	live.setAttribute('role', 'status');
	live.setAttribute('aria-live', 'polite');
	live.setAttribute('data-cf-live', '');
	live.style.cssText = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;';
	viewport.append(overlay, live);

	// ---------------------------------------------------------------- state

	function snapshot(): InteractionState {
		return Object.freeze({
			selection,
			enteredGroupId,
			tool,
			hoverId,
			gesture: drag?.started ? drag.kind : null,
			snapping,
			cropTarget: cropId,
			textEditing: textId,
			textStyle: currentTextStyle(),
			maskBrushRadius,
			maskBrushMode,
			maskStyle,
			hasMask: strokesHavePaint(maskStrokes),
			region: regionRect
		});
	}
	let state = snapshot();

	function sameRegion(a: RegionRect | null, b: RegionRect | null): boolean {
		if (a === b) return true;
		if (!a || !b) return false;
		return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
	}

	function publish(): void {
		const next = snapshot();
		if (
			next.selection === state.selection &&
			next.enteredGroupId === state.enteredGroupId &&
			next.tool === state.tool &&
			next.hoverId === state.hoverId &&
			next.gesture === state.gesture &&
			next.snapping === state.snapping &&
			next.cropTarget === state.cropTarget &&
			next.textEditing === state.textEditing &&
			sameTextStyleState(next.textStyle, state.textStyle) &&
			next.maskBrushRadius === state.maskBrushRadius &&
			next.maskBrushMode === state.maskBrushMode &&
			next.maskStyle === state.maskStyle &&
			next.hasMask === state.hasMask &&
			sameRegion(next.region, state.region)
		) {
			return;
		}
		state = next;
		for (const listener of [...listeners]) {
			if (listeners.has(listener)) listener.fn(state);
		}
	}

	function inScene(doc: CFDocument, id: string, sceneId: string): boolean {
		const location = findNode(doc, id);
		const scene = findScene(doc, sceneId);
		return location !== undefined && scene !== undefined && location.sceneIndex === scene.index;
	}

	/** Spoken name of node `id`: its name, else its type, else the id. */
	function nodeName(doc: CFDocument, id: string): string {
		const node = findNode(doc, id)?.node;
		return node?.name || (node ? messages.nodeTypes[node.type] : id);
	}

	function say(text: string): void {
		if (tuning.announce !== false) live.textContent = text;
	}

	function announce(): void {
		const doc = store.get();
		let text: string;
		if (selection.length === 0) text = messages.selectionNone;
		else if (selection.length === 1) text = formatInteractionMessage(messages.selectionOne, { name: nodeName(doc, selection[0]!) });
		else text = formatInteractionMessage(messages.selectionMany, { count: selection.length });
		// Crop mode ended by this same change (another selection, a press outside, a scene change):
		// say both, or the selection text would replace the end of crop mode before it is heard.
		if (pendingCropEnd !== null) text = `${pendingCropEnd} ${text}`;
		pendingCropEnd = null;
		say(text);
	}

	function select(ids: readonly string[]): void {
		const doc = store.get();
		const next = Object.freeze([...new Set(ids)].filter((id) => inScene(doc, id, view.sceneId)));
		if (sameIds(next, selection)) return;
		// Selecting anything but the cropped node alone leaves crop mode.
		if (cropId !== null && !(next.length === 1 && next[0] === cropId)) exitCrop();
		// Likewise for inline text editing (it commits).
		if (textId !== null && !(next.length === 1 && next[0] === textId)) exitText(true);
		selection = next;
		announce();
	}

	/** Whether node `id` can enter (or stay in) crop mode on the stage's scene of `doc`. */
	function canCrop(doc: CFDocument, id: string): boolean {
		return inScene(doc, id, view.sceneId) && cropBlocker(doc, id) === null;
	}

	/** Enter crop mode on `id` (see {@link Interaction.beginCrop}). */
	function enterCrop(id: string | undefined): boolean {
		if (id === undefined) return false;
		const doc = store.get();
		if (!canCrop(doc, id)) return false;
		if (cropId === id) return true;
		endDrag(true);
		if (cropId !== null) exitCrop();
		select([id]);
		cropId = id;
		toolBeforeCrop = tool;
		tool = 'crop';
		hoverId = null;
		say(formatInteractionMessage(messages.cropStart, { name: nodeName(doc, id) }));
		return true;
	}

	/** Leave crop mode (a crop drag in progress is cancelled). Returns whether it was on. */
	function exitCrop(): boolean {
		if (cropId === null) return false;
		const id = cropId;
		if (drag && (drag.mode === 'crop-pan' || drag.mode === 'crop-scale')) endDrag(true);
		cropId = null;
		if (tool === 'crop') tool = toolBeforeCrop;
		viewport.style.cursor = tool === 'pan' ? 'grab' : '';
		const text = formatInteractionMessage(messages.cropEnd, { name: nodeName(store.get(), id) });
		say(text);
		pendingCropEnd = text;
		queueMicrotask(() => {
			if (pendingCropEnd === text) pendingCropEnd = null;
		});
		return true;
	}

	/** {@link InteractionState.textStyle} for the current state. */
	function currentTextStyle(): TextStyleState | null {
		if (textEditor !== null) return textEditor.styleState();
		if (selection.length === 0) return null;
		const doc = store.get();
		if (!selection.every((id) => textNodeOf(doc, id) !== undefined)) return null;
		// Locked nodes take no style command: they do not count (only locked nodes: no toolbar state).
		const editable = editableTextNodes(doc, selection);
		return editable.length === 0 ? null : textNodesStyleState(doc, editable);
	}

	/** Whether node `id` can be edited as text on the stage's scene of `doc`. */
	function canEditText(doc: CFDocument, id: string): boolean {
		return inScene(doc, id, view.sceneId) && textNodeOf(doc, id) !== undefined && !isLockedInDocument(doc, id);
	}

	/**
	 * Start inline text editing on `id` (see {@link Interaction.beginTextEdit}).
	 * `at`: client point for the caret (double-click); otherwise all the text is selected.
	 */
	function enterText(id: string | undefined, at?: { x: number; y: number }): boolean {
		if (id === undefined || drag) return false;
		const doc = store.get();
		if (!canEditText(doc, id)) return false;
		if (textId === id) return true;
		if (cropId !== null) exitCrop();
		if (textId !== null) exitText(true);
		select([id]);
		const node = textNodeOf(doc, id) as TextNode;
		const editor = createTextEditor({
			host: viewport,
			node,
			label: node.name || messages.textEditor,
			keepsSession: tuning.keepsTextSession,
			toolbarRoot: tuning.textToolbarRoot,
			outline: { stroke: OVERLAY_STROKE, halo: OVERLAY_HALO },
			onFinish: (reason) => finishText(reason),
			onChange: () => {
				if (!destroyed) publish();
			}
		});
		textId = id;
		textEditor = editor;
		hoverId = null;
		render();
		if (at) editor.caretAtPoint(at.x, at.y);
		else editor.setSelection(0, node.text.length, true);
		say(formatInteractionMessage(messages.textEditStart, { name: nodeName(doc, id) }));
		return true;
	}

	/** The editor asked to finish (Escape, Ctrl/Cmd+Enter, focus left it): commit and leave. */
	function finishText(reason: TextEditorFinish): void {
		if (destroyed || textEditor === null) return;
		exitText(true, reason !== 'blur');
		render();
		publish();
	}

	/**
	 * Leave inline text editing: commit (when the node still exists) or
	 * discard, remove the box, and move focus to the viewport when it was in
	 * the box (or `focusStage`). Returns whether a session was open.
	 */
	function exitText(commit: boolean, focusStage = false): boolean {
		const editor = textEditor;
		const id = textId;
		if (editor === null || id === null) return false;
		textEditor = null;
		textId = null;
		// A composition still running when the session is ended from outside: keep what it shows.
		if (editor.composing) editor.syncFromDom();
		const hadFocus = editor.element.contains(editor.element.ownerDocument.activeElement);
		const value = { text: editor.text, runs: editor.runs };
		const dirty = editor.dirty;
		editor.destroy();
		const doc = store.get();
		const name = nodeName(doc, id);
		if ((hadFocus || focusStage) && !destroyed) viewport.focus({ preventScroll: true });
		if (commit && dirty && textNodeOf(doc, id) !== undefined) {
			const entry = commitTextEdit(store, id, value);
			if (entry && config.onCommit) config.onCommit(entry);
		}
		const text = formatInteractionMessage(messages.textEditEnd, { name });
		say(text);
		pendingCropEnd = text;
		queueMicrotask(() => {
			if (pendingCropEnd === text) pendingCropEnd = null;
		});
		return true;
	}

	/** The crop node placed at the view time, its crop frame and layout, or `null`. */
	function cropView(doc: CFDocument, placed?: Map<string, PlacedNode>): { item: PlacedNode; frame: CropFrame; extent: Rect } | null {
		if (cropId === null) return null;
		const item = (placed ?? placeSceneById(doc, view.sceneId, view.localMs, { measurer: config.measurer })).get(cropId);
		const frame = cropFrameOf(doc, cropId);
		if (!item || !frame) return null;
		return { item, frame, extent: cropLayout(frame).extent };
	}

	/** Whether scene point `point` is on the crop node's frame or on its (dimmed) source extent. */
	function onCropArea(point: Point): boolean {
		const current = cropView(store.get());
		if (!current) return false;
		const local = unmapPoint(current.item.worldMatrix, point);
		if (local === null) return false;
		const inside = (r: Rect): boolean => local.x >= r.x && local.x <= r.x + r.width && local.y >= r.y && local.y <= r.y + r.height;
		return inside(current.extent) || inside({ x: 0, y: 0, width: current.frame.width, height: current.frame.height });
	}

	function isInsideGroup(doc: CFDocument, id: string, groupId: string): boolean {
		return findNode(doc, id)?.groupPath.includes(groupId) === true;
	}

	/** Drop selected, entered and hovered ids that are not in the stage's scene of `doc`. */
	function prune(doc: CFDocument): void {
		const kept = selection.filter((id) => inScene(doc, id, view.sceneId));
		if (kept.length !== selection.length) {
			selection = Object.freeze(kept);
			announce();
		}
		if (enteredGroupId !== null && !inScene(doc, enteredGroupId, view.sceneId)) enteredGroupId = null;
		if (hoverId !== null && !inScene(doc, hoverId, view.sceneId)) hoverId = null;
		// Undo, redo or another edit may remove the cropped node, lock it or drop its asset size.
		if (cropId !== null && !canCrop(doc, cropId)) exitCrop();
		// An edit that removes the edited text node discards the session; one that locks it commits it.
		if (textId !== null) {
			if (!inScene(doc, textId, view.sceneId) || textNodeOf(doc, textId) === undefined) exitText(false);
			else if (isLockedInDocument(doc, textId)) exitText(true);
		}
	}

	// ------------------------------------------------------------- drawing

	/**
	 * A stroked overlay shape: a wider {@link OVERLAY_HALO} copy under the
	 * {@link OVERLAY_STROKE} one, so it reads on light and dark scenes alike.
	 * `attrs` (data attributes included) go on the coloured element only.
	 */
	function stroked<K extends 'polygon' | 'line'>(
		name: K,
		geometry: Record<string, string | number>,
		width: number,
		attrs: Record<string, string | number> = {},
		colour: string = OVERLAY_STROKE
	): SVGElement[] {
		const halo = svg(name, { ...geometry, fill: 'none', stroke: OVERLAY_HALO, 'stroke-width': width + HALO_EXTRA_PX, 'stroke-linejoin': 'round', 'data-cf-halo': '' });
		const line = svg(name, { ...geometry, fill: 'none', stroke: colour, 'stroke-width': width, ...attrs });
		return [halo, line];
	}

	function render(): void {
		if (destroyed) return;
		if (!view.enabled) {
			overlay.style.display = 'none';
			return;
		}
		overlay.style.display = '';
		const scale = view.displayScale;
		const doc = store.get();
		const placed = placeSceneById(doc, view.sceneId, view.localMs, { measurer: config.measurer });
		const toScreen = (p: Point): Point => ({ x: p.x * scale, y: p.y * scale });

		hoverLayer.replaceChildren();
		const hovered = hoverId !== null && !selection.includes(hoverId) && !drag ? placed.get(hoverId) : undefined;
		const hoverCorners = hovered ? worldCorners(hovered) : null;
		if (hoverCorners) {
			hoverLayer.append(...stroked('polygon', { points: points(hoverCorners.map(toScreen)) }, 1, { 'data-cf-hover': hovered!.node.id }));
		}

		outlineLayer.replaceChildren();
		handleLayer.replaceChildren();
		const members: PlacedNode[] = [];
		for (const id of selection) {
			const item = placed.get(id);
			if (item) members.push(item);
		}
		const boxes: OrientedBox[] = [];
		for (const item of members) {
			const box = nodeBox(item);
			if (!box) continue;
			// In crop mode the crop overlay draws the node's frame instead; the text box outlines itself.
			if (item.node.id === cropId || item.node.id === textId) continue;
			boxes.push(box);
			outlineLayer.append(...stroked('polygon', { points: points(box.corners.map(toScreen)) }, 1.5, { 'data-cf-outline': item.node.id }));
		}
		const box = boxOfBoxes(boxes);
		const showHandles = box !== null && members.some((item) => !item.locked) && drag?.mode !== 'marquee' && tool === 'select' && textId === null;
		if (box && boxes.length > 1) {
			outlineLayer.append(...stroked('polygon', { points: points(box.corners.map(toScreen)) }, 1, { 'stroke-dasharray': '4 3', 'data-cf-box': '' }));
		}
		if (box && showHandles) drawHandles(box, toScreen);
		drawCrop(doc, placed, toScreen);
		if (textEditor !== null && textId !== null) {
			const item = placed.get(textId);
			if (item && item.node.type === 'text') textEditor.place(item.node, item.worldMatrix, scale);
		}
		drawGuides(drag?.started ? drag.snapResult : null, scale);

		if (drag?.mode === 'marquee' && drag.marquee) {
			const r = normalizeRect(drag.marquee);
			for (const element of [marqueeHalo, marqueeRect]) {
				element.setAttribute('x', String(r.x * scale));
				element.setAttribute('y', String(r.y * scale));
				element.setAttribute('width', String(r.width * scale));
				element.setAttribute('height', String(r.height * scale));
			}
			marqueeLayer.style.display = '';
		} else {
			marqueeLayer.style.display = 'none';
		}

		// Mask brush overlay (scene-space strokes rendered in screen px).
		maskLayer.replaceChildren();
		if (maskStrokes.length > 0) {
			const scene = findScene(doc, view.sceneId)?.scene;
			const sw = (scene?.width ?? doc.width) * scale;
			const sh = (scene?.height ?? doc.height) * scale;
			const maskEl = svg('mask', { id: maskOverlayId, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: sw, height: sh });
			maskEl.append(svg('rect', { x: 0, y: 0, width: sw, height: sh, fill: '#000000' }));
			for (const stroke of maskStrokes) {
				const d = strokeToSvgPath(stroke, scale);
				if (!d) continue;
				maskEl.append(
					svg('path', {
						d,
						fill: 'none',
						stroke: stroke.mode === 'paint' ? '#ffffff' : '#000000',
						'stroke-width': Math.max(1, stroke.radius * 2 * scale),
						'stroke-linecap': 'round',
						'stroke-linejoin': 'round'
					})
				);
			}
			maskLayer.append(
				maskEl,
				svg('rect', {
					x: 0,
					y: 0,
					width: sw,
					height: sh,
					fill: maskStyle === 'binary' ? 'rgba(239, 68, 68, 0.5)' : 'rgba(239, 68, 68, 0.38)',
					mask: `url(#${maskOverlayId})`,
					'data-cf-mask-fill': ''
				})
			);
		}

		// Region selection overlay.
		regionLayer.replaceChildren();
		if (regionRect && (regionRect.width > 0 || regionRect.height > 0)) {
			const rx = regionRect.x * scale;
			const ry = regionRect.y * scale;
			const rw = regionRect.width * scale;
			const rh = regionRect.height * scale;
			regionLayer.append(
				svg('rect', {
					x: rx,
					y: ry,
					width: rw,
					height: rh,
					fill: 'rgba(239, 68, 68, 0.16)',
					stroke: '#ffffff',
					'stroke-width': 3
				}),
				svg('rect', {
					x: rx,
					y: ry,
					width: rw,
					height: rh,
					fill: 'none',
					stroke: '#ef4444',
					'stroke-width': 1.5,
					'stroke-dasharray': '6 4',
					'data-cf-region': ''
				})
			);
		}
	}

	/**
	 * The part of the overlay the user can see, overlay CSS px: the browser
	 * window cut by every ancestor of the viewport that clips its overflow
	 * (a host stage with `overflow: hidden` or a scroller). `null` when empty.
	 */
	function visibleArea(): Rect | null {
		const origin = viewport.getBoundingClientRect();
		const ox = origin.left + viewport.clientLeft;
		const oy = origin.top + viewport.clientTop;
		let left = 0;
		let top = 0;
		let right = window.innerWidth;
		let bottom = window.innerHeight;
		for (let element = viewport.parentElement; element; element = element.parentElement) {
			const style = getComputedStyle(element);
			const clipsX = style.overflowX !== 'visible';
			const clipsY = style.overflowY !== 'visible';
			if (!clipsX && !clipsY) continue;
			const r = element.getBoundingClientRect();
			const l = r.left + element.clientLeft;
			const t = r.top + element.clientTop;
			if (clipsX) {
				left = Math.max(left, l);
				right = Math.min(right, l + element.clientWidth);
			}
			if (clipsY) {
				top = Math.max(top, t);
				bottom = Math.min(bottom, t + element.clientHeight);
			}
		}
		if (!(right > left && bottom > top)) return null;
		return { x: left - ox, y: top - oy, width: right - left, height: bottom - top };
	}

	/**
	 * Where to draw the scale handle of corner `corner` (screen point), seen
	 * from `anchor` (the opposite corner): the corner itself when it is in
	 * view, else the point of the diagonal nearest to it that is (a zoomed-in
	 * or full-bleed image's corners lie outside the stage's clip, and a handle
	 * there could not be grabbed). Dragging that point scales the image so it
	 * follows the pointer (see `updateDrag`).
	 */
	function reachableCorner(corner: Point, anchor: Point, area: Rect | null): Point {
		if (area === null) return corner;
		const margin = HANDLE_PX;
		const x0 = area.x + margin;
		const y0 = area.y + margin;
		const x1 = area.x + area.width - margin;
		const y1 = area.y + area.height - margin;
		if (!(x1 > x0 && y1 > y0)) return corner;
		if (corner.x >= x0 && corner.x <= x1 && corner.y >= y0 && corner.y <= y1) return corner;
		// Clip the segment anchor -> corner (t from 0 to 1) to the area (Liang-Barsky).
		const dx = corner.x - anchor.x;
		const dy = corner.y - anchor.y;
		let lo = 0;
		let hi = 1;
		for (const [p, q] of [
			[-dx, anchor.x - x0],
			[dx, x1 - anchor.x],
			[-dy, anchor.y - y0],
			[dy, y1 - anchor.y]
		] as const) {
			if (p === 0) {
				if (q < 0) return corner;
				continue;
			}
			const r = q / p;
			if (p < 0) lo = Math.max(lo, r);
			else hi = Math.min(hi, r);
		}
		if (!(hi >= lo) || hi < MIN_GRIP_FRACTION) return corner;
		return { x: anchor.x + dx * hi, y: anchor.y + dy * hi };
	}

	/**
	 * Crop mode (CF-203): the whole source extent outlined (dashed), its part
	 * outside the window (where the cropped region is drawn: the node's frame,
	 * or the letterboxed rect for `contain`) dimmed by a two-colour hatch (no
	 * image pixels: the renderer draws only the cropped region), the frame
	 * outline and four corner scale handles on the extent, brought along its
	 * diagonals into view when a corner is out of it. Cleared outside crop mode.
	 */
	function drawCrop(doc: CFDocument, placed: Map<string, PlacedNode>, toScreen: (p: Point) => Point): void {
		cropLayer.replaceChildren();
		cropHandleAt.clear();
		const current = cropView(doc, placed);
		if (!current) return;
		const { item, frame, extent } = current;
		const corners = (r: Rect): Point[] => CROP_CORNERS.map((corner) => toScreen(mapPoint(item.worldMatrix, rectCorner(r, corner))));
		const outer = corners(extent);
		const box = corners({ x: 0, y: 0, width: frame.width, height: frame.height });
		const shown = corners(cropLayout(frame).window);
		const ring = (list: Point[]): string => `M${list.map((p) => `${p.x},${p.y}`).join('L')}Z`;
		const shade = svg('path', { d: `${ring(outer)}${ring(shown)}`, 'fill-rule': 'evenodd', fill: `url(#${shadeId})`, 'data-cf-crop-shade': item.node.id });
		cropLayer.append(
			shade,
			...stroked('polygon', { points: points(outer) }, 1, { 'stroke-dasharray': '4 3', 'data-cf-crop-extent': item.node.id }),
			...stroked('polygon', { points: points(box) }, 1.5, { 'data-cf-crop-frame': item.node.id })
		);
		const center = { x: (outer[0]!.x + outer[2]!.x) / 2, y: (outer[0]!.y + outer[2]!.y) / 2 };
		const area = visibleArea();
		CROP_CORNERS.forEach((corner, index) => {
			const c = outer[index]!;
			let p = reachableCorner(c, outer[(index + 2) % 4]!, area);
			const grabbed = drag?.started && drag.crop?.corner === corner ? drag.crop : null;
			if (grabbed?.grip) {
				// The handle being dragged stays on the same point of the image (under the pointer).
				const start = cropLayout(grabbed.frame).extent;
				if (start.width > 0 && start.height > 0) {
					const u = { x: (grabbed.grip.x - start.x) / start.width, y: (grabbed.grip.y - start.y) / start.height };
					p = toScreen(mapPoint(item.worldMatrix, { x: extent.x + u.x * extent.width, y: extent.y + u.y * extent.height }));
				}
			}
			cropHandleAt.set(corner, p);
			const square = svg('rect', {
				x: p.x - HANDLE_PX / 2,
				y: p.y - HANDLE_PX / 2,
				width: HANDLE_PX,
				height: HANDLE_PX,
				fill: OVERLAY_HALO,
				stroke: OVERLAY_STROKE,
				'stroke-width': 1.5,
				[CROP_HANDLE_ATTR]: corner
			});
			square.style.pointerEvents = 'all';
			const angle = (Math.atan2(c.y - center.y, c.x - center.x) * 180) / Math.PI;
			square.style.cursor = resizeCursor(Number.isFinite(angle) ? angle : handleAngle(corner));
			cropLayer.append(square);
		});
	}

	/** Smart-guide lines and equal-spacing markers of the drag in progress (cleared when `result` is `null`). */
	function drawGuides(result: SnapResult | null, scale: number): void {
		guideLayer.replaceChildren();
		if (result === null) return;
		const line = (axis: 'x' | 'y', position: number, from: number, to: number): Record<string, number> =>
			axis === 'x'
				? { x1: position * scale, y1: from * scale, x2: position * scale, y2: to * scale }
				: { x1: from * scale, y1: position * scale, x2: to * scale, y2: position * scale };
		for (const guide of result.guides) {
			guideLayer.append(...stroked('line', line(guide.axis, guide.position, guide.from, guide.to), 1, { 'data-cf-guide': guide.axis }, GUIDE_STROKE));
		}
		const tick = SPACING_TICK_PX / 2 / (scale || 1);
		for (const hint of result.spacing) {
			// Along the gap axis: the gap itself; across it: a tick at each end.
			const cross = hint.axis === 'x' ? 'y' : 'x';
			for (const seg of hint.segments) {
				guideLayer.append(...stroked('line', line(cross, seg.at, seg.from, seg.to), 1, { 'data-cf-spacing': hint.axis }, GUIDE_STROKE));
				for (const end of [seg.from, seg.to]) guideLayer.append(...stroked('line', line(hint.axis, end, seg.at - tick, seg.at + tick), 1, { 'data-cf-spacing-tick': hint.axis }, GUIDE_STROKE));
			}
		}
	}

	function drawHandles(box: OrientedBox, toScreen: (p: Point) => Point): void {
		const [nw, ne, , sw] = box.corners.map(toScreen) as [Point, Point, Point, Point];
		const width = Math.hypot(ne.x - nw.x, ne.y - nw.y);
		const height = Math.hypot(sw.x - nw.x, sw.y - nw.y);
		const small = width < MIN_EDGE_HANDLES_PX || height < MIN_EDGE_HANDLES_PX;
		const center = toScreen(box.center);
		const top = toScreen(handlePoint(box, 'n'));
		const bottom = toScreen(handlePoint(box, 's'));
		let up = { x: top.x - bottom.x, y: top.y - bottom.y };
		let length = Math.hypot(up.x, up.y);
		if (length === 0) {
			// Flat box: perpendicular of the top edge, pointing up on screen.
			up = { x: ne.y - nw.y, y: -(ne.x - nw.x) };
			if (up.y > 0) up = { x: -up.x, y: -up.y };
			length = Math.hypot(up.x, up.y) || 1;
		}
		const rotate = { x: top.x + (up.x / length) * ROTATE_OFFSET_PX, y: top.y + (up.y / length) * ROTATE_OFFSET_PX };
		handleLayer.append(...stroked('line', { x1: top.x, y1: top.y, x2: rotate.x, y2: rotate.y }, 1));
		const knob = svg('circle', { cx: rotate.x, cy: rotate.y, r: HANDLE_PX / 2 + 1, fill: OVERLAY_HALO, stroke: OVERLAY_STROKE, 'stroke-width': 1.5, [HANDLE_ATTR]: 'rotate' });
		knob.style.pointerEvents = 'all';
		knob.style.cursor = drag?.kind === 'rotate' ? 'grabbing' : 'grab';
		handleLayer.append(knob);
		for (const handle of RESIZE_HANDLES) {
			if (small && handle.length === 1) continue;
			const p = toScreen(handlePoint(box, handle));
			const square = svg('rect', {
				x: p.x - HANDLE_PX / 2,
				y: p.y - HANDLE_PX / 2,
				width: HANDLE_PX,
				height: HANDLE_PX,
				fill: OVERLAY_HALO,
				stroke: OVERLAY_STROKE,
				'stroke-width': 1.5,
				[HANDLE_ATTR]: handle
			});
			square.style.pointerEvents = 'all';
			const angle = (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI;
			square.style.cursor = resizeCursor(Number.isFinite(angle) ? angle : handleAngle(handle));
			handleLayer.append(square);
		}
	}

	function handleAngle(handle: ResizeHandle): number {
		const dir = handleDirection(handle);
		return (Math.atan2(dir.y, dir.x) * 180) / Math.PI;
	}

	// -------------------------------------------------------------- view sync

	/** Re-read the view; returns false when interaction is disabled. */
	function syncView(): boolean {
		const next = getView();
		const sceneChanged = next.sceneId !== view.sceneId;
		view = next;
		if (sceneChanged) {
			endDrag(true);
			enteredGroupId = null;
			hoverId = null;
			select([]);
		}
		if (!view.enabled) {
			endDrag(true);
			exitCrop();
			exitText(true);
			hoverId = null;
		}
		return view.enabled;
	}

	function scenePoint(e: { clientX: number; clientY: number }): Point {
		const rect = viewport.getBoundingClientRect();
		const scale = view.displayScale || 1;
		return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale };
	}

	// ----------------------------------------------------------------- drags

	function endDrag(cancel: boolean): boolean {
		const current = drag;
		if (!current) return false;
		drag = null;
		let failed = false;
		try {
			if (current.gesture?.active) {
				if (cancel) current.gesture.cancel();
				else {
					const entry = current.gesture.commit();
					if (entry && config.onCommit) config.onCommit(entry);
				}
			}
		} catch (error) {
			// A store subscriber (or the commit callback) threw: the gesture has still ended, so finish
			// the drag, redraw and publish `gesture: null` before rethrowing.
			failed = true;
			throw error;
		} finally {
			if (cancel && current.mode === 'marquee') select(current.base);
			if (current.mode === 'mask-paint') {
				if (cancel && activeMaskPoints) maskStrokes.pop();
				activeMaskPoints = null;
			}
			if (current.mode === 'region-select') {
				if (cancel || (regionRect && regionRect.width < 1 && regionRect.height < 1)) {
					regionRect = null;
				}
			}
			if (!cancel && !current.started && current.clickSelect !== null) select([current.clickSelect]);
			if (current.mode === 'pan') viewport.style.cursor = tool === 'pan' ? 'grab' : '';
			if (current.mode === 'crop-pan' || current.mode === 'crop-scale') viewport.style.cursor = '';
			try {
				if (viewport.hasPointerCapture(current.pointerId)) viewport.releasePointerCapture(current.pointerId);
			} catch {
				// Synthetic or already released pointers have no capture to release.
			}
			if (failed) {
				render();
				publish();
			}
		}
		return true;
	}

	function beginDrag(e: PointerEvent, partial: Pick<Drag, 'mode' | 'handle'> & Partial<Drag>): void {
		const point = scenePoint(e);
		drag = {
			pointerId: e.pointerId,
			startClient: { x: e.clientX, y: e.clientY },
			startScene: point,
			startDoc: store.get(),
			sceneId: view.sceneId,
			localMs: view.localMs,
			ids: selection,
			started: false,
			gesture: null,
			crop: null,
			targets: null,
			snapResult: null,
			kind: null,
			base: [],
			marquee: null,
			clickSelect: null,
			scroller: null,
			startScroll: { x: 0, y: 0 },
			...partial
		};
		try {
			viewport.setPointerCapture(e.pointerId);
		} catch {
			// Synthetic events (tests) may carry an inactive pointer id: no capture, the drag still works.
		}
	}

	function startGesture(current: Drag, e: PointerEvent): boolean {
		if (current.mode === 'crop-pan' || current.mode === 'crop-scale') {
			const crop = current.crop;
			if (crop === null) return false;
			current.kind = current.mode;
			try {
				current.gesture = store.beginGesture(CROP_LABEL, { target: cropHistoryTarget(crop.id) });
			} catch (error) {
				if (error instanceof StoreError) return false;
				throw error;
			}
			return true;
		}
		if (current.mode !== 'transform') {
			current.kind = current.mode;
			return true;
		}
		const editable = editableSelection(current.startDoc, current.ids);
		if (editable.length === 0) return false;
		current.kind = transformKind(current.handle, modifiersOf(e), editable.length);
		try {
			current.gesture = store.beginGesture(TRANSFORM_LABEL, { target: selectionKey(current.ids) });
		} catch (error) {
			if (error instanceof StoreError) return false;
			throw error;
		}
		ensureTargets(current);
		return true;
	}

	/** Collect the smart-guide targets of a move or resize drag once (built-in guides only, while snapping is on). */
	function ensureTargets(current: Drag): void {
		if (current.targets !== null || !snapping || tuning.snap || current.handle === 'rotate') return;
		current.targets = collectSnapTargets(current.startDoc, current.sceneId, current.localMs, current.ids, { measurer: config.measurer });
	}

	/** The snap hook of one pointer move: none while snapping is off, the host's, or smart guides recording what to draw. */
	function snapHookFor(current: Drag): SnapHook | undefined {
		if (!snapping) return undefined;
		if (tuning.snap) return tuning.snap;
		ensureTargets(current);
		const targets = current.targets;
		if (targets === null) return undefined;
		return createSnapHook(targets, view.displayScale, (result) => {
			current.snapResult = result;
		});
	}

	function updateDrag(current: Drag, e: PointerEvent): void {
		const point = scenePoint(e);
		if (current.mode === 'pan') {
			if (current.scroller) {
				current.scroller.scrollLeft = current.startScroll.x - (e.clientX - current.startClient.x);
				current.scroller.scrollTop = current.startScroll.y - (e.clientY - current.startClient.y);
			}
			return;
		}
		if (current.mode === 'mask-paint') {
			if (activeMaskPoints) activeMaskPoints.push(point);
			return;
		}
		if (current.mode === 'region-select') {
			regionRect = Object.freeze(
				normalizeRect({
					x: current.startScene.x,
					y: current.startScene.y,
					width: point.x - current.startScene.x,
					height: point.y - current.startScene.y
				})
			);
			return;
		}
		if (current.mode === 'marquee') {
			current.marquee = { x: current.startScene.x, y: current.startScene.y, width: point.x - current.startScene.x, height: point.y - current.startScene.y };
			const hits = marqueeHits(store.get(), current.sceneId, current.localMs, normalizeRect(current.marquee), { measurer: config.measurer, enteredGroupId });
			select([...current.base, ...hits]);
			return;
		}
		const gesture = current.gesture;
		if (!gesture?.active) {
			// The document was replaced under the drag: drop it and restore cursor/capture.
			endDrag(true);
			return;
		}
		if (current.crop !== null) {
			// Crop drags never snap. Pointer travel in node-local px of the node as it was when the drag started.
			const { id, frame, matrix, corner } = current.crop;
			const from = unmapPoint(matrix, current.startScene);
			const to = unmapPoint(matrix, point);
			if (from === null || to === null) return;
			const delta = { x: to.x - from.x, y: to.y - from.y };
			const startExtent = cropLayout(frame).extent;
			let result;
			if (corner === null) result = panCrop(frame, delta);
			else {
				const grabbed = rectCorner(startExtent, corner);
				const fromCenter = e.altKey;
				// The handle may sit inside the diagonal (its corner out of view): scale so that the
				// grabbed point, not the corner, follows the pointer.
				const anchor = fromCenter
					? { x: startExtent.x + startExtent.width / 2, y: startExtent.y + startExtent.height / 2 }
					: rectCorner(startExtent, OPPOSITE_CORNER[corner]);
				const grip = current.crop.grip ?? grabbed;
				const d = { x: grabbed.x - anchor.x, y: grabbed.y - anchor.y };
				const length2 = d.x * d.x + d.y * d.y;
				const along = length2 > 0 ? ((grip.x - anchor.x) * d.x + (grip.y - anchor.y) * d.y) / length2 : 1;
				const pointer =
					along >= MIN_GRIP_FRACTION
						? { x: anchor.x + (grip.x + delta.x - anchor.x) / along, y: anchor.y + (grip.y + delta.y - anchor.y) / along }
						: { x: grabbed.x + delta.x, y: grabbed.y + delta.y };
				result = scaleCrop(frame, corner, pointer, { fromCenter });
			}
			// An edit that leaves the picture where it started (a refused shrink, a pan against a clamp)
			// keeps the crop as it was, so it records nothing (not even an implicit crop made explicit).
			const same = sameCropRect(result.extent, startExtent);
			const next = same ? frame.crop : result.crop;
			gesture.update((draft) => writeCrop(draft as CFDocument, id, next, !same));
			return;
		}
		const modifiers = modifiersOf(e);
		current.kind = transformKind(current.handle, modifiers, editableSelection(current.startDoc, current.ids).length);
		current.snapResult = null;
		const result = computeTransform({
			doc: current.startDoc,
			sceneId: current.sceneId,
			localMs: current.localMs,
			ids: current.ids,
			handle: current.handle,
			start: current.startScene,
			current: point,
			modifiers,
			measurer: config.measurer,
			snap: snapHookFor(current)
		});
		gesture.update((draft) => applyTransformEdits(draft as CFDocument, current.startDoc, result.edits, current.localMs, { tidy: true }));
	}

	// --------------------------------------------------------------- events

	/** Whether an event comes from inside the inline text box (the browser handles it: caret, selection). */
	function inTextBox(e: Event): boolean {
		return textEditor !== null && e.target instanceof Node && textEditor.element.contains(e.target);
	}

	function onPointerDown(e: PointerEvent): void {
		if (destroyed || e.button !== 0 || drag || inTextBox(e)) return;
		if (!syncView()) return;
		// A press outside the text box ends inline editing (committing), then acts as a normal press.
		exitText(true);
		// A pointer press is not keyboard navigation: no focus ring (the press itself is prevented,
		// so without `focusVisible: false` the programmatic focus would show one).
		viewport.focus({ preventScroll: true, focusVisible: false });
		e.preventDefault();
		if (tool === 'pan') {
			const scroller = scrollableAncestor(viewport);
			beginDrag(e, { mode: 'pan', handle: 'move', scroller, startScroll: { x: scroller?.scrollLeft ?? 0, y: scroller?.scrollTop ?? 0 } });
			viewport.style.cursor = 'grabbing';
			return;
		}
		if (tool === 'mask-brush') {
			const point = scenePoint(e);
			activeMaskPoints = [point];
			maskStrokes.push({ mode: maskBrushMode, radius: maskBrushRadius, points: activeMaskPoints });
			beginDrag(e, { mode: 'mask-paint', handle: 'move', started: true, kind: 'mask-paint' });
			render();
			publish();
			return;
		}
		if (tool === 'region') {
			const point = scenePoint(e);
			regionRect = Object.freeze({ x: point.x, y: point.y, width: 0, height: 0 });
			beginDrag(e, { mode: 'region-select', handle: 'move', started: true, kind: 'region-select' });
			render();
			publish();
			return;
		}
		if (cropId !== null) {
			// Crop mode: a corner handle scales, the frame or the dimmed extent pans; a press anywhere else
			// leaves crop mode and then acts as a normal press (it may select another node).
			const cornerElement = e.target instanceof Element ? e.target.closest(`[${CROP_HANDLE_ATTR}]`) : null;
			const corner = cornerElement && viewport.contains(cornerElement) ? (cornerElement.getAttribute(CROP_HANDLE_ATTR) as CropCorner) : null;
			const point = scenePoint(e);
			if (corner !== null || onCropArea(point)) {
				const doc = store.get();
				const frame = cropFrameOf(doc, cropId);
				const item = placeSceneById(doc, view.sceneId, view.localMs, { measurer: config.measurer }).get(cropId);
				if (frame && item) {
					const shown = corner === null ? undefined : cropHandleAt.get(corner);
					const grip = shown === undefined ? null : unmapPoint(item.worldMatrix, { x: shown.x / (view.displayScale || 1), y: shown.y / (view.displayScale || 1) });
					beginDrag(e, { mode: corner === null ? 'crop-pan' : 'crop-scale', handle: 'move', crop: { id: cropId, frame, matrix: item.worldMatrix, corner, grip } });
					viewport.style.cursor = corner === null ? 'grabbing' : (cornerElement as SVGElement).style.cursor;
					render();
					publish();
					return;
				}
			}
			exitCrop();
		}
		const target = e.target instanceof Element ? e.target.closest(`[${HANDLE_ATTR}]`) : null;
		const handle = target && viewport.contains(target) ? (target.getAttribute(HANDLE_ATTR) as TransformHandle | null) : null;
		if (handle) {
			beginDrag(e, { mode: 'transform', handle });
			publish();
			return;
		}
		const doc = store.get();
		const point = scenePoint(e);
		const modifiers = modifiersOf(e);
		let hit = hitTest(doc, view.sceneId, view.localMs, point, { measurer: config.measurer, enteredGroupId, deep: modifiers.ctrl === true });
		if (enteredGroupId !== null && (hit === null || !isInsideGroup(doc, hit, enteredGroupId))) {
			enteredGroupId = null;
			if (hit !== null && !modifiers.ctrl) hit = hitTest(doc, view.sceneId, view.localMs, point, { measurer: config.measurer });
		}
		hoverId = null;
		if (hit !== null) {
			let clickSelect: string | null = null;
			if (modifiers.shift) {
				if (selection.includes(hit)) {
					select(selection.filter((id) => id !== hit));
					render();
					publish();
					return;
				}
				select([...selection, hit]);
			} else if (!selection.includes(hit)) {
				select([hit]);
			} else if (selection.length > 1) {
				clickSelect = hit;
			}
			beginDrag(e, { mode: 'transform', handle: 'move', clickSelect });
		} else {
			const base = modifiers.shift ? selection : [];
			if (!modifiers.shift) select([]);
			beginDrag(e, { mode: 'marquee', handle: 'move', base });
		}
		render();
		publish();
	}

	function onPointerMove(e: PointerEvent): void {
		if (destroyed || inTextBox(e)) return;
		const current = drag;
		if (!current) {
			if (tool === 'crop' && e.buttons === 0) {
				if (!syncView()) return;
				const over = onCropArea(scenePoint(e));
				viewport.style.cursor = over ? 'move' : '';
				return;
			}
			if (tool !== 'select' || e.buttons !== 0) return;
			if (!syncView()) return;
			const hit = hitTest(store.get(), view.sceneId, view.localMs, scenePoint(e), { measurer: config.measurer, enteredGroupId });
			if (hit !== hoverId) {
				hoverId = hit;
				render();
				publish();
			}
			return;
		}
		if (e.pointerId !== current.pointerId) return;
		if (!current.started) {
			if (Math.hypot(e.clientX - current.startClient.x, e.clientY - current.startClient.y) < threshold) return;
			if (!startGesture(current, e)) {
				endDrag(true);
				render();
				publish();
				return;
			}
			current.started = true;
			current.clickSelect = null;
		}
		updateDrag(current, e);
		render();
		publish();
	}

	function onPointerUp(e: PointerEvent): void {
		if (!drag || e.pointerId !== drag.pointerId) return;
		endDrag(false);
		render();
		publish();
	}

	function onPointerCancel(e: PointerEvent): void {
		if (!drag || e.pointerId !== drag.pointerId) return;
		endDrag(true);
		render();
		publish();
	}

	function onPointerLeave(): void {
		if (hoverId !== null && !drag) {
			hoverId = null;
			render();
			publish();
		}
	}

	function onDoubleClick(e: MouseEvent): void {
		if (destroyed || tool !== 'select' || drag || inTextBox(e)) return;
		if (!syncView()) return;
		const doc = store.get();
		const point = scenePoint(e);
		const hit = hitTest(doc, view.sceneId, view.localMs, point, { measurer: config.measurer, enteredGroupId });
		if (hit === null) return;
		const type = findNode(doc, hit)?.node.type;
		if (type === 'text') {
			// Double-click on a selected text node edits it, with the caret under the pointer. The press
			// of the double-click has already selected it (or, inside a group, the group: the group rule
			// below never sees a text hit, since hits stop at the group until it is entered).
			if (sameIds(selection, [hit]) && enterText(hit, { x: e.clientX, y: e.clientY })) {
				render();
				publish();
			}
			return;
		}
		if (type === 'image' || type === 'video') {
			// Double-click on a selected image or video enters crop mode (refused when it cannot be cropped).
			if (sameIds(selection, [hit]) && enterCrop(hit)) {
				render();
				publish();
			}
			return;
		}
		if (type !== 'group') return;
		enteredGroupId = hit;
		const child = hitTest(doc, view.sceneId, view.localMs, point, { measurer: config.measurer, enteredGroupId: hit });
		select(child !== null && isInsideGroup(doc, child, hit) ? [child] : []);
		render();
		publish();
	}

	viewport.addEventListener('pointerdown', onPointerDown);
	viewport.addEventListener('pointermove', onPointerMove);
	viewport.addEventListener('pointerup', onPointerUp);
	viewport.addEventListener('pointercancel', onPointerCancel);
	viewport.addEventListener('lostpointercapture', onPointerCancel);
	viewport.addEventListener('pointerleave', onPointerLeave);
	viewport.addEventListener('dblclick', onDoubleClick);
	// Crop handles follow the visible part of the stage: redraw when it scrolls or the window resizes.
	const onViewChanged = (): void => {
		if (!destroyed && cropId !== null && !drag) render();
	};
	window.addEventListener('scroll', onViewChanged, { capture: true, passive: true });
	window.addEventListener('resize', onViewChanged, { passive: true });

	// ------------------------------------------------------------ store sync

	const unsubscribe = store.subscribe((doc, _patches, source) => {
		if (destroyed) return;
		if (drag?.gesture && !drag.gesture.active && source === 'replace') endDrag(true);
		prune(doc);
		render();
		publish();
	});

	// ------------------------------------------------------------- keyboard

	function handleKeydown(event: KeyLike & { preventDefault?: () => void }): boolean {
		// While editing text, keys belong to the text box (it stops them itself); nothing here.
		if (destroyed || textId !== null) return false;
		const command = resolveKeyCommand(event, { nudge: tuning.nudge, bigNudge: tuning.bigNudge });
		if (command === null) return false;
		if (!syncView()) return false;
		const handled = run(command);
		if (handled) {
			event.preventDefault?.();
			render();
			publish();
		}
		return handled;
	}

	function execute(command: KeyCommand): boolean {
		if (destroyed || !syncView()) return false;
		// A toolbar command ends inline text editing first (committing it).
		exitText(true);
		const handled = run(command);
		if (handled) {
			render();
			publish();
		}
		return handled;
	}

	function run(command: KeyCommand): boolean {
		if (drag) {
			// During a drag only Escape does something; other shortcuts are swallowed so they cannot edit under it.
			if (command.type === 'escape') endDrag(true);
			return true;
		}
		const doc = store.get();
		if (cropId !== null) {
			// Crop mode: Enter and Escape leave it, arrows pan the image; any other command leaves it first.
			if (command.type === 'enter' || command.type === 'escape') return exitCrop();
			if (command.type === 'nudge') {
				try {
					nudgeCrop(store, view.sceneId, view.localMs, cropId, { x: command.dx, y: command.dy }, { measurer: config.measurer });
				} catch (error) {
					if (!(error instanceof StoreError && error.code === 'gesture_active')) throw error;
				}
				return true;
			}
			exitCrop();
		}
		try {
			switch (command.type) {
				case 'enter':
					if (selection.length !== 1) return false;
					// Enter on one text node edits it (all the text selected); on an image or video, crops it.
					if (textNodeOf(doc, selection[0]!) !== undefined) return enterText(selection[0]);
					return enterCrop(selection[0]);
				case 'escape':
					if (enteredGroupId !== null) {
						const group = enteredGroupId;
						enteredGroupId = null;
						select([group]);
						return true;
					}
					if (selection.length === 0) return false;
					select([]);
					return true;
				case 'delete':
					if (selection.length === 0) return false;
					removeSelection(store, selection);
					return true;
				case 'nudge':
					if (selection.length === 0) return false;
					nudgeSelection(store, view.sceneId, view.localMs, selection, { x: command.dx, y: command.dy }, { measurer: config.measurer });
					return true;
				case 'select-all':
					if (enteredGroupId !== null && !inScene(doc, enteredGroupId, view.sceneId)) enteredGroupId = null;
					select(selectableAtLevel(doc, view.sceneId, view.localMs, { measurer: config.measurer, enteredGroupId }));
					return true;
				case 'group': {
					if (selection.length === 0) return false;
					const id = groupSelection(store, selection, messages.groupName);
					if (id !== null) select([id]);
					return true;
				}
				case 'ungroup': {
					if (selection.length === 0) return false;
					const next = ungroupSelection(store, selection);
					if (next !== null) select(next);
					return true;
				}
				case 'duplicate': {
					if (selection.length === 0) return false;
					const copies = duplicateSelection(store, view.sceneId, view.localMs, selection);
					if (copies.length > 0) select(copies);
					return true;
				}
				case 'reorder':
					if (selection.length === 0) return false;
					reorderSelection(store, selection, command.direction);
					return true;
				case 'use-as-mask':
					if (selection.length === 0) return false;
					useSelectionAsMask(store, selection);
					return true;
				case 'release-mask':
					if (selection.length === 0) return false;
					releaseSelectionMask(store, selection);
					return true;
				case 'toggle-mask':
					if (selection.length === 0) return false;
					// The same action as the enabled button: "Use as mask" when it applies, else "Release mask".
					if (useSelectionAsMask(store, selection) === null) releaseSelectionMask(store, selection);
					return true;
			}
		} catch (error) {
			// Another gesture owns the store (for example a host drag): the shortcut does nothing.
			if (error instanceof StoreError && error.code === 'gesture_active') return true;
			throw error;
		}
	}

	// ------------------------------------------------------------------ API

	render();

	return {
		get selection() {
			return selection;
		},
		get enteredGroupId() {
			return enteredGroupId;
		},
		get tool() {
			return tool;
		},
		get snapping() {
			return snapping;
		},
		overlay,
		getState: () => state,
		setSelection(ids) {
			if (destroyed) return;
			syncView();
			select(ids);
			render();
			publish();
		},
		clearSelection() {
			if (destroyed) return;
			select([]);
			render();
			publish();
		},
		selectAll() {
			if (destroyed || !syncView()) return;
			select(selectableAtLevel(store.get(), view.sceneId, view.localMs, { measurer: config.measurer, enteredGroupId }));
			render();
			publish();
		},
		enterGroup(id) {
			if (destroyed) return;
			syncView();
			if (id === null) enteredGroupId = null;
			else {
				const doc = store.get();
				if (findNode(doc, id)?.node.type === 'group' && inScene(doc, id, view.sceneId)) enteredGroupId = id;
			}
			render();
			publish();
		},
		get cropTarget() {
			return cropId;
		},
		get textEditing() {
			return textId;
		},
		beginTextEdit(id) {
			if (destroyed || !syncView()) return false;
			const entered = enterText(id ?? (selection.length === 1 ? selection[0] : undefined));
			render();
			publish();
			return entered;
		},
		endTextEdit(options = {}) {
			if (destroyed) return false;
			const ended = exitText(options.commit !== false, true);
			render();
			publish();
			return ended;
		},
		setTextStyle(patch) {
			if (destroyed) return false;
			let applied: boolean;
			if (textEditor !== null) applied = textEditor.setTextStyle(patch);
			else {
				if (!syncView() || drag) return false;
				const entry = styleTextNodes(store, selection, patch);
				if (entry && config.onCommit) config.onCommit(entry);
				applied = entry !== null;
			}
			render();
			publish();
			return applied;
		},
		insertText(value) {
			if (destroyed || textEditor === null) return false;
			const applied = textEditor.insertText(value);
			if (applied) textEditor.focus();
			render();
			publish();
			return applied;
		},
		toggleTextStyle(which) {
			if (destroyed) return false;
			let applied: boolean;
			if (textEditor !== null) applied = textEditor.toggle(which);
			else {
				if (!syncView() || drag) return false;
				const entry = toggleTextNodes(store, selection, which);
				if (entry && config.onCommit) config.onCommit(entry);
				applied = entry !== null;
			}
			render();
			publish();
			return applied;
		},
		beginCrop(id) {
			if (destroyed || !syncView()) return false;
			const entered = enterCrop(id ?? (selection.length === 1 ? selection[0] : undefined));
			render();
			publish();
			return entered;
		},
		endCrop() {
			if (destroyed) return false;
			const ended = exitCrop();
			render();
			publish();
			return ended;
		},
		setTool(next) {
			if (destroyed || next === tool) return;
			if (next === 'crop') {
				if (syncView() && selection.length === 1) enterCrop(selection[0]);
				render();
				publish();
				return;
			}
			endDrag(true);
			exitCrop();
			exitText(true);
			tool = next;
			hoverId = null;
			viewport.style.cursor = next === 'pan' ? 'grab' : next === 'mask-brush' || next === 'region' ? 'crosshair' : '';
			render();
			publish();
		},
		setSnapping(on) {
			if (destroyed || on === snapping) return;
			snapping = on;
			if (drag) drag.snapResult = null;
			render();
			publish();
		},
		subscribe(fn) {
			const listener = { fn };
			listeners.add(listener);
			fn(state);
			return () => void listeners.delete(listener);
		},
		handleKeydown,
		execute,
		cancelGesture() {
			const had = endDrag(true);
			if (had) {
				render();
				publish();
			}
			return had;
		},
		refresh() {
			if (destroyed) return;
			syncView();
			prune(store.get());
			render();
			publish();
		},
		setMessages(next) {
			if (destroyed) return;
			messages = resolveInteractionMessages(next);
			if (ownsLabel) viewport.setAttribute('aria-label', messages.viewport);
		},
		destroy() {
			if (destroyed) return;
			endDrag(true);
			exitText(true);
			destroyed = true;
			unsubscribe();
			viewport.removeEventListener('pointerdown', onPointerDown);
			viewport.removeEventListener('pointermove', onPointerMove);
			viewport.removeEventListener('pointerup', onPointerUp);
			viewport.removeEventListener('pointercancel', onPointerCancel);
			viewport.removeEventListener('lostpointercapture', onPointerCancel);
			viewport.removeEventListener('pointerleave', onPointerLeave);
			viewport.removeEventListener('dblclick', onDoubleClick);
			window.removeEventListener('scroll', onViewChanged, { capture: true });
			window.removeEventListener('resize', onViewChanged);
			overlay.remove();
			live.remove();
			viewport.style.cursor = '';
			for (const undo of restore.reverse()) undo();
			listeners.clear();
		},
		setMaskBrushOptions(opts) {
			if (destroyed) return;
			if (opts.brushRadius !== undefined && Number.isFinite(opts.brushRadius) && opts.brushRadius > 0) {
				maskBrushRadius = opts.brushRadius;
			}
			if (opts.brushMode !== undefined) maskBrushMode = opts.brushMode;
			if (opts.maskStyle !== undefined) maskStyle = opts.maskStyle;
			render();
			publish();
		},
		clearMask() {
			if (destroyed) return;
			if (maskStrokes.length === 0) return;
			maskStrokes = [];
			activeMaskPoints = null;
			render();
			publish();
		},
		hasMask() {
			return strokesHavePaint(maskStrokes);
		},
		exportBinaryMaskPng(width, height) {
			const doc = store.get();
			const scene = findScene(doc, view.sceneId)?.scene;
			return renderBinaryMaskPng(maskStrokes, scene?.width ?? doc.width, scene?.height ?? doc.height, width, height);
		},
		exportSoftAnnotationOverlay(width, height) {
			const doc = store.get();
			const scene = findScene(doc, view.sceneId)?.scene;
			return renderSoftAnnotationOverlayPng(maskStrokes, regionRect, scene?.width ?? doc.width, scene?.height ?? doc.height, width, height);
		},
		getRegion() {
			return regionRect;
		},
		setRegion(rect) {
			if (destroyed) return;
			regionRect = rect ? Object.freeze({ x: rect.x, y: rect.y, width: Math.max(0, rect.width), height: Math.max(0, rect.height) }) : null;
			render();
			publish();
		},
		clearRegion() {
			if (destroyed || regionRect === null) return;
			regionRect = null;
			render();
			publish();
		}
	};
}
