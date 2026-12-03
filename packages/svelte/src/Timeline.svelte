<!--
@component
Timeline (CF-306): the tracks of the active scene under the stage. A time
ruler (zoom with Ctrl/Cmd+wheel or the buttons, scroll sideways) with a
playhead you drag to scrub (`role="slider"`), one row per element in layer
order (top-most first, group children indented) with its clip window as a
bar (drag it to move, drag an edge to trim; snapping to the playhead, scene
edges, other clip edges and keyframes, Shift for none) and its keyframes as
diamonds; open an element to list one row per animated property. Document
audio tracks follow, their clips draggable in time (or selected with Space and
moved with the arrows). On a touch screen a swipe over the tracks scrolls;
diamonds and selected clips drag.

Keyframes: click selects, Shift-click adds or removes, drag on an empty
part of a track draws a marquee, dragging a diamond moves the selection
(order kept, never onto another keyframe of the property), double-click or
Enter opens the easing editor (presets and a cubic-bezier curve). Every drag
or command is one undo step; Escape, a cancelled pointer or lost pointer
capture cancel a drag; locked elements are not edited.

Tree semantics: `role="tree"` with one tab stop (roving tabindex), rows are
virtualised (only the visible ones are in the DOM). Keys are described by
`timelineHelp`. Use it inside `<Studio>` or `<EditorProvider>` (or pass `editor`).
-->
<script lang="ts">
	import {
		cameraKeyframes,
		existingKeyframes,
		formatTimecode,
		keyframeKey,
		keyframesEasing,
		keyframesOf,
		timelineRows,
		type Easing,
		type Editor,
		type KeyframeProperty,
		type KeyframeRef,
		type TimelineDrag,
		type TimelineNodeRow,
		type TimelineRow
	} from '@canvasforge/editor';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import EasingEditor from './EasingEditor.svelte';
	import { useEditor } from './context.js';
	import { formatMessage, resolveMessages, type MessageOverrides } from './messages.js';

	interface Props {
		/** The editor; default the one from `useEditor()`. */
		editor?: Editor;
		/** Message overrides. */
		messages?: MessageOverrides;
		/** Heading level of the panel title (1-6). Default 3. */
		headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
		/** Whether the tracks are shown (bindable). Default `true`. */
		open?: boolean;
		/** Height of the tracks area in CSS px. Default 220. */
		height?: number;
	}

	let { editor: editorProp, messages, headingLevel = 3, open = $bindable(true), height = 220 }: Props = $props();
	const contextEditor = untrack(() => editorProp) === undefined ? useEditor() : undefined;
	const editor = $derived(editorProp ?? contextEditor!);

	const ROW_H = 28;
	const RULER_H = 26;
	const PAD = 12;
	const OVERSCAN = 6;
	const DRAG_PX = 3;
	const EDGE_PX = 6;
	const MAX_ZOOM = 64;
	/** Ctrl/Cmd+wheel zoom per px of wheel delta (a mouse notch of 100 px: about ×1.28; a trackpad pinch step of a few px: a few %). */
	const WHEEL_ZOOM = 0.0025;

	const m = $derived(resolveMessages(messages));
	const headingTag = $derived(`h${Math.min(6, Math.max(1, Math.round(headingLevel) || 3))}`);
	const uid = $props.id();
	const document = $derived($editor.document);
	const sceneId = $derived($editor.activeSceneId);
	const scene = $derived(document.scenes.find((item) => item.id === sceneId));
	const duration = $derived(scene?.durationMs ?? 0);
	const fps = $derived(document.fps);
	const playing = $derived($editor.playing);
	const localMs = $derived($editor.sceneLocalMs);
	const stageSelection = $derived(new Set($editor.selection));

	/** Node ids whose property rows are listed. */
	let expanded: ReadonlySet<string> = $state.raw(new Set());
	let previousRows: readonly TimelineRow[] = [];
	const rows = $derived.by(() => {
		const next = timelineRows(document, sceneId, expanded, previousRows);
		previousRows = next;
		return next;
	});
	const rowIndex = $derived(new Map(rows.map((row, index) => [row.id, index])));

	// Selection --------------------------------------------------------------

	let selectedRefs: readonly KeyframeRef[] = $state.raw([]);
	const liveRefs = $derived(existingKeyframes(document, sceneId, selectedRefs));
	const selectedKeys = $derived(new Set(liveRefs.map(keyframeKey)));
	/** `nodeId\0atMs` of every node-row diamond that holds a selected keyframe. */
	const selectedNodeTimes = $derived(new Set(liveRefs.map((ref) => `${ref.nodeId}\u0000${ref.atMs}`)));
	/** The node whose clip window is selected (keyboard: Space), or `null`. */
	let clipSelected: string | null = $state(null);
	/** The document audio clip selected (Space on an audio row, or a click on it), or `null`. */
	let audioSelected: { trackId: string; index: number } | null = $state.raw(null);
	/** The row with the tab stop. */
	let current: string | null = $state(null);
	const currentRow = $derived((current !== null ? rows[rowIndex.get(current) ?? -1] : undefined) ?? rows[0]);
	let status = $state('');
	/** Keyframes whose easing is being edited, or `null`. */
	let easingRefs: readonly KeyframeRef[] | null = $state.raw(null);
	/** Camera keyframe (scene ms) whose easing the editor edits (CF-309), or `null`. */
	let cameraEasingAt: number | null = $state(null);
	/** Camera keyframes of the active scene (CF-309): a row above the element rows when the scene has any. */
	const cameraFrames = $derived(scene ? cameraKeyframes(scene) : []);
	const cameraRowH = $derived(cameraFrames.length > 0 ? ROW_H : 0);
	/** Height of the sticky head (ruler, camera row). */
	const headH = $derived(RULER_H + cameraRowH);
	const cameraEasingValue = $derived(cameraEasingAt === null ? null : cameraFrames.find((frame) => frame.atMs === cameraEasingAt)?.easing);
	let easingKey = $state(0);
	const easingValue = $derived(easingRefs ? keyframesEasing(document, existingKeyframes(document, sceneId, easingRefs)) : null);

	$effect(() => {
		void sceneId;
		untrack(() => {
			selectedRefs = [];
			clipSelected = null;
			audioSelected = null;
			easingRefs = null;
			cameraEasingAt = null;
		});
	});

	// Layout -----------------------------------------------------------------

	let scroller: HTMLDivElement | undefined = $state();
	let tree: HTMLDivElement | undefined = $state();
	let canvasEl: HTMLDivElement | undefined = $state();
	let viewWidth = $state(0);
	let viewHeight = $state(0);
	let scrollTop = $state(0);
	let scrollLeft = $state(0);
	let zoom = $state(1);
	const narrow = $derived(viewWidth > 0 && viewWidth < 560);
	const nameW = $derived(narrow ? 112 : 180);
	const trackViewW = $derived(Math.max(80, viewWidth - nameW));
	const fitPx = $derived(duration > 0 ? Math.max(1e-4, (trackViewW - 2 * PAD) / duration) : 0.1);
	const pxPerMs = $derived(fitPx * zoom);
	const trackW = $derived(Math.max(trackViewW, duration * pxPerMs + 2 * PAD));
	const xOf = (ms: number): number => PAD + ms * pxPerMs;
	const msOf = (x: number): number => (x - PAD) / pxPerMs;

	const firstRow = $derived(Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN));
	const lastRow = $derived(Math.min(rows.length - 1, Math.ceil((scrollTop + Math.max(viewHeight, ROW_H * 4)) / ROW_H) + OVERSCAN));
	const visibleRows = $derived.by(() => {
		const out = rows.slice(firstRow, lastRow + 1).map((row, offset) => ({ row, index: firstRow + offset }));
		const index = currentRow ? (rowIndex.get(currentRow.id) ?? -1) : -1;
		if (index >= 0 && (index < firstRow || index > lastRow)) out.push({ row: rows[index]!, index });
		return out;
	});

	const ticks = $derived.by(() => {
		if (duration <= 0) return [];
		const steps = [1000 / fps, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000];
		const step = steps.find((value) => value * pxPerMs >= 64) ?? steps[steps.length - 1]!;
		const from = Math.max(0, Math.floor(msOf(scrollLeft) / step) * step);
		const to = Math.min(duration, msOf(scrollLeft + trackViewW + nameW) + step);
		const out: { ms: number; label: string }[] = [];
		for (let ms = from; ms <= to + 1e-6 && out.length < 400; ms += step) out.push({ ms, label: formatTimecode(ms, 'clock', fps) });
		return out;
	});

	onMount(() => {
		const el = scroller;
		if (!el) return;
		const onWheel = (event: WheelEvent): void => {
			if (!event.ctrlKey && !event.metaKey) return;
			event.preventDefault();
			// Proportional to the delta (lines and pages in px), so a trackpad pinch (many small deltas) zooms smoothly.
			const px = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1);
			const factor = Math.min(2, Math.max(0.5, Math.exp(-px * WHEEL_ZOOM)));
			if (factor === 1) return;
			const box = el.getBoundingClientRect();
			void zoomAround(factor, event.clientX - box.left - nameW);
		};
		el.addEventListener('wheel', onWheel, { passive: false });
		return () => el.removeEventListener('wheel', onWheel);
	});

	async function zoomAround(factor: number, viewX: number): Promise<void> {
		if (!scroller) return;
		const ms = msOf(scroller.scrollLeft + viewX);
		zoom = Math.min(MAX_ZOOM, Math.max(1, zoom * factor));
		await tick();
		scroller.scrollLeft = Math.max(0, xOf(ms) - viewX);
	}

	function zoomBy(factor: number): void {
		void zoomAround(factor, Math.min(trackViewW, Math.max(0, xOf(localMs) - (scroller?.scrollLeft ?? 0))));
	}

	// Names and labels ---------------------------------------------------------

	function capitalize(text: string): string {
		return text.charAt(0).toLocaleUpperCase() + text.slice(1);
	}

	function nodeName(node: TimelineNodeRow['node']): string {
		if (node.name) return node.name;
		if (node.type === 'shape') return m.elementKinds[node.shape];
		if (node.type === 'procedural') return m.proceduralPresets[node.preset] ?? capitalize(m.nodeTypes.procedural);
		if (node.type === 'model3d' && node.source.kind === 'primitive') return m.elementKinds[node.source.shape];
		return capitalize(m.nodeTypes[node.type]);
	}

	function propertyName(property: KeyframeProperty): string {
		return property.startsWith('filters.') ? m.keyframeProperties.blur : m.keyframeProperties[property as keyof typeof m.keyframeProperties];
	}

	const time = (ms: number): string => formatTimecode(ms, 'clock', fps);

	function rowName(row: TimelineRow): string {
		if (row.kind === 'audio') return row.track.name || row.track.id;
		if (row.kind === 'property') return propertyName(row.property);
		return nodeName(row.node);
	}

	function rowLabel(row: TimelineRow): string {
		const parts: string[] = [];
		if (row.kind === 'audio') {
			parts.push(formatMessage(m.timelineAudioRow, { name: rowName(row), count: row.clips.length }));
			const position = audioSelected?.trackId === row.track.id ? row.clips.findIndex((item) => item.index === audioSelected!.index) : -1;
			if (position >= 0) parts.push(formatMessage(m.timelineRowAudioClipSelected, { position: position + 1, time: formatTimecode(row.clips[position]!.clip.startMs, 'clock', fps) }));
			return parts.join(', ');
		}
		if (row.kind === 'property') {
			parts.push(formatMessage(m.timelinePropertyRow, { property: propertyName(row.property), name: nodeName(row.node) }));
			parts.push(formatMessage(m.timelineRowKeyframes, { count: row.keyframes.length }));
			const count = row.keyframes.filter((frame) => selectedKeys.has(keyframeKey({ nodeId: row.nodeId, property: row.property, atMs: frame.atMs }))).length;
			if (count > 0) parts.push(formatMessage(m.timelineRowSelected, { count }));
		} else {
			const type = row.node.type === 'shape' ? m.elementKinds[row.node.shape].toLocaleLowerCase() : m.nodeTypes[row.node.type];
			parts.push(formatMessage(m.timelineNodeRow, { name: nodeName(row.node), type, start: time(row.windowStartMs), end: time(row.windowEndMs) }));
			if (row.keyframeTimes.length > 0) parts.push(formatMessage(m.timelineRowKeyframes, { count: row.keyframeTimes.length }));
			for (const span of row.effects) parts.push(formatMessage(m.timelineEffect, { phase: m.effectPhases[span.phase], effect: m.effectPresets[span.preset], start: time(span.startMs), end: time(span.endMs) }));
			const count = liveRefs.filter((ref) => ref.nodeId === row.id).length;
			if (count > 0) parts.push(formatMessage(m.timelineRowSelected, { count }));
			if (clipSelected === row.id) parts.push(m.timelineRowClipSelected);
			if (row.visibleEndMs <= row.visibleStartMs) parts.push(m.timelineRowHiddenByGroup);
			else if (row.visibleStartMs !== row.windowStartMs || row.visibleEndMs !== row.windowEndMs) parts.push(formatMessage(m.timelineRowLimited, { start: time(row.visibleStartMs), end: time(row.visibleEndMs) }));
			if (row.hidden) parts.push(m.timelineRowHidden);
		}
		if (row.locked) parts.push(m.timelineRowLocked);
		return parts.join(', ');
	}

	function rowKey(id: string): string {
		return id.replace(/\u0000/gu, '|');
	}

	// Commands -----------------------------------------------------------------

	function run<T>(fn: () => T): T | undefined {
		try {
			return fn();
		} catch (error) {
			status = formatMessage(m.timelineEditFailed, { error: error instanceof Error ? error.message : String(error) });
			return undefined;
		}
	}

	/** Run a command that returns nothing; `false` (with the error in the status) when it threw. */
	/** Pointer capture; synthetic or already-released pointers throw, which is harmless here. */
	function capture(event: PointerEvent): void {
		try {
			(event.currentTarget as Element).setPointerCapture(event.pointerId);
		} catch {
			// not an active pointer
		}
	}

	function attempt(fn: () => void): boolean {
		try {
			fn();
			return true;
		} catch (error) {
			status = formatMessage(m.timelineEditFailed, { error: error instanceof Error ? error.message : String(error) });
			return false;
		}
	}

	function nodeIdOf(row: TimelineRow | undefined): string | null {
		if (!row || row.kind === 'audio') return null;
		return row.kind === 'node' ? row.id : row.nodeId;
	}

	function isLocked(row: TimelineRow | undefined): boolean {
		return row !== undefined && row.kind !== 'audio' && row.locked;
	}

	function lockedStatus(row: TimelineRow): void {
		status = formatMessage(m.timelineLockedRow, { name: row.kind === 'property' ? nodeName(row.node) : rowName(row) });
	}

	/** Every keyframe of a row (a node row: all its properties). */
	function rowRefs(row: TimelineRow, at?: (atMs: number) => boolean): KeyframeRef[] {
		const out: KeyframeRef[] = [];
		if (row.kind === 'property') {
			for (const frame of row.keyframes) if (!at || at(frame.atMs)) out.push({ nodeId: row.nodeId, property: row.property, atMs: frame.atMs });
		} else if (row.kind === 'node') {
			for (const property of row.properties) for (const frame of keyframesOf(row.node, property)) if (!at || at(frame.atMs)) out.push({ nodeId: row.id, property, atMs: frame.atMs });
		}
		return out;
	}

	function selectRefs(refs: readonly KeyframeRef[], add: boolean): void {
		if (!add) {
			selectedRefs = refs;
			return;
		}
		const keys = new Set(liveRefs.map(keyframeKey));
		selectedRefs = [...liveRefs, ...refs.filter((ref) => !keys.has(keyframeKey(ref)))];
	}

	function toggleRefs(refs: readonly KeyframeRef[]): void {
		const keys = new Set(refs.map(keyframeKey));
		const allIn = refs.every((ref) => selectedKeys.has(keyframeKey(ref)));
		selectedRefs = allIn ? liveRefs.filter((ref) => !keys.has(keyframeKey(ref))) : [...liveRefs, ...refs.filter((ref) => !selectedKeys.has(keyframeKey(ref)))];
	}

	/** Whether the selected keyframes include some of `row` (then the arrows, Home, End and Enter act on them). */
	function rowHoldsSelection(row: TimelineRow): boolean {
		if (row.kind === 'node') return liveRefs.some((ref) => ref.nodeId === row.id);
		if (row.kind === 'property') return liveRefs.some((ref) => ref.nodeId === row.nodeId && ref.property === row.property);
		return false;
	}

	function audioStatus(row: TimelineRow, trackId: string, index: number): void {
		const clip = editor.getState().document.audioTracks.find((track) => track.id === trackId)?.clips[index];
		if (clip) status = formatMessage(m.timelineAudioMoved, { name: rowName(row), time: formatTimecode(clip.startMs, 'clock', fps) });
	}

	/** Space on an audio row: select its next clip in this scene (after the last one: none). */
	function cycleAudioClip(row: TimelineRow): void {
		if (row.kind !== 'audio') return;
		if (row.clips.length === 0) {
			audioSelected = null;
			status = formatMessage(m.timelineAudioNoClips, { name: rowName(row) });
			return;
		}
		const at = audioSelected?.trackId === row.track.id ? row.clips.findIndex((item) => item.index === audioSelected!.index) : -1;
		const next = row.clips[at + 1];
		audioSelected = next ? { trackId: row.track.id, index: next.index } : null;
		if (next) status = formatMessage(m.timelineAudioClipSelected, { name: rowName(row), position: at + 2, count: row.clips.length, time: formatTimecode(next.clip.startMs, 'clock', fps) });
	}

	function nudgeAudio(row: TimelineRow, frames: number): void {
		if (!audioSelected || playing) return;
		const { trackId, index } = audioSelected;
		if (run(() => editor.timeline.nudgeAudioClip(trackId, index, frames)) === undefined) return;
		audioStatus(row, trackId, index);
	}

	function announceSelection(): void {
		status = formatMessage(m.timelineSelectedKeyframes, { count: selectedRefs.length });
	}

	function nudgeSelection(frames: number): void {
		const plan = run(() => editor.timeline.nudgeKeyframes(liveRefs, frames));
		if (!plan) return;
		selectedRefs = plan.refs;
		if (plan.refs.length > 0) status = formatMessage(m.timelineMoved, { count: plan.refs.length, time: time(Math.min(...plan.refs.map((ref) => ref.atMs))) });
	}

	function toEdge(edge: 'start' | 'end'): void {
		const plan = run(() => editor.timeline.moveKeyframesToEdge(liveRefs, edge));
		if (!plan) return;
		selectedRefs = plan.refs;
		if (plan.refs.length > 0) status = formatMessage(m.timelineMoved, { count: plan.refs.length, time: time(Math.min(...plan.refs.map((ref) => ref.atMs))) });
	}

	function deleteSelection(): void {
		if (liveRefs.length === 0) {
			status = m.timelineNoKeyframes;
			return;
		}
		const count = liveRefs.length;
		if (!attempt(() => void editor.timeline.deleteKeyframes(liveRefs))) return;
		selectedRefs = [];
		status = formatMessage(m.timelineDeleted, { count });
	}

	function addKeyframe(row: TimelineRow | undefined): void {
		if (!row || row.kind !== 'property' || playing) return;
		if (row.locked) return lockedStatus(row);
		const ref = run(() => editor.timeline.addKeyframe(row.nodeId, row.property));
		if (!ref) return;
		selectedRefs = [ref];
		status = formatMessage(m.timelineAdded, { time: time(ref.atMs) });
	}

	function copySelection(): void {
		if (liveRefs.length === 0) {
			status = m.timelineNoKeyframes;
			return;
		}
		const count = run(() => editor.timeline.copyKeyframes(liveRefs)) ?? 0;
		status = formatMessage(m.timelineCopied, { count });
	}

	function paste(row: TimelineRow | undefined): void {
		const nodeId = nodeIdOf(row);
		if (!row || nodeId === null || playing) return;
		if (!editor.timeline.clipboard) {
			status = m.timelinePasteEmpty;
			return;
		}
		if (isLocked(row)) return lockedStatus(row);
		const plan = run(() => editor.timeline.pasteKeyframes(nodeId, row.kind === 'property' ? row.property : undefined));
		if (!plan) return;
		selectedRefs = plan.refs;
		status = formatMessage(m.timelinePasted, { count: plan.refs.length, time: time(Math.round(localMs)) });
	}

	function openEasing(): void {
		if (liveRefs.length === 0) {
			status = m.timelineNoKeyframes;
			return;
		}
		cameraEasingAt = null;
		easingRefs = liveRefs;
		easingKey++;
	}

	/** Keys on a camera keyframe (CF-309): Delete/Backspace removes it, Enter opens the easing editor. */
	function onCameraKeyKeydown(event: KeyboardEvent, atMs: number): void {
		if (event.key === 'Delete' || event.key === 'Backspace') {
			event.preventDefault();
			event.stopPropagation();
			if (!canEdit) return;
			const at = atMs;
			if (attempt(() => editor.camera.deleteKeyframes([at]))) status = formatMessage(m.timelineDeleted, { count: 1 });
		} else if (event.key === 'Enter') {
			event.preventDefault();
			event.stopPropagation();
			if (canEdit) {
				easingRefs = null;
				cameraEasingAt = atMs;
			}
		}
	}

	function applyCameraEasing(easing: Easing): void {
		const at = cameraEasingAt;
		if (at === null) return;
		if (!attempt(() => editor.camera.setEasing([at], easing))) return;
		const name = typeof easing === 'string' ? { linear: m.easingLinear, ease_in: m.easingEaseIn, ease_out: m.easingEaseOut, ease_in_out: m.easingEaseInOut }[easing] : m.easingCustom;
		status = formatMessage(m.timelineEasingApplied, { count: 1, easing: name });
	}

	async function closeCameraEasing(): Promise<void> {
		const at = cameraEasingAt;
		cameraEasingAt = null;
		await tick();
		canvasEl?.querySelector<HTMLElement>(`[data-cf-camera-keyframe="${at}"]`)?.focus();
	}

	function closeEasing(): void {
		easingRefs = null;
		void focusRow(currentRow?.id);
	}

	function applyEasing(easing: Easing): void {
		const refs = existingKeyframes(document, sceneId, easingRefs ?? []);
		if (refs.length === 0) return;
		if (!attempt(() => editor.timeline.setEasing(refs, easing))) return;
		const name = typeof easing === 'string' ? { linear: m.easingLinear, ease_in: m.easingEaseIn, ease_out: m.easingEaseOut, ease_in_out: m.easingEaseInOut }[easing] : m.easingCustom;
		status = formatMessage(m.timelineEasingApplied, { count: refs.length, easing: name });
	}

	function clipStatus(nodeId: string): void {
		const fresh = timelineRows(editor.getState().document, sceneId, new Set()).find((item) => item.id === nodeId);
		if (fresh?.kind !== 'node') return;
		status = fresh.clip
			? formatMessage(m.timelineClipSet, { name: nodeName(fresh.node), start: time(fresh.windowStartMs), end: time(fresh.windowEndMs) })
			: formatMessage(m.timelineClipCleared, { name: nodeName(fresh.node) });
	}

	function clipCommand(row: TimelineRow | undefined, fn: (nodeId: string) => unknown): void {
		if (!row || row.kind !== 'node' || playing) return;
		if (row.locked) return lockedStatus(row);
		if (!attempt(() => void fn(row.id))) return;
		clipStatus(row.id);
	}

	function toggleVisible(row: TimelineRow): void {
		if (row.kind !== 'node' || playing) return;
		attempt(() => editor.commands.setNodesProps([{ id: row.id, patch: { visible: !row.node.visible } }], { label: 'set-visibility' }));
	}

	function toggleLocked(row: TimelineRow): void {
		if (row.kind !== 'node' || playing) return;
		attempt(() => editor.commands.setNodesProps([{ id: row.id, patch: { locked: !row.node.locked } }], { label: 'set-lock' }));
	}

	function setExpanded(id: string, value: boolean): void {
		expanded = value ? new Set([...expanded, id]) : new Set([...expanded].filter((item) => item !== id));
	}

	function seekKeyframe(direction: 1 | -1, row: TimelineRow | undefined, select: 'replace' | 'add' | null): void {
		const nodeId = nodeIdOf(row);
		const property = row?.kind === 'property' ? row.property : undefined;
		const ids = nodeId !== null ? [nodeId] : rows.filter((item) => item.kind === 'node').map((item) => item.id);
		const at = editor.timeline.seekKeyframe(direction, ids, property);
		if (at === null) {
			status = m.timelineNoKeyframes;
			return;
		}
		if (select !== null && row) {
			selectRefs(
				rowRefs(row, (ms) => ms === at),
				select === 'add'
			);
			announceSelection();
		}
	}

	// Focus ----------------------------------------------------------------------

	/** Focus a row (the tab stop); `reveal` scrolls it into view (keyboard), a pointer press leaves the scroll alone. */
	async function focusRow(id: string | undefined, reveal = true): Promise<void> {
		if (id === undefined) return;
		current = id;
		const index = rowIndex.get(id) ?? -1;
		if (reveal && scroller && index >= 0) {
			const top = index * ROW_H;
			const view = scroller.clientHeight - headH;
			if (top < scroller.scrollTop) scroller.scrollTop = top;
			else if (top + ROW_H > scroller.scrollTop + view) scroller.scrollTop = top + ROW_H - view;
		}
		await tick();
		for (const el of tree?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []) {
			if (el.dataset['cfTimelineRow'] === rowKey(id)) {
				el.focus({ preventScroll: true });
				return;
			}
		}
	}

	function onRowKeydown(event: KeyboardEvent, row: TimelineRow): void {
		if (event.target !== event.currentTarget) return;
		const index = rowIndex.get(row.id) ?? 0;
		const mod = event.ctrlKey || event.metaKey;
		const frames = event.shiftKey ? 10 : 1;
		let handled = true;
		if (mod) {
			const key = event.key.toLowerCase();
			if (key === 'c') copySelection();
			else if (key === 'v') paste(row);
			else if (key === 'a') {
				selectRefs(rowRefs(row), false);
				announceSelection();
			} else handled = false;
		} else if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
			seekKeyframe(event.key === 'ArrowRight' ? 1 : -1, row, event.shiftKey ? 'add' : 'replace');
		} else {
			switch (event.key) {
				case 'ArrowDown':
					void focusRow(rows[index + 1]?.id);
					break;
				case 'ArrowUp':
					void focusRow(rows[index - 1]?.id);
					break;
				case 'ArrowRight':
				case 'ArrowLeft': {
					const sign = event.key === 'ArrowRight' ? 1 : -1;
					// Keyframes move only from a row that holds some of them; elsewhere the arrows keep their tree meaning.
					if (rowHoldsSelection(row)) {
						if (!playing) nudgeSelection(sign * frames);
					} else if (clipSelected !== null && row.kind === 'node' && clipSelected === row.id) clipCommand(row, (id) => editor.timeline.nudgeClip(id, 'move', sign * frames));
					else if (row.kind === 'audio' && audioSelected?.trackId === row.track.id) nudgeAudio(row, sign * frames);
					else if (row.kind === 'node' && row.properties.length > 0 && row.expanded !== (sign > 0)) setExpanded(row.id, sign > 0);
					else if (sign > 0 && row.kind === 'node' && row.expanded) void focusRow(rows[index + 1]?.id);
					else if (sign < 0 && row.kind === 'property') void focusRow(row.nodeId);
					else if (sign < 0 && row.kind === 'node' && row.groupId !== null) void focusRow(row.groupId);
					break;
				}
				case 'Home':
				case 'End':
					if (rowHoldsSelection(row)) {
						if (!playing) toEdge(event.key === 'Home' ? 'start' : 'end');
					} else editor.timeline.seekLocal(event.key === 'Home' ? 0 : duration);
					break;
				case 'Enter':
					if (rowHoldsSelection(row)) {
						if (!playing) openEasing();
					} else if (row.kind === 'node' && row.properties.length > 0) setExpanded(row.id, !row.expanded);
					break;
				case ' ':
					if (row.kind === 'node') {
						clipSelected = clipSelected === row.id ? null : row.id;
						if (clipSelected !== null) clipStatus(row.id);
					} else if (row.kind === 'audio') cycleAudioClip(row);
					break;
				case 'k':
				case 'K':
					addKeyframe(row);
					break;
				case 'Delete':
				case 'Backspace':
					if (playing) break;
					if (liveRefs.length > 0) deleteSelection();
					else if (clipSelected !== null && row.kind === 'node' && clipSelected === row.id) clipCommand(row, (id) => editor.timeline.setClipWindow(id, null));
					else status = m.timelineNoKeyframes;
					break;
				case '[':
					clipCommand(row, (id) => editor.timeline.clipToPlayhead(id, 'start'));
					break;
				case ']':
					clipCommand(row, (id) => editor.timeline.clipToPlayhead(id, 'end'));
					break;
				case 'h':
				case 'H':
					toggleVisible(row);
					break;
				case 'l':
				case 'L':
					toggleLocked(row);
					break;
				case 'Escape':
					// First a running drag or marquee is cancelled; then the selection is cleared.
					if (press !== null) {
						cancelPointer();
						break;
					}
					if (liveRefs.length === 0 && clipSelected === null && audioSelected === null) handled = false;
					selectedRefs = [];
					clipSelected = null;
					audioSelected = null;
					break;
				case '+':
				case '=':
					zoomBy(1.5);
					break;
				case '-':
					zoomBy(1 / 1.5);
					break;
				default:
					handled = false;
			}
		}
		if (handled) {
			event.preventDefault();
			event.stopPropagation();
		}
	}

	// Pointer ----------------------------------------------------------------

	type Press =
		| { kind: 'keyframes'; row: TimelineRow; refs: KeyframeRef[]; anchor: KeyframeRef; toggle: boolean; wasSelected: boolean }
		| { kind: 'clip'; row: TimelineNodeRow; edge: 'move' | 'start' | 'end' }
		| { kind: 'audio'; row: TimelineRow; trackId: string; index: number }
		| { kind: 'marquee'; index: number; add: boolean };

	/** The pointer press on the tracks; `before` is the keyframe selection before it (restored when a drag is cancelled). */
	let press: (Press & { pointerId: number; x0: number; y0: number; moved: boolean; before: readonly KeyframeRef[]; pan: boolean }) | null = null;
	let drag: TimelineDrag | null = null;
	let marquee: { x0: number; y0: number; x1: number; y1: number } | null = $state(null);

	function canvasPoint(event: PointerEvent): { x: number; y: number } {
		const box = canvasEl!.getBoundingClientRect();
		return { x: event.clientX - box.left, y: event.clientY - box.top };
	}

	function onTrackDown(event: PointerEvent, row: TimelineRow, index: number): void {
		if (event.button !== 0 || !canvasEl) return;
		current = row.id;
		const target = event.target as HTMLElement;
		const diamond = target.closest<HTMLElement>('[data-cf-keyframe]');
		const clip = target.closest<HTMLElement>('[data-cf-clip]');
		const audio = target.closest<HTMLElement>('[data-cf-audio-clip]');
		const point = canvasPoint(event);
		const before = selectedRefs;
		diamondPressed = diamond !== null;
		let next: Press | null = null;
		if (diamond) {
			const atMs = Number(diamond.dataset['cfKeyframe']);
			const refs = rowRefs(row, (ms) => ms === atMs);
			if (refs.length === 0) return;
			const wasSelected = refs.every((ref) => selectedKeys.has(keyframeKey(ref)));
			const toggle = event.shiftKey || event.ctrlKey || event.metaKey;
			if (toggle) toggleRefs(refs);
			else if (!wasSelected) selectedRefs = refs;
			next = { kind: 'keyframes', row, refs, anchor: refs[0]!, toggle, wasSelected };
		} else if (audio && row.kind === 'audio') {
			next = { kind: 'audio', row, trackId: row.track.id, index: Number(audio.dataset['cfAudioClip']) };
		} else if (clip && row.kind === 'node') {
			const box = clip.getBoundingClientRect();
			const edge = event.clientX - box.left <= EDGE_PX ? 'start' : box.right - event.clientX <= EDGE_PX ? 'end' : 'move';
			next = { kind: 'clip', row, edge };
			if (!playing && !event.shiftKey && event.pointerType !== 'touch') editor.select([row.id]);
		} else {
			next = { kind: 'marquee', index, add: event.shiftKey || event.ctrlKey || event.metaKey };
		}
		// A finger anywhere but on a diamond or a selected clip pans the tracks (touch-action allows it there):
		// a tap still selects or clears, a swipe scrolls and never drags or draws a marquee.
		const pan =
			event.pointerType === 'touch' &&
			(next.kind === 'marquee' ||
				(next.kind === 'clip' && clipSelected !== next.row.id) ||
				(next.kind === 'audio' && (audioSelected?.trackId !== next.trackId || audioSelected.index !== next.index)));
		if (!pan) {
			event.preventDefault();
			capture(event);
		}
		press = { ...next, pointerId: event.pointerId, x0: point.x, y0: point.y, moved: false, before, pan };
		void focusRow(row.id, false);
	}

	function onTrackMove(event: PointerEvent): void {
		if (!press || event.pointerId !== press.pointerId) return;
		const point = canvasPoint(event);
		if (!press.moved && Math.abs(point.x - press.x0) < DRAG_PX && Math.abs(point.y - press.y0) < DRAG_PX) return;
		if (press.pan) {
			// The browser scrolls (touch): this press is over.
			press = null;
			return;
		}
		const first = !press.moved;
		press.moved = true;
		if (press.kind === 'marquee') {
			marquee = { x0: press.x0, y0: press.y0, x1: point.x, y1: point.y };
			return;
		}
		if (playing) return;
		if (first) {
			const row = press.row;
			if (isLocked(row)) {
				lockedStatus(row);
				press = null;
				return;
			}
			// A Shift/Ctrl press that toggled the pressed keyframes off and then drags: dragging wins, they stay selected and move.
			if (press.kind === 'keyframes' && press.toggle) selectRefs(press.refs, true);
			const spec =
				press.kind === 'keyframes'
					? { kind: 'keyframes' as const, refs: press.wasSelected || press.toggle ? liveRefs : press.refs, anchor: press.anchor }
					: press.kind === 'clip'
						? { kind: 'clip' as const, nodeId: press.row.id, edge: press.edge }
						: { kind: 'audio-clip' as const, trackId: press.trackId, index: press.index };
			drag = run(() => editor.timeline.beginDrag(spec)) ?? null;
			if (!drag) {
				press = null;
				return;
			}
		}
		const result = drag!.update((point.x - press.x0) / pxPerMs, event.shiftKey ? {} : { snap: { pxPerMs } });
		if (result.refs) selectedRefs = result.refs;
	}

	function onTrackUp(event: PointerEvent): void {
		if (!press || event.pointerId !== press.pointerId) return;
		const done = press;
		press = null;
		if (done.kind === 'marquee') {
			if (marquee) selectMarquee(marquee, done.add);
			else if (!done.add) {
				if (liveRefs.length > 0) status = formatMessage(m.timelineSelectedKeyframes, { count: 0 });
				selectedRefs = [];
				clipSelected = null;
				audioSelected = null;
			}
			marquee = null;
			return;
		}
		if (drag) {
			const active = drag;
			drag = null;
			const entry = run(() => active.commit());
			const moved = liveRefs;
			if (entry && done.kind === 'keyframes' && moved.length > 0) status = formatMessage(m.timelineMoved, { count: moved.length, time: time(Math.min(...moved.map((ref) => ref.atMs))) });
			else if (entry && done.kind === 'clip') clipStatus(done.row.id);
			else if (entry && done.kind === 'audio') audioStatus(done.row, done.trackId, done.index);
			return;
		}
		if (done.kind === 'keyframes' && !done.toggle && done.wasSelected) selectedRefs = done.refs;
		if (done.kind === 'keyframes') announceSelection();
		if (done.kind === 'clip') {
			clipSelected = done.row.id;
			if (done.pan && !playing) editor.select([done.row.id]);
		}
		if (done.kind === 'audio') audioSelected = { trackId: done.trackId, index: done.index };
	}

	/** End the press: a drag restores the document and the keyframe selection, a marquee selects nothing. */
	function cancelPointer(): void {
		const done = press;
		if (!done && !drag && !marquee) return;
		press = null;
		marquee = null;
		if (drag) {
			drag.cancel();
			drag = null;
			if (done) selectedRefs = done.before;
		}
		if (done?.moved) status = m.timelineDragCancelled;
	}

	onDestroy(() => {
		cancelPointer();
		scrubbing = null;
	});

	/** `pointercancel` and `lostpointercapture` (after a release the press is already over). */
	function onTrackCancel(event: PointerEvent): void {
		if (!press || event.pointerId !== press.pointerId) return;
		cancelPointer();
	}

	function selectMarquee(box: { x0: number; y0: number; x1: number; y1: number }, add: boolean): void {
		const left = Math.min(box.x0, box.x1) - nameW;
		const right = Math.max(box.x0, box.x1) - nameW;
		const t0 = msOf(left);
		const t1 = msOf(right);
		const r0 = Math.max(0, Math.floor((Math.min(box.y0, box.y1) - headH) / ROW_H));
		const r1 = Math.min(rows.length - 1, Math.floor((Math.max(box.y0, box.y1) - headH) / ROW_H));
		const found: KeyframeRef[] = [];
		const seen: Record<string, true> = {};
		for (let index = r0; index <= r1; index++) {
			for (const ref of rowRefs(rows[index]!, (ms) => ms >= t0 && ms <= t1)) {
				const key = keyframeKey(ref);
				if (!seen[key]) {
					seen[key] = true;
					found.push(ref);
				}
			}
		}
		selectRefs(found, add);
		announceSelection();
	}

	/** Whether the last press was on a keyframe (with pointer capture, a double-click targets the track). */
	let diamondPressed = false;

	function onTrackDblClick(): void {
		if (diamondPressed && !playing) openEasing();
	}

	// Ruler --------------------------------------------------------------------

	let scrubbing: number | null = null;

	let previousEditor = untrack(() => editor);
	$effect.pre(() => {
		const nextEditor = editor;
		if (nextEditor === previousEditor) return;
		previousEditor = nextEditor;
		untrack(() => {
			cancelPointer();
			scrubbing = null;
			expanded = new Set();
			previousRows = [];
			selectedRefs = [];
			clipSelected = null;
			audioSelected = null;
			current = null;
			easingRefs = null;
			cameraEasingAt = null;
			status = '';
		});
	});

	function rulerMs(event: PointerEvent): number {
		const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
		return Math.round(msOf(event.clientX - box.left));
	}

	function onRulerDown(event: PointerEvent): void {
		if (event.button !== 0) return;
		event.preventDefault();
		scrubbing = event.pointerId;
		capture(event);
		(event.currentTarget as HTMLElement).focus();
		editor.timeline.seekLocal(rulerMs(event));
	}

	function onRulerMove(event: PointerEvent): void {
		if (scrubbing === event.pointerId) editor.timeline.seekLocal(rulerMs(event));
	}

	function onRulerKeydown(event: KeyboardEvent): void {
		const step = Math.max(1, Math.round(1000 / fps)) * (event.shiftKey ? 10 : 1);
		let next: number | null = null;
		if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = localMs + step;
		else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = localMs - step;
		else if (event.key === 'PageUp') next = localMs + step * 10;
		else if (event.key === 'PageDown') next = localMs - step * 10;
		else if (event.key === 'Home') next = 0;
		else if (event.key === 'End') next = duration;
		if (next === null) return;
		event.preventDefault();
		event.stopPropagation();
		editor.timeline.seekLocal(Math.min(duration, Math.max(0, next)));
	}

	const playheadX = $derived(nameW + xOf(Math.min(duration, Math.max(0, localMs))));
	const canEdit = $derived(!playing && scene !== undefined);
	const rowNodeId = $derived(nodeIdOf(currentRow));
	/**
	 * Keeps the easing popover inside the window: it opens 36 px under the top of the panel, and a
	 * short panel near the bottom of the window would push the curve editor off screen. Moves it up
	 * by the overflow (never above the window's top margin) and caps its height at the window.
	 */
	function fitInViewport(popover: HTMLElement): { destroy(): void } {
		const margin = 8;
		const place = (): void => {
			popover.style.removeProperty('top');
			popover.style.setProperty('--cf-popover-max-height', `${Math.max(120, window.innerHeight - 2 * margin)}px`);
			const box = popover.getBoundingClientRect();
			const overflow = box.bottom - (window.innerHeight - margin);
			if (overflow <= 0) return;
			const parentTop = (popover.offsetParent ?? globalThis.document.documentElement).getBoundingClientRect().top;
			popover.style.top = `${Math.max(margin, box.top - overflow) - parentTop}px`;
		};
		place();
		const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : undefined;
		observer?.observe(popover);
		window.addEventListener('resize', place);
		return {
			destroy(): void {
				observer?.disconnect();
				window.removeEventListener('resize', place);
			}
		};
	}
