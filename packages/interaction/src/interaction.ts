import { StoreError, findNode, findScene, type CFDocument, type DocumentStore, type Gesture, type HistoryEntry, type TextMeasurer } from '@canvasforge/core';
import {
	TRANSFORM_LABEL,
	duplicateSelection,
	editableSelection,
	groupSelection,
	nudgeSelection,
	removeSelection,
	reorderSelection,
	selectionKey,
	ungroupSelection
} from './commands.js';
import { placeSceneById, type PlacedNode, type Point } from './geometry.js';
import { hitTest, marqueeHits, normalizeRect, selectableAtLevel, worldCorners } from './hit-test.js';
import { resolveKeyCommand, type KeyCommand, type KeyLike } from './keyboard.js';
import { formatInteractionMessage, resolveInteractionMessages, type InteractionMessageOverrides, type InteractionMessages } from './messages.js';
import { RESIZE_HANDLES, boxOfBoxes, handleDirection, handlePoint, nodeBox, type OrientedBox, type ResizeHandle } from './selection-box.js';
import { collectSnapTargets, createSnapHook, type SnapResult, type SnapTargets } from './smart-guides.js';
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

/** Pointer tool. `select`: pick, marquee and transform. `pan`: dragging scrolls the nearest scrollable ancestor. */
export type InteractionTool = 'select' | 'pan';

/** The drag in progress, if any. */
export type InteractionGestureKind = 'move' | 'resize' | 'rotate' | 'skew' | 'marquee' | 'pan';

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
	/** Switch the pointer tool (cancels a drag in progress). */
	setTool(tool: InteractionTool): void;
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

const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const;

/** Cursor for a resize handle pointing (on screen) along `angleDeg` (y down). */
export function resizeCursor(angleDeg: number): (typeof RESIZE_CURSORS)[number] {
	const folded = ((angleDeg % 180) + 180) % 180;
	return RESIZE_CURSORS[Math.round(folded / 45) % 4]!;
}

interface Drag {
	pointerId: number;
	/** What the press grabbed. */
	mode: 'transform' | 'marquee' | 'pan';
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
	let drag: Drag | null = null;
	let destroyed = false;
	let view = getView();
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
	const handleLayer = svg('g', { 'data-cf': 'handles' });
	const marqueeHalo = svg('rect', { 'data-cf-halo': '', fill: 'none', stroke: OVERLAY_HALO, 'stroke-width': 1 + HALO_EXTRA_PX });
	const marqueeRect = svg('rect', { 'data-cf': 'marquee', fill: 'rgba(29,58,158,0.08)', stroke: OVERLAY_STROKE, 'stroke-width': 1, 'stroke-dasharray': '4 3' });
	const marqueeLayer = svg('g', { 'data-cf': 'marquee-layer' });
	marqueeLayer.append(marqueeHalo, marqueeRect);
	marqueeLayer.style.display = 'none';
	overlay.append(hoverLayer, outlineLayer, guideLayer, handleLayer, marqueeLayer);
	const live = document.createElement('div');
	live.setAttribute('role', 'status');
	live.setAttribute('aria-live', 'polite');
	live.setAttribute('data-cf-live', '');
	live.style.cssText = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;';
	viewport.append(overlay, live);

	// ---------------------------------------------------------------- state

	function snapshot(): InteractionState {
		return Object.freeze({ selection, enteredGroupId, tool, hoverId, gesture: drag?.started ? drag.kind : null, snapping });
	}
	let state = snapshot();