</script>

<section class="cf-timeline" class:cf-timeline--narrow={narrow} aria-labelledby="{uid}-title" data-cf-timeline="">
	<div class="cf-timeline__head">
		<svelte:element this={headingTag} id="{uid}-title" class="cf-timeline__title">
			<button type="button" class="cf-timeline__collapse" aria-expanded={open} aria-controls="{uid}-body" onclick={() => (open = !open)} data-cf-timeline-toggle="">
				<span aria-hidden="true">{open ? '▾' : '▸'}</span>
				{m.timeline}
			</button>
		</svelte:element>
		<p class="cf-timeline__status" role="status" aria-live="polite" data-cf-timeline-status="">{status}</p>
	</div>
	<div id="{uid}-body" class="cf-timeline__body" hidden={!open}>
		<div class="cf-timeline__toolbar" role="group" aria-label={m.timelineActions}>
			<button type="button" class="cf-timeline__tool" onclick={() => zoomBy(1 / 1.5)} disabled={zoom <= 1} aria-keyshortcuts="-">{m.timelineZoomOut}</button>
			<button type="button" class="cf-timeline__tool" onclick={() => zoomBy(1.5)} disabled={zoom >= MAX_ZOOM} aria-keyshortcuts="+">{m.timelineZoomIn}</button>
			<button type="button" class="cf-timeline__tool" onclick={() => (zoom = 1)} disabled={zoom === 1}>{m.timelineZoomFit}</button>
			<span class="cf-timeline__sep" aria-hidden="true"></span>
			<button type="button" class="cf-timeline__tool" onclick={() => seekKeyframe(-1, currentRow, null)} aria-keyshortcuts="Alt+ArrowLeft">{m.timelinePreviousKeyframe}</button>
			<button type="button" class="cf-timeline__tool" onclick={() => seekKeyframe(1, currentRow, null)} aria-keyshortcuts="Alt+ArrowRight">{m.timelineNextKeyframe}</button>
			<button type="button" class="cf-timeline__tool" onclick={() => addKeyframe(currentRow)} disabled={!canEdit || currentRow?.kind !== 'property'} aria-keyshortcuts="K" data-cf-timeline-add="">{m.timelineAddKeyframe}</button>
			<button type="button" class="cf-timeline__tool" onclick={deleteSelection} disabled={!canEdit || liveRefs.length === 0} aria-keyshortcuts="Delete" data-cf-timeline-delete="">{m.timelineDeleteKeyframes}</button>
			<button type="button" class="cf-timeline__tool" onclick={openEasing} disabled={!canEdit || liveRefs.length === 0} aria-keyshortcuts="Enter" aria-haspopup="dialog" data-cf-timeline-easing="">{m.timelineEditEasing}</button>
			<button type="button" class="cf-timeline__tool" onclick={copySelection} disabled={liveRefs.length === 0} aria-keyshortcuts="Control+C Meta+C">{m.timelineCopyKeyframes}</button>
			<button type="button" class="cf-timeline__tool" onclick={() => paste(currentRow)} disabled={!canEdit || rowNodeId === null} aria-keyshortcuts="Control+V Meta+V">{m.timelinePasteKeyframes}</button>
			<button
				type="button"
				class="cf-timeline__tool"
				onclick={() => clipCommand(currentRow, (id) => editor.timeline.setClipWindow(id, null))}
				disabled={!canEdit || currentRow?.kind !== 'node' || currentRow.clip === null}>{m.timelineClearClip}</button
			>
		</div>
		<p id="{uid}-help" class="cf-timeline__hidden">{m.timelineHelp}</p>
		{#if rows.length === 0}<p class="cf-timeline__empty">{m.timelineEmpty}</p>{/if}
		<div
			class="cf-timeline__scroller"
			style:height="{height}px"
			bind:this={scroller}
			bind:clientWidth={viewWidth}
			bind:clientHeight={viewHeight}
			onscroll={(event) => {
				scrollTop = event.currentTarget.scrollTop;
				scrollLeft = event.currentTarget.scrollLeft;
			}}
			data-cf-timeline-scroller=""
		>
			<div class="cf-timeline__canvas" bind:this={canvasEl} style:width="{nameW + trackW}px" style:height="{headH + rows.length * ROW_H}px">
				<div class="cf-timeline__ruler-row" style:height="{RULER_H}px">
					<div class="cf-timeline__corner" style:width="{nameW}px">{time(localMs)}</div>
					<div
						class="cf-timeline__ruler"
						style:width="{trackW}px"
						role="slider"
						tabindex="0"
						aria-label={m.timelinePlayhead}
						aria-valuemin={0}
						aria-valuemax={duration}
						aria-valuenow={Math.round(localMs)}
						aria-valuetext={time(localMs)}
						data-cf-timeline-ruler=""
						onpointerdown={onRulerDown}
						onpointermove={onRulerMove}
						onpointerup={() => (scrubbing = null)}
						onpointercancel={() => (scrubbing = null)}
						onlostpointercapture={() => (scrubbing = null)}
						onkeydown={onRulerKeydown}
					>
						{#each ticks as item (item.ms)}
							<!-- A label near the scene end is drawn to the left of its tick, so it never widens the scroll area. -->
							<span class="cf-timeline__tick" class:cf-timeline__tick--end={xOf(item.ms) + 56 > trackW} style:left="{xOf(item.ms)}px" aria-hidden="true">{item.label}</span>
						{/each}
					</div>
				</div>
				{#if cameraFrames.length > 0}
					<!-- The scene camera's keyframes (CF-309): click seeks, Delete removes, Enter or double-click edits the easing. -->
					<div class="cf-timeline__camera-row" style:top="{RULER_H}px" style:height="{ROW_H}px" role="group" aria-label={m.cameraTrack} data-cf-timeline-camera="">
						<div class="cf-timeline__name cf-timeline__camera-name" style:width="{nameW}px"><span class="cf-timeline__label">{m.cameraTrack}</span></div>
						<div class="cf-timeline__track" style:width="{trackW}px">
							{#each cameraFrames as frame (frame.atMs)}
								<button
									type="button"
									class="cf-timeline__camera-key"
									class:cf-timeline__camera-key--current={Math.round(localMs) === frame.atMs}
									style:left="{xOf(frame.atMs)}px"
									aria-label={formatMessage(m.cameraKeyframe, { time: time(frame.atMs) })}
									title={formatMessage(m.cameraKeyframe, { time: time(frame.atMs) })}
									aria-keyshortcuts="Delete Enter"
									data-cf-camera-keyframe={frame.atMs}
									onclick={() => editor.timeline.seekLocal(frame.atMs)}
									ondblclick={() => {
										if (canEdit) {
											easingRefs = null;
											cameraEasingAt = frame.atMs;
										}
									}}
									onkeydown={(event) => onCameraKeyKeydown(event, frame.atMs)}
									><span class="cf-timeline__diamond{frame.easing !== undefined ? ' cf-timeline__diamond--eased' : ''}" aria-hidden="true"></span></button
								>
							{/each}
						</div>
					</div>
				{/if}
				<div
					class="cf-timeline__tree"
					role="tree"
					aria-label={m.timelineTracks}
					aria-describedby="{uid}-help"
					aria-multiselectable="true"
					style:top="{headH}px"
					style:height="{rows.length * ROW_H}px"
					bind:this={tree}
					data-cf-timeline-tree=""
				>
					{#each visibleRows as { row, index } (row.id)}
						{@const isCurrent = row.id === currentRow?.id}
						<div
							class="cf-timeline__row"
							class:cf-timeline__row--property={row.kind === 'property'}
							class:cf-timeline__row--audio={row.kind === 'audio'}
							class:cf-timeline__row--current={isCurrent}
							class:cf-timeline__row--dimmed={row.kind === 'node' && row.hidden}
							role="treeitem"
							aria-level={row.level}
							aria-setsize={row.setSize}
							aria-posinset={row.position}
							aria-expanded={row.kind === 'node' && row.properties.length > 0 ? row.expanded : undefined}
							aria-selected={row.kind === 'node' ? stageSelection.has(row.id) : undefined}
							aria-label={rowLabel(row)}
							tabindex={isCurrent ? 0 : -1}
							style:top="{index * ROW_H}px"
							style:height="{ROW_H}px"
							data-cf-timeline-row={rowKey(row.id)}
							onfocus={() => (current = row.id)}
							onkeydown={(event) => onRowKeydown(event, row)}
						>
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
							<div
								class="cf-timeline__name"
								style:width="{nameW}px"
								style:padding-inline-start="{(row.level - 1) * 12 + 2}px"
								onclick={(event) => {
									current = row.id;
									if (row.kind === 'node' && !playing) editor.select(event.shiftKey ? [...$editor.selection.filter((id) => id !== row.id), row.id] : [row.id]);
								}}
							>
								{#if row.kind === 'node' && row.properties.length > 0}
									<button
										type="button"
										class="cf-timeline__icon-button"
										tabindex="-1"
										aria-label={formatMessage(row.expanded ? m.collapseItem : m.expandItem, { name: rowName(row) })}
										data-cf-timeline-expand=""
										onclick={(event) => {
											event.stopPropagation();
											setExpanded(row.id, !row.expanded);
										}}><span aria-hidden="true">{row.expanded ? '▾' : '▸'}</span></button
									>
								{:else}
									<span class="cf-timeline__icon-button" aria-hidden="true"></span>
								{/if}
								{#if row.kind === 'node'}
									<button
										type="button"
										class="cf-timeline__icon-button"
										tabindex="-1"
										aria-pressed={row.node.visible}
										aria-label={formatMessage(m.toggleVisible, { name: rowName(row) })}
										disabled={playing}
										data-cf-timeline-visible=""
										onclick={(event) => {
											event.stopPropagation();
											toggleVisible(row);
										}}
									>
										<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
											{#if row.node.visible}<path d="M1.5 8 C4 3.5 12 3.5 14.5 8 C12 12.5 4 12.5 1.5 8 Z" /><circle cx="8" cy="8" r="2" />{:else}<path d="M1.5 8 C4 3.5 12 3.5 14.5 8 C12 12.5 4 12.5 1.5 8 Z M3 13 L13 3" />{/if}
										</svg>
									</button>
									<button
										type="button"
										class="cf-timeline__icon-button"
										tabindex="-1"
										aria-pressed={row.node.locked}
										aria-label={formatMessage(m.toggleLocked, { name: rowName(row) })}
										disabled={playing}
										data-cf-timeline-lock=""
										onclick={(event) => {
											event.stopPropagation();
											toggleLocked(row);
										}}
									>
										<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
											{#if row.node.locked}<path d="M4 7 H12 V14 H4 Z M5.5 7 V5 C5.5 2 10.5 2 10.5 5 V7" />{:else}<path d="M4 7 H12 V14 H4 Z M5.5 7 V5 C5.5 2 10.5 2 10.5 4" />{/if}
										</svg>
									</button>
								{/if}
								<span class="cf-timeline__label" aria-hidden="true">{rowName(row)}</span>
							</div>
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<div
								class="cf-timeline__track"
								style:width="{trackW}px"
								onpointerdown={(event) => onTrackDown(event, row, index)}
								onpointermove={onTrackMove}
								onpointerup={onTrackUp}
								onpointercancel={onTrackCancel}
								onlostpointercapture={onTrackCancel}
								ondblclick={onTrackDblClick}
							>
								{#if row.kind === 'node'}
									<div
										class="cf-timeline__clip"
										class:cf-timeline__clip--own={row.clip !== null}
										class:cf-timeline__clip--selected={clipSelected === row.id}
										class:cf-timeline__clip--locked={row.locked}
										style:left="{xOf(row.windowStartMs)}px"
										style:width="{Math.max(2, (row.windowEndMs - row.windowStartMs) * pxPerMs)}px"
										data-cf-clip={row.id}
									>
										<span class="cf-timeline__edge cf-timeline__edge--start" aria-hidden="true"></span>
										<span class="cf-timeline__edge cf-timeline__edge--end" aria-hidden="true"></span>
									</div>
									<!-- Effect bands (CF-307): where each in / loop / out effect acts; the row's label reads them out. -->
									{#each row.effects as span (span.index)}
										<span
											class="cf-timeline__effect cf-timeline__effect--{span.phase}"
											style:left="{xOf(span.startMs)}px"
											style:width="{Math.max(2, (span.endMs - span.startMs) * pxPerMs)}px"
											aria-hidden="true"
											data-cf-effect-band={`${span.phase}:${span.preset}`}
										></span>
									{/each}
									{#if row.visibleStartMs > row.windowStartMs}
										<span
											class="cf-timeline__limited"
											style:left="{xOf(row.windowStartMs)}px"
											style:width="{(row.visibleStartMs - row.windowStartMs) * pxPerMs}px"
											aria-hidden="true"
											data-cf-timeline-limited=""
										></span>
									{/if}
									{#if row.visibleEndMs < row.windowEndMs}
										<span
											class="cf-timeline__limited"
											style:left="{xOf(Math.max(row.visibleEndMs, row.windowStartMs))}px"
											style:width="{(row.windowEndMs - Math.max(row.visibleEndMs, row.windowStartMs)) * pxPerMs}px"
											aria-hidden="true"
											data-cf-timeline-limited=""
										></span>
									{/if}
									{#each row.keyframeTimes as atMs (atMs)}
										<span
											class="cf-timeline__diamond cf-timeline__diamond--summary"
											class:cf-timeline__diamond--selected={selectedNodeTimes.has(`${row.id}\u0000${atMs}`)}
											style:left="{xOf(atMs)}px"
											data-cf-keyframe={atMs}
											aria-hidden="true"
										></span>
									{/each}
								{:else if row.kind === 'property'}
									{#each row.keyframes as frame (frame.atMs)}
										<span
											class="cf-timeline__diamond"
											class:cf-timeline__diamond--selected={selectedKeys.has(keyframeKey({ nodeId: row.nodeId, property: row.property, atMs: frame.atMs }))}
											class:cf-timeline__diamond--eased={frame.easing !== undefined}
											style:left="{xOf(frame.atMs)}px"
											data-cf-keyframe={frame.atMs}
											aria-hidden="true"
										></span>
									{/each}
								{:else}
									{#each row.clips as item (item.index)}
										<!-- Drawn only inside the scene, so a long clip never widens the scroll area. -->
										{@const from = Math.max(0, item.startMs)}
										{@const to = Math.min(duration, item.endMs)}
										<div
											class="cf-timeline__audio-clip"
											class:cf-timeline__audio-clip--cut-start={item.startMs < 0}
											class:cf-timeline__audio-clip--cut-end={item.endMs > duration}
											class:cf-timeline__audio-clip--selected={audioSelected?.trackId === row.track.id && audioSelected.index === item.index}
											style:left="{xOf(from)}px"
											style:width="{Math.max(2, (to - from) * pxPerMs)}px"
											data-cf-audio-clip={item.index}
										></div>
									{/each}
								{/if}
							</div>
						</div>
					{/each}
				</div>
				<div class="cf-timeline__playhead" style:left="{playheadX}px" aria-hidden="true" data-cf-timeline-playhead=""></div>
				{#if marquee}
					<div
						class="cf-timeline__marquee"
						style:left="{Math.min(marquee.x0, marquee.x1)}px"
						style:top="{Math.min(marquee.y0, marquee.y1)}px"
						style:width="{Math.abs(marquee.x1 - marquee.x0)}px"
						style:height="{Math.abs(marquee.y1 - marquee.y0)}px"
						aria-hidden="true"
						data-cf-timeline-marquee=""
					></div>
				{/if}
			</div>
		</div>
		{#if cameraEasingAt !== null && cameraFrames.some((frame) => frame.atMs === cameraEasingAt)}
			<div class="cf-timeline__popover" use:fitInViewport data-cf-timeline-popover="camera">
				{#key cameraEasingAt}
					<EasingEditor value={cameraEasingValue ?? undefined} {m} onapply={applyCameraEasing} onclose={closeCameraEasing} />
				{/key}
			</div>
		{/if}
		{#if easingRefs !== null && easingValue !== null}
			<div class="cf-timeline__popover" use:fitInViewport data-cf-timeline-popover="">
				{#key easingKey}
					<EasingEditor value={easingValue} {m} onapply={applyEasing} onclose={closeEasing} />
				{/key}
			</div>
		{/if}
	</div>
</section>

<style>
	.cf-timeline {
		position: relative;
		min-width: 0;
		color: var(--cf-ink, #1b1d22);
		font-size: 0.8125rem;
	}

	.cf-timeline__head {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}

	.cf-timeline__collapse {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: 28px;
		padding: 0 6px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}

	.cf-timeline__title {
		margin: 0;
		font-size: 0.875rem;
	}

	.cf-timeline__status {
		flex: 1 1 auto;
		min-width: 0;
		margin: 0;
		overflow: hidden;
		color: var(--cf-muted, #575d6b);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cf-timeline__body {
		position: relative;
	}

	.cf-timeline__body[hidden] {
		display: none;
	}

	.cf-timeline__toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
		margin: 4px 0;
	}

	.cf-timeline__sep {
		width: 1px;
		height: 20px;
		margin: 0 2px;
		background: var(--cf-border, #c9cdd6);
	}

	.cf-timeline__tool {
		min-height: 28px;
		padding: 2px 8px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		cursor: pointer;
	}

	.cf-timeline__tool:disabled {
		cursor: not-allowed;
		opacity: 0.55;
	}

	.cf-timeline__tool:focus-visible,
	.cf-timeline__collapse:focus-visible,
	.cf-timeline__ruler:focus-visible,
	.cf-timeline__row:focus-visible {
		outline: 2px solid var(--cf-focus, #1a5fd1);
		outline-offset: -2px;
	}

	.cf-timeline__hidden {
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

	.cf-timeline__empty {
		margin: 4px 0;
		color: var(--cf-muted, #575d6b);
	}

	.cf-timeline__scroller {
		position: relative;
		overflow: auto;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-panel, #ffffff);
		overscroll-behavior: contain;
	}

	.cf-timeline__canvas {
		position: relative;
		min-width: 100%;
	}

	.cf-timeline__ruler-row {
		position: sticky;
		top: 0;
		z-index: 4;
		display: flex;
		background: var(--cf-panel, #ffffff);
		border-bottom: 1px solid var(--cf-border, #c9cdd6);
	}

	.cf-timeline__camera-row {
		position: sticky;
		z-index: 3;
		display: flex;
		box-sizing: border-box;
		width: 100%;
		background: var(--cf-panel, #ffffff);
		border-bottom: 1px solid var(--cf-border, #c9cdd6);
	}

	.cf-timeline__camera-name {
		padding-inline-start: 8px;
		font-weight: 600;
	}

	.cf-timeline__camera-key {
		position: absolute;
		top: 50%;
		width: 24px;
		height: 24px;
		margin: -12px 0 0 -12px;
		padding: 0;
		border: 0;
		border-radius: 4px;
		background: transparent;
		cursor: pointer;
	}

	.cf-timeline__camera-key:focus-visible {
		outline: 2px solid var(--cf-focus, #1a5fd1);
		outline-offset: 0;
	}

	.cf-timeline__camera-key .cf-timeline__diamond {
		left: 50%;
		margin: -5px 0 0 -5px;
		pointer-events: none;
	}

	.cf-timeline__camera-key--current .cf-timeline__diamond {
		background: var(--cf-accent, #3446c7);
	}

	.cf-timeline__corner {
		position: sticky;
		left: 0;
		z-index: 1;
		flex: none;
		box-sizing: border-box;
		padding: 0 6px;
		border-inline-end: 1px solid var(--cf-border, #c9cdd6);
		background: var(--cf-panel, #ffffff);
		color: var(--cf-muted, #575d6b);
		font-variant-numeric: tabular-nums;
		line-height: 26px;
	}

	.cf-timeline__ruler {
		position: relative;
		flex: none;
		overflow: hidden;
		cursor: ew-resize;
		touch-action: none;
		user-select: none;
	}

	.cf-timeline__tick {
		position: absolute;
		top: 0;
		bottom: 0;
		padding-inline-start: 3px;
		border-inline-start: 1px solid var(--cf-border, #c9cdd6);
		color: var(--cf-muted, #575d6b);
		font-size: 0.6875rem;
		font-variant-numeric: tabular-nums;
		line-height: 26px;
		white-space: nowrap;
	}

	.cf-timeline__tick--end {
		padding-inline: 0 3px;
		border-inline-start: 0;
		border-inline-end: 1px solid var(--cf-border, #c9cdd6);
		transform: translateX(-100%);
	}

	.cf-timeline__tree {
		position: absolute;
		left: 0;
		right: 0;
	}

	.cf-timeline__row {
		position: absolute;
		left: 0;
		display: flex;
		box-sizing: border-box;
		width: 100%;
		border-bottom: 1px solid color-mix(in srgb, var(--cf-border, #c9cdd6) 50%, transparent);
	}

	.cf-timeline__row--current .cf-timeline__name {
		background: color-mix(in srgb, var(--cf-accent, #3446c7) 12%, var(--cf-panel, #ffffff));
	}

	.cf-timeline__row--dimmed .cf-timeline__label {
		opacity: 0.55;
	}

	.cf-timeline__name {
		position: sticky;
		left: 0;
		z-index: 2;
		display: flex;
		flex: none;
		align-items: center;
		gap: 1px;
		box-sizing: border-box;
		min-width: 0;
		border-inline-end: 1px solid var(--cf-border, #c9cdd6);
		background: var(--cf-panel, #ffffff);
		cursor: default;
	}

	.cf-timeline__row--property .cf-timeline__name {
		color: var(--cf-muted, #575d6b);
	}

	.cf-timeline__label {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cf-timeline__icon-button {
		display: inline-grid;
		flex: none;
		place-items: center;
		width: 20px;
		height: 22px;
		padding: 0;
		border: 0;
		border-radius: 4px;
		background: transparent;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}

	.cf-timeline__icon-button svg {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.4;
	}

	.cf-timeline__icon-button[aria-pressed='false'] {
		color: var(--cf-muted, #575d6b);
	}

	/* Touch: a swipe over the tracks scrolls them; diamonds and selected clips take the finger (drag). */
	.cf-timeline__track {
		position: relative;
		flex: none;
		touch-action: pan-x pan-y;
		user-select: none;
	}

	.cf-timeline__clip,
	.cf-timeline__audio-clip {
		position: absolute;
		top: 6px;
		bottom: 6px;
		box-sizing: border-box;
		border-radius: 4px;
		cursor: grab;
		touch-action: pan-x pan-y;
	}

	/* The outline is the bar's boundary: opaque accent keeps it at 3:1 or more against the panel (WCAG 1.4.11). */
	.cf-timeline__clip {
		border: 1px dashed var(--cf-accent, #3446c7);
		background: color-mix(in srgb, var(--cf-accent, #3446c7) 10%, transparent);
	}

	.cf-timeline__clip--own {
		border-style: solid;
		background: color-mix(in srgb, var(--cf-accent, #3446c7) 22%, transparent);
	}

	.cf-timeline__clip--selected,
	.cf-timeline__audio-clip--selected {
		box-shadow: 0 0 0 2px var(--cf-focus, #1a5fd1);
		touch-action: none;
	}

	/* Effect bands sit along the bottom of the clip bar; phase tells by hue and by position (in left, out right). */
	.cf-timeline__effect {
		position: absolute;
		bottom: 2px;
		height: 3px;
		border-radius: 2px;
		pointer-events: none;
		background: var(--cf-accent, #3446c7);
	}

	.cf-timeline__effect--loop {
		background: repeating-linear-gradient(90deg, var(--cf-accent, #3446c7) 0 4px, transparent 4px 7px);
	}

	.cf-timeline__effect--out {
		background: var(--cf-muted, #575d6b);
	}

	.cf-timeline__limited {
		position: absolute;
		top: 4px;
		bottom: 4px;
		background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--cf-muted, #575d6b) 35%, transparent) 0 2px, transparent 2px 6px);
		pointer-events: none;
	}

	.cf-timeline__clip--locked {
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-timeline__edge {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 6px;
		cursor: ew-resize;
	}

	.cf-timeline__edge--start {
		left: 0;
	}

	.cf-timeline__edge--end {
		right: 0;
	}

	.cf-timeline__audio-clip {
		border: 1px solid var(--cf-muted, #575d6b);
		background: color-mix(in srgb, var(--cf-muted, #575d6b) 22%, transparent);
	}

	/* Cut at the scene edge: the clip goes on in the scene before or after. */
	.cf-timeline__audio-clip--cut-start {
		border-left-style: dashed;
		border-top-left-radius: 0;
		border-bottom-left-radius: 0;
	}

	.cf-timeline__audio-clip--cut-end {
		border-right-style: dashed;
		border-top-right-radius: 0;
		border-bottom-right-radius: 0;
	}

	.cf-timeline__diamond {
		position: absolute;
		top: 50%;
		z-index: 1;
		width: 10px;
		height: 10px;
		margin: -5px 0 0 -5px;
		box-sizing: border-box;
		border: 1.5px solid var(--cf-ink, #1b1d22);
		background: var(--cf-panel, #ffffff);
		transform: rotate(45deg);
		cursor: pointer;
		touch-action: none;
	}

	.cf-timeline__diamond--summary {
		width: 8px;
		height: 8px;
		margin: -4px 0 0 -4px;
		background: var(--cf-muted, #575d6b);
	}

	.cf-timeline__diamond--eased {
		border-radius: 2px;
	}

	.cf-timeline__diamond--selected {
		border-color: var(--cf-accent, #3446c7);
		background: var(--cf-accent, #3446c7);
		box-shadow: 0 0 0 2px var(--cf-panel, #ffffff);
	}

	.cf-timeline__playhead {
		position: absolute;
		top: 0;
		bottom: 0;
		z-index: 3;
		width: 2px;
		margin-left: -1px;
		background: var(--cf-danger, #b3261e);
		pointer-events: none;
	}

	.cf-timeline__marquee {
		position: absolute;
		z-index: 5;
		border: 1px solid var(--cf-accent, #3446c7);
		background: color-mix(in srgb, var(--cf-accent, #3446c7) 12%, transparent);
		pointer-events: none;
	}

	.cf-timeline__popover {
		position: absolute;
		top: 36px;
		right: 8px;
		z-index: 10;
		max-width: calc(100% - 16px);
	}

	.cf-timeline--narrow .cf-timeline__popover {
		left: 4px;
		right: 4px;
	}
</style>