	function publish(): void {
		const next = snapshot();
		if (
			next.selection === state.selection &&
			next.enteredGroupId === state.enteredGroupId &&
			next.tool === state.tool &&
			next.hoverId === state.hoverId &&
			next.gesture === state.gesture &&
			next.snapping === state.snapping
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

	function announce(): void {
		const doc = store.get();
		let text: string;
		if (selection.length === 0) text = messages.selectionNone;
		else if (selection.length === 1) {
			const node = findNode(doc, selection[0]!)?.node;
			text = formatInteractionMessage(messages.selectionOne, { name: node?.name || (node ? messages.nodeTypes[node.type] : selection[0]!) });
		} else text = formatInteractionMessage(messages.selectionMany, { count: selection.length });
		if (tuning.announce !== false) live.textContent = text;
	}

	function select(ids: readonly string[]): void {
		const doc = store.get();
		const next = Object.freeze([...new Set(ids)].filter((id) => inScene(doc, id, view.sceneId)));
		if (sameIds(next, selection)) return;
		selection = next;
		announce();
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
		const placed = placeSceneById(store.get(), view.sceneId, view.localMs, { measurer: config.measurer });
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
			boxes.push(box);
			outlineLayer.append(...stroked('polygon', { points: points(box.corners.map(toScreen)) }, 1.5, { 'data-cf-outline': item.node.id }));
		}
		const box = boxOfBoxes(boxes);
		const showHandles = box !== null && members.some((item) => !item.locked) && drag?.mode !== 'marquee' && tool === 'select';
		if (box && boxes.length > 1) {
			outlineLayer.append(...stroked('polygon', { points: points(box.corners.map(toScreen)) }, 1, { 'stroke-dasharray': '4 3', 'data-cf-box': '' }));
		}
		if (box && showHandles) drawHandles(box, toScreen);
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
			if (!cancel && !current.started && current.clickSelect !== null) select([current.clickSelect]);
			if (current.mode === 'pan') viewport.style.cursor = tool === 'pan' ? 'grab' : '';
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
		if (current.mode === 'marquee') {
			current.marquee = { x: current.startScene.x, y: current.startScene.y, width: point.x - current.startScene.x, height: point.y - current.startScene.y };
			const hits = marqueeHits(store.get(), current.sceneId, current.localMs, normalizeRect(current.marquee), { measurer: config.measurer, enteredGroupId });
			select([...current.base, ...hits]);
			return;
		}
		const gesture = current.gesture;
		if (!gesture?.active) {
			// The document was replaced under the drag: drop it.
			drag = null;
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

	function onPointerDown(e: PointerEvent): void {
		if (destroyed || e.button !== 0 || drag) return;
		if (!syncView()) return;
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
		if (destroyed) return;
		const current = drag;
		if (!current) {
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
				drag = null;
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
		if (destroyed || tool !== 'select' || drag) return;
		if (!syncView()) return;
		const doc = store.get();
		const point = scenePoint(e);
		const hit = hitTest(doc, view.sceneId, view.localMs, point, { measurer: config.measurer, enteredGroupId });
		if (hit === null || findNode(doc, hit)?.node.type !== 'group') return;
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

	// ------------------------------------------------------------ store sync

	const unsubscribe = store.subscribe((doc, _patches, source) => {
		if (destroyed) return;
		if (drag?.gesture && !drag.gesture.active && source === 'replace') drag = null;
		prune(doc);
		render();
		publish();
	});

	// ------------------------------------------------------------- keyboard

	function handleKeydown(event: KeyLike & { preventDefault?: () => void }): boolean {
		if (destroyed) return false;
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
		try {
			switch (command.type) {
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
		setTool(next) {
			if (destroyed || next === tool) return;
			endDrag(true);
			tool = next;
			hoverId = null;
			viewport.style.cursor = next === 'pan' ? 'grab' : '';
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
			destroyed = true;
			unsubscribe();
			viewport.removeEventListener('pointerdown', onPointerDown);
			viewport.removeEventListener('pointermove', onPointerMove);
			viewport.removeEventListener('pointerup', onPointerUp);
			viewport.removeEventListener('pointercancel', onPointerCancel);
			viewport.removeEventListener('lostpointercapture', onPointerCancel);
			viewport.removeEventListener('pointerleave', onPointerLeave);
			viewport.removeEventListener('dblclick', onDoubleClick);
			overlay.remove();
			live.remove();
			viewport.style.cursor = '';
			for (const undo of restore.reverse()) undo();
			listeners.clear();
		}
	};
}
