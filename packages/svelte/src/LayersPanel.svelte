<!--
@component
Layers panel (CF-208): the active scene as a tree, layers → groups →
elements, listed **front to back** (the top-most layer and element first, as
in design tools). The document stores children back to front, so the first
row of a layer is its last child; every reorder here maps to core `moveNode`
/ `moveLayer` indices accordingly (`planTreeDrop`, `planTreeNudge`).

Each row shows a type icon, the name (or the localised type), guide layers,
masks and masked elements, and Visible / Locked toggles for layers and
elements (each toggle is one undo step). Selection follows the stage both
ways: click selects, Shift or Ctrl/Cmd-click adds or removes (as Shift-click
does on the stage); selecting on the stage highlights the rows, opens the
groups around them and scrolls the first one into view. Locked elements can
be selected here (to unlock them) but not on the stage.

Tree semantics: `role="tree"` (`aria-multiselectable`), flat `treeitem`s with
`aria-level`, `aria-setsize`, `aria-posinset`, `aria-expanded` and
`aria-selected`, one tab stop (roving tabindex). Keys: Up/Down/Home/End move,
Right/Left open, close or go to the parent, Enter/Space select (with Shift or
Ctrl/Cmd: add or remove), F2 renames (Enter commits, Escape cancels, an empty
name goes back to the type name), Alt+Up/Down bring forward / send backward,
Alt+Right moves into the group above, Alt+Left out of its group, Delete
removes. Rows can be dragged: onto the upper or lower edge of a row to go in
front of or behind it, onto the middle of a group or layer to go inside it.
The toolbar repeats these actions for the current row (each button's
description names that row) and adds Group / Ungroup for the selection and
Add layer (an empty layer on top, so a scene whose last layer was removed can
be used again). A locked layer, or one holding locked elements, is not
removed (as the stage never deletes locked elements). Every change is one undo
step.

Use it inside `<Studio>` or `<EditorProvider>` (or pass `editor`).
-->
<script lang="ts">
	import {
		layerHasLocks,
		layerTreeRows,
		planTreeDrop,
		planTreeNudge,
		treeAncestors,
		type Editor,
		type LayerTreeRow,
		type Node,
		type TreeDropPosition,
		type TreeMove
	} from '@canvasforge/editor';
	import { tick, untrack } from 'svelte';
	import { useEditor } from './context.js';
	import { formatMessage, resolveMessages, type MessageOverrides } from './messages.js';

	interface Props {
		/** The editor; default the one from `useEditor()`. */
		editor?: Editor;
		/** Message overrides. */
		messages?: MessageOverrides;
		/** Heading level of the panel title (1-6). Default 3. */
		headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
		/** Optional callback to edit a layer with AI. */
		onAiEditLayer?: (layerId: string) => void;
		/** Optional callback to decompose a layer into sub-layers. */
		onDecomposeLayer?: (layerId: string) => void;
		/** Optional callback to export a layer as PNG. */
		onExportLayerPng?: (layerId: string) => void;
	}

	const {
		editor: editorProp,
		messages,
		headingLevel = 3,
		onAiEditLayer,
		onDecomposeLayer,
		onExportLayerPng
	}: Props = $props();
	const contextEditor = untrack(() => editorProp) === undefined ? useEditor() : undefined;
	const editor = $derived(editorProp ?? contextEditor!);

	const m = $derived(resolveMessages(messages));
	const headingTag = $derived(`h${Math.min(6, Math.max(1, Math.round(headingLevel) || 3))}`);
	const uid = $props.id();
	const document = $derived($editor.document);
	const sceneId = $derived($editor.activeSceneId);
	const scene = $derived(document.scenes.find((item) => item.id === sceneId));
	const selection = $derived($editor.selection);
	const playing = $derived($editor.playing);
	const selected = $derived(new Set(selection));

	/** Groups and layers whose children are hidden in the panel. */
	let collapsed: ReadonlySet<string> = $state.raw(new Set());
	/** The previous rows, so unchanged rows keep their object (and their DOM) across edits. */
	let previousRows: readonly LayerTreeRow[] = [];
	const rows = $derived.by(() => {
		const next = scene ? layerTreeRows(scene, collapsed, previousRows) : [];
		previousRows = next;
		return next;
	});
	/** Names of every node of the scene (for "masked by {name}"). */
	const nodeNames = $derived.by(() => {
		const entries: [string, string][] = [];
		const visit = (nodes: readonly Node[]): void => {
			for (const node of nodes) {
				entries.push([node.id, nodeName(node)]);
				if (node.type === 'group') visit(node.children);
			}
		};
		for (const layer of scene?.layers ?? []) visit(layer.children);
		return new Map(entries);
	});

	/** The row that is the tree's tab stop (and the toolbar's target). */
	let current: string | null = $state(null);
	const currentRow = $derived(rows.find((row) => row.id === current) ?? rows[0]);
	/** Id of the description naming the row the toolbar acts on. */
	const targetId = $derived(currentRow ? `${uid}-target` : undefined);
	let renaming: string | null = $state(null);
	let renameDraft = $state('');
	let tree: HTMLElement | undefined = $state();
	let dragId: string | null = $state(null);
	let dropAt: { id: string; position: TreeDropPosition } | null = $state(null);
	let status = $state('');

	function capitalize(text: string): string {
		return text.charAt(0).toLocaleUpperCase() + text.slice(1);
	}

	function nodeName(node: Node): string {
		if (node.name) return node.name;
		if (node.type === 'shape') return m.elementKinds[node.shape];
		if (node.type === 'procedural') return m.proceduralPresets[node.preset] ?? capitalize(m.nodeTypes.procedural);
		if (node.type === 'model3d' && node.source.kind === 'primitive') return m.elementKinds[node.source.shape];
		return capitalize(m.nodeTypes[node.type]);
	}

	function rowName(row: LayerTreeRow): string {
		if (row.layer) return row.layer.name || formatMessage(m.untitledLayer, { number: row.docIndex + 1 });
		return nodeName(row.node!);
	}

	function rowType(row: LayerTreeRow): string {
		if (row.layer) return row.guide ? m.guideLayerType : m.layerType;
		const node = row.node!;
		return node.type === 'shape' ? m.elementKinds[node.shape].toLocaleLowerCase() : m.nodeTypes[node.type];
	}

	function rowVisible(row: LayerTreeRow): boolean {
		return (row.layer ?? row.node)!.visible;
	}

	function rowLocked(row: LayerTreeRow): boolean {
		return (row.layer ?? row.node)!.locked;
	}

	function rowLabel(row: LayerTreeRow): string {
		const states: string[] = [];
		if (!rowVisible(row)) states.push(m.stateHidden);
		if (rowLocked(row)) states.push(m.stateLocked);
		if (row.masks > 0) states.push(formatMessage(m.stateMask, { count: row.masks }));
		if (row.maskedBy !== null) states.push(formatMessage(row.maskInverse ? m.stateMaskedInverse : m.stateMasked, { name: nodeNames.get(row.maskedBy) ?? row.maskedBy }));
		return formatMessage(m.treeItem, { name: rowName(row), type: rowType(row), states: states.length > 0 ? `, ${states.join(', ')}` : '' });
	}

	/** Run an edit; a refused one is reported in the panel's status line, never thrown into Svelte. */
	function run(action: () => unknown): void {
		try {
			action();
			status = '';
		} catch (error) {
			status = formatMessage(m.editFailed, { error: error instanceof Error ? error.message : String(error) });
		}
	}

	function rowElement(id: string): HTMLElement | null {
		return tree?.querySelector<HTMLElement>(`[data-cf-row="${CSS.escape(id)}"]`) ?? null;
	}

	async function focusRow(id: string | undefined): Promise<void> {
		if (id === undefined) return;
		current = id;
		await tick();
		rowElement(id)?.focus({ preventScroll: false });
	}

	function setCollapsed(id: string, closed: boolean): void {
		if (collapsed.has(id) === closed) return;
		collapsed = new Set(closed ? [...collapsed, id] : [...collapsed].filter((item) => item !== id));
	}

	// The tab stop follows the stage selection when focus is elsewhere; groups around a node selected
	// on the stage open, and the row scrolls into view.
	let followed: readonly string[] = [];
	$effect.pre(() => {
		void editor;
		untrack(() => {
			collapsed = new Set();
			previousRows = [];
			current = null;
			renaming = null;
			renameDraft = '';
			dragId = null;
			dropAt = null;
			status = '';
			followed = [];
		});
	});
	$effect(() => {
		const ids = selection;
		const doc = document;
		if (ids === followed) return;
		followed = ids;
		const first = ids[0];
		if (first === undefined) return;
		untrack(() => {
			const ancestors = treeAncestors(doc, first).filter((id) => collapsed.has(id));
			if (ancestors.length > 0) {
				collapsed = new Set([...collapsed].filter((id) => !ancestors.includes(id)));
			}
			if (!tree?.contains(window.document.activeElement)) current = first;
			void tick().then(() => revealRow(first));
		});
	});

	/**
	 * Scroll the tree (only the tree: not the panel or the page around it, which would move the
	 * stage on narrow layouts) so the row of `id` is visible.
	 */
	function revealRow(id: string): void {
		const element = rowElement(id);
		if (!tree || !element) return;
		const box = tree.getBoundingClientRect();
		const target = element.getBoundingClientRect();
		if (target.top < box.top) tree.scrollTop -= box.top - target.top;
		else if (target.bottom > box.bottom) tree.scrollTop += Math.min(target.bottom - box.bottom, target.top - box.top);
	}

	function select(row: LayerTreeRow, extend: boolean): void {
		current = row.id;
		if (row.kind !== 'node') return;
		if (!extend) {
			editor.select([row.id]);
			return;
		}
		editor.select(selected.has(row.id) ? selection.filter((id) => id !== row.id) : [...selection, row.id]);
	}

	function toggleVisible(row: LayerTreeRow): void {
		run(() => {
			if (row.layer) editor.commands.updateLayer(row.id, { visible: !row.layer.visible });
			else editor.commands.setNodesProps([{ id: row.id, patch: { visible: !row.node!.visible } }], { label: 'set-visibility' });
		});
	}

	function toggleLocked(row: LayerTreeRow): void {
		run(() => {
			if (row.layer) editor.commands.updateLayer(row.id, { locked: !row.layer.locked });
			else editor.commands.setNodesProps([{ id: row.id, patch: { locked: !row.node!.locked } }], { label: 'set-lock' });
		});
	}

	async function startRename(row: LayerTreeRow): Promise<void> {
		renaming = row.id;
		renameDraft = row.layer ? row.layer.name : (row.node!.name ?? '');
		await tick();
		const input = tree?.querySelector<HTMLInputElement>('[data-cf-rename]');
		input?.focus();
		input?.select();
	}

	async function finishRename(commit: boolean): Promise<void> {
		const id = renaming;
		if (id === null) return;
		renaming = null;
		const row = rows.find((item) => item.id === id);
		if (commit && row) {
			const name = renameDraft.slice(0, 200);
			run(() => {
				if (row.layer) {
					if (name !== row.layer.name) editor.commands.updateLayer(id, { name: name.trim() === '' ? '' : name });
				} else if (name !== (row.node!.name ?? '')) {
					editor.commands.setNodesProps([{ id, patch: { name: name.trim() === '' ? undefined : name } }], { label: 'rename' });
				}
			});
		}
		await focusRow(id);
	}

	async function move(plan: TreeMove | null, id: string): Promise<void> {
		if (!plan) return;
		run(() => editor.commands.moveInTree(plan));
		await focusRow(id);
	}

	function nudge(row: LayerTreeRow, direction: 'up' | 'down' | 'in' | 'out'): void {
		void move(planTreeNudge(document, sceneId, row.id, direction), row.id);
	}

	function removable(row: LayerTreeRow): boolean {
		return !row.layer || !layerHasLocks(row.layer);
	}

	function remove(row: LayerTreeRow): void {
		if (!removable(row)) {
			status = formatMessage(m.removeLockedLayer, { name: rowName(row) });
			return;
		}
		const index = rows.indexOf(row);
		run(() => {
			if (row.layer) editor.commands.removeLayer(row.id);
			else editor.commands.removeNodes(selected.has(row.id) ? selection : [row.id]);
		});
		// Keep the keyboard user near where they were.
		void tick().then(() => focusRow((rows[Math.min(index, rows.length - 1)] ?? rows[0])?.id));
	}

	function onRowKeydown(event: KeyboardEvent, row: LayerTreeRow): void {
		if (event.target !== event.currentTarget) return;
		const index = rows.indexOf(row);
		let handled = true;
		if (event.altKey && !event.ctrlKey && !event.metaKey) {
			const direction = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowRight: 'in', ArrowLeft: 'out' } as const)[event.key as 'ArrowUp'];
			if (direction !== undefined && !playing) nudge(row, direction);
			else handled = false;
		} else if (event.ctrlKey || event.metaKey) {
			if (event.key === 'Enter' || event.key === ' ') select(row, true);
			else handled = false;
		} else {
			switch (event.key) {
				case 'ArrowDown':
					void focusRow(rows[index + 1]?.id);
					break;
				case 'ArrowUp':
					void focusRow(rows[index - 1]?.id);
					break;
				case 'Home':
					void focusRow(rows[0]?.id);
					break;
				case 'End':
					void focusRow(rows[rows.length - 1]?.id);
					break;
				case 'ArrowRight':
					if (row.expandable && !row.expanded) setCollapsed(row.id, false);
					else if (row.expandable && rows[index + 1]?.parentId === row.id) void focusRow(rows[index + 1]!.id);
					break;
				case 'ArrowLeft':
					if (row.expandable && row.expanded) setCollapsed(row.id, true);
					else if (row.parentId !== null) void focusRow(row.parentId);
					break;
				case 'Enter':
				case ' ':
					if (row.kind === 'layer') setCollapsed(row.id, row.expanded);
					else if (!playing) select(row, event.shiftKey);
					break;
				case 'F2':
					if (!playing) void startRename(row);
					break;
				case 'Delete':
				case 'Backspace':
					if (!playing) remove(row);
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

	function onRowClick(event: MouseEvent, row: LayerTreeRow): void {
		if (playing) {
			current = row.id;
			return;
		}
		select(row, event.shiftKey || event.ctrlKey || event.metaKey);
	}

	function onRenameKeydown(event: KeyboardEvent): void {
		if (event.key === 'Enter') {
			event.preventDefault();
			event.stopPropagation();
			void finishRename(true);
		} else if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			void finishRename(false);
		}
	}

	// Drag and drop ------------------------------------------------------

	const DRAG_TYPE = 'application/x-canvasforge-layer';

	function dropPosition(event: DragEvent, row: LayerTreeRow): TreeDropPosition {
		const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
		const ratio = box.height > 0 ? (event.clientY - box.top) / box.height : 0.5;
		if (row.expandable) return ratio < 0.25 ? 'before' : ratio > 0.75 ? 'after' : 'inside';
		return ratio < 0.5 ? 'before' : 'after';
	}

	function onDragStart(event: DragEvent, row: LayerTreeRow): void {
		if (playing || renaming !== null) {
			event.preventDefault();
			return;
		}
		dragId = row.id;
		event.dataTransfer?.setData(DRAG_TYPE, row.id);
		if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
	}

	function onDragOver(event: DragEvent, row: LayerTreeRow): void {
		if (dragId === null) return;
		const position = dropPosition(event, row);
		if (!planTreeDrop(document, sceneId, dragId, row.id, position)) {
			dropAt = null;
			return;
		}
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
		dropAt = { id: row.id, position };
	}

	function onDrop(event: DragEvent, row: LayerTreeRow): void {
		const id = dragId ?? event.dataTransfer?.getData(DRAG_TYPE) ?? null;
		dragId = null;
		dropAt = null;
		if (id === null || id === '') return;
		event.preventDefault();
		const position = dropPosition(event, row);
		if (position === 'inside') setCollapsed(row.id, false);
		void move(planTreeDrop(document, sceneId, id, row.id, position), id);
	}

	function onDragEnd(): void {
		dragId = null;
		dropAt = null;
	}

	// Toolbar --------------------------------------------------------------

	const canGroup = $derived(!playing && selection.length > 0 && editor.interaction !== null);
	const canUngroup = $derived(!playing && selection.some((id) => rows.find((row) => row.id === id)?.node?.type === 'group'));

	function addLayer(): void {
		const id = sceneId;
		let added: string | undefined;
		run(() => {
			added = editor.commands.addLayer(id);
		});
		if (added !== undefined) void focusRow(added);
	}

	async function runSelection(command: 'group' | 'ungroup'): Promise<void> {
		editor.interaction?.execute({ type: command });
		await tick();
		if (selection[0] !== undefined) current = selection[0];
	}

	const activeLayer = $derived.by(() => {
		if (!scene || scene.layers.length === 0) return undefined;
		const row = rows.find((item) => item.id === current);
		if (row?.layer) return row.layer;
		if (row?.layerId) return scene.layers.find((item) => item.id === row.layerId);
		return scene.layers[scene.layers.length - 1];
	});

	function setLayerParallax(layerId: string, value: number): void {
		if (playing || !Number.isFinite(value)) return;
		const clamped = Math.min(4, Math.max(0, Math.round(value * 100) / 100));
		run(() => {
			editor.commands.updateLayer(layerId, { parallax: clamped });
		});
	}
</script>

{#snippet typeIcon(row: LayerTreeRow)}
	<svg class="cf-layers__icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
		{#if row.layer}<path d="M8 2 L14 5 L8 8 L2 5 Z M2 8 L8 11 L14 8 M2 11 L8 14 L14 11" />
		{:else if row.node?.type === 'group'}<path d="M2 4 H6 L7.5 5.5 H14 V13 H2 Z" />
		{:else if row.node?.type === 'shape' && row.node.shape === 'ellipse'}<ellipse cx="8" cy="8" rx="6" ry="5" />
		{:else if row.node?.type === 'shape' && row.node.shape === 'star'}<path d="M8 2 L9.8 6 L14 6.3 L10.8 9 L11.8 13.5 L8 11 L4.2 13.5 L5.2 9 L2 6.3 L6.2 6 Z" />
		{:else if row.node?.type === 'shape' && row.node.shape === 'polygon'}<path d="M8 2 L13.5 5 V11 L8 14 L2.5 11 V5 Z" />
		{:else if row.node?.type === 'shape'}<rect x="2.5" y="4" width="11" height="8" rx="1" />
		{:else if row.node?.type === 'path'}<path d="M3 13 C5 3 11 13 13 3" />
		{:else if row.node?.type === 'text'}<path d="M3 3.5 H13 M8 3.5 V13" />
		{:else if row.node?.type === 'image'}<path d="M2.5 3.5 H13.5 V12.5 H2.5 Z M4 11 L7 7.5 L9.5 10 L11 8.5 L12.5 11" />
		{:else if row.node?.type === 'svg'}<path d="M4 2.5 H9.5 L12.5 5.5 V13.5 H4 Z M6 9 L7.5 11 L10 7" />
		{:else if row.node?.type === 'video'}<path d="M2 3.5 H14 V12.5 H2 Z M6.5 6 L10 8 L6.5 10 Z" />
		{:else if row.node?.type === 'audio'}<path d="M2.5 6 H5 L8.5 3 V13 L5 10 H2.5 Z M10.5 5.5 C12 7 12 9 10.5 10.5 M12.5 3.5 C15 6 15 10 12.5 12.5" />
		{:else}<circle cx="8" cy="8" r="5.5" />{/if}
	</svg>
{/snippet}

<section class="cf-layers" aria-labelledby="{uid}-title">
	<svelte:element this={headingTag} id="{uid}-title" class="cf-layers__title">{m.layersPanel}</svelte:element>
	<div class="cf-layers__toolbar" role="group" aria-label={m.layersActions}>
		<button type="button" class="cf-layers__tool" aria-describedby={targetId} disabled={playing || !currentRow} onclick={() => currentRow && void startRename(currentRow)}>{m.rename}</button>
		<button type="button" class="cf-layers__tool" aria-describedby={targetId} aria-pressed={currentRow ? rowVisible(currentRow) : false} disabled={playing || !currentRow} onclick={() => currentRow && toggleVisible(currentRow)}>{m.showHide}</button>
		<button type="button" class="cf-layers__tool" aria-describedby={targetId} aria-pressed={currentRow ? rowLocked(currentRow) : false} disabled={playing || !currentRow} onclick={() => currentRow && toggleLocked(currentRow)}>{m.lockUnlock}</button>
		<button type="button" class="cf-layers__tool" aria-describedby={targetId} aria-keyshortcuts="Alt+ArrowUp" disabled={playing || !currentRow || !planTreeNudge(document, sceneId, currentRow.id, 'up')} onclick={() => currentRow && nudge(currentRow, 'up')}>{m.bringForward}</button>
		<button type="button" class="cf-layers__tool" aria-describedby={targetId} aria-keyshortcuts="Alt+ArrowDown" disabled={playing || !currentRow || !planTreeNudge(document, sceneId, currentRow.id, 'down')} onclick={() => currentRow && nudge(currentRow, 'down')}>{m.sendBackward}</button>
		<button type="button" class="cf-layers__tool" aria-describedby={targetId} aria-keyshortcuts="Delete" disabled={playing || !currentRow || !removable(currentRow)} onclick={() => currentRow && remove(currentRow)}>{m.removeItem}</button>
		<button type="button" class="cf-layers__tool" aria-keyshortcuts="Control+G Meta+G" disabled={!canGroup} onclick={() => runSelection('group')}>{m.groupSelection}</button>
		<button type="button" class="cf-layers__tool" aria-keyshortcuts="Control+Shift+G Meta+Shift+G" disabled={!canUngroup} onclick={() => runSelection('ungroup')}>{m.ungroupSelection}</button>
		<button type="button" class="cf-layers__tool" disabled={playing || !scene} onclick={addLayer}>{m.addLayer}</button>
		{#if currentRow}<span id="{uid}-target" class="cf-layers__hidden">{formatMessage(m.layersTarget, { name: rowName(currentRow) })}</span>{/if}
	</div>
	{#if rows.length === 0}
		<p class="cf-layers__empty">{m.emptyScene}</p>
	{/if}
	<div
		class="cf-layers__tree"
		role="tree"
		aria-labelledby="{uid}-title"
		aria-describedby="{uid}-help"
		aria-multiselectable="true"
		bind:this={tree}
		data-cf-layers-tree=""
	>
		{#each rows as row (row.id)}
			{@const isSelected = selected.has(row.id)}
			{@const isCurrent = row.id === (currentRow?.id ?? null)}
			<div
				class="cf-layers__row"
				class:cf-layers__row--layer={row.kind === 'layer'}
				class:cf-layers__row--guide={row.guide}
				class:cf-layers__row--selected={isSelected}
				class:cf-layers__row--dimmed={row.hiddenByParent || !rowVisible(row)}
				class:cf-layers__row--drop-before={dropAt?.id === row.id && dropAt.position === 'before'}
				class:cf-layers__row--drop-after={dropAt?.id === row.id && dropAt.position === 'after'}
				class:cf-layers__row--drop-inside={dropAt?.id === row.id && dropAt.position === 'inside'}
				role="treeitem"
				aria-level={row.level}
				aria-setsize={row.setSize}
				aria-posinset={row.position}
				aria-expanded={row.expandable ? row.expanded : undefined}
				aria-selected={row.kind === 'node' ? isSelected : undefined}
				aria-label={rowLabel(row)}
				tabindex={isCurrent ? 0 : -1}
				draggable={renaming === null && !playing}
				data-cf-row={row.id}
				style:padding-inline-start="{(row.level - 1) * 14 + 4}px"
				onclick={(event) => onRowClick(event, row)}
				ondblclick={() => !playing && void startRename(row)}
				onkeydown={(event) => onRowKeydown(event, row)}
				onfocus={() => (current = row.id)}
				ondragstart={(event) => onDragStart(event, row)}
				ondragover={(event) => onDragOver(event, row)}
				ondragleave={(event) => {
					if (dropAt?.id === row.id && !(event.relatedTarget instanceof globalThis.Node && event.currentTarget.contains(event.relatedTarget))) dropAt = null;
				}}
				ondrop={(event) => onDrop(event, row)}
				ondragend={onDragEnd}
			>
				{#if row.expandable}
					<button
						type="button"
						class="cf-layers__expander"
						tabindex="-1"
						aria-label={formatMessage(row.expanded ? m.collapseItem : m.expandItem, { name: rowName(row) })}
						onclick={(event) => {
							event.stopPropagation();
							setCollapsed(row.id, row.expanded);
						}}><span aria-hidden="true">{row.expanded ? '▾' : '▸'}</span></button
					>
				{:else}
					<span class="cf-layers__expander" aria-hidden="true"></span>
				{/if}
				{@render typeIcon(row)}
				{#if renaming === row.id}
					<input
						class="cf-layers__rename"
						aria-label={formatMessage(m.renameItem, { name: rowName(row) })}
						maxlength="200"
						data-cf-rename=""
						bind:value={renameDraft}
						onkeydown={onRenameKeydown}
						onblur={() => void finishRename(true)}
						onclick={(event) => event.stopPropagation()}
					/>
				{:else}
					<span class="cf-layers__name" aria-hidden="true">{rowName(row)}</span>
				{/if}
				{#if row.guide && row.kind === 'layer'}<span class="cf-layers__badge" aria-hidden="true" title={m.guideLayerType}>G</span>{/if}
				{#if row.kind === 'layer' && row.layer?.parallax !== undefined && row.layer.parallax !== 1}
					<span class="cf-layers__badge cf-layers__badge--parallax" aria-hidden="true" title="{m.layerParallax}: {row.layer.parallax}">{row.layer.parallax}×</span>
				{/if}
				{#if row.masks > 0}<span class="cf-layers__badge" aria-hidden="true" title={formatMessage(m.stateMask, { count: row.masks })}>M</span>{/if}
				{#if row.maskedBy !== null}<span class="cf-layers__badge cf-layers__badge--masked" aria-hidden="true" title={formatMessage(row.maskInverse ? m.stateMaskedInverse : m.stateMasked, { name: nodeNames.get(row.maskedBy) ?? row.maskedBy })}>◐</span>{/if}
				<button
					type="button"
					class="cf-layers__toggle"
					tabindex="-1"
					aria-pressed={rowVisible(row)}
					aria-label={formatMessage(m.toggleVisible, { name: rowName(row) })}
					disabled={playing}
					data-cf-toggle="visible"
					onclick={(event) => {
						event.stopPropagation();
						toggleVisible(row);
					}}
				>
					<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
						{#if rowVisible(row)}<path d="M1.5 8 C4 3.5 12 3.5 14.5 8 C12 12.5 4 12.5 1.5 8 Z" /><circle cx="8" cy="8" r="2" />{:else}<path d="M1.5 8 C4 3.5 12 3.5 14.5 8 C12 12.5 4 12.5 1.5 8 Z M3 13 L13 3" />{/if}
					</svg>
				</button>
				<button
					type="button"
					class="cf-layers__toggle"
					tabindex="-1"
					aria-pressed={rowLocked(row)}
					aria-label={formatMessage(m.toggleLocked, { name: rowName(row) })}
					disabled={playing}
					data-cf-toggle="locked"
					onclick={(event) => {
						event.stopPropagation();
						toggleLocked(row);
					}}
				>
					<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
						{#if rowLocked(row)}<path d="M4 7.5 H12 V14 H4 Z M5.5 7.5 V5 A2.5 2.5 0 0 1 10.5 5 V7.5" />{:else}<path d="M4 7.5 H12 V14 H4 Z M5.5 7.5 V5 A2.5 2.5 0 0 1 10.5 4" />{/if}
					</svg>
				</button>
			</div>
		{/each}
	</div>
	{#if activeLayer}
		{@const parallaxVal = activeLayer.parallax ?? 1}
		<div class="cf-layers__controls" data-cf-layer-controls={activeLayer.id}>
			<div class="cf-layers__parallax">
				<label class="cf-layers__parallax-label" for="{uid}-parallax">{m.layerParallax}</label>
				<input
					id="{uid}-parallax"
					class="cf-layers__parallax-range"
					type="range"
					min="0"
					max="4"
					step="0.1"
					value={parallaxVal}
					disabled={playing}
					data-cf-layer-parallax=""
					oninput={(event) => setLayerParallax(activeLayer.id, Number((event.currentTarget as HTMLInputElement).value))}
				/>
				<input
					class="cf-layers__parallax-number"
					type="number"
					min="0"
					max="4"
					step="0.1"
					aria-label={m.layerParallax}
					value={parallaxVal}
					disabled={playing}
					onchange={(event) => setLayerParallax(activeLayer.id, Number((event.currentTarget as HTMLInputElement).value))}
				/>
			</div>
			<div class="cf-layers__presets" role="group" aria-label={m.layerParallax}>
				<button
					type="button"
					class="cf-layers__preset"
					class:cf-layers__preset--active={Math.abs(parallaxVal - 0.3) < 0.01}
					disabled={playing}
					data-cf-parallax-preset="bg"
					onclick={() => setLayerParallax(activeLayer.id, 0.3)}>{m.parallaxBgPreset} 0.3</button
				>
				<button
					type="button"
					class="cf-layers__preset"
					class:cf-layers__preset--active={Math.abs(parallaxVal - 0.7) < 0.01}
					disabled={playing}
					data-cf-parallax-preset="mg"
					onclick={() => setLayerParallax(activeLayer.id, 0.7)}>{m.parallaxMgPreset} 0.7</button
				>
				<button
					type="button"
					class="cf-layers__preset"
					class:cf-layers__preset--active={Math.abs(parallaxVal - 1.1) < 0.01}
					disabled={playing}
					data-cf-parallax-preset="fg"
					onclick={() => setLayerParallax(activeLayer.id, 1.1)}>{m.parallaxFgPreset} 1.1</button
				>
			</div>
			{#if onAiEditLayer || onDecomposeLayer || onExportLayerPng}
				<div class="cf-layers__actions">
					{#if onAiEditLayer}
						<button type="button" class="cf-layers__action" disabled={playing} data-cf-layer-action="ai-edit" onclick={() => onAiEditLayer(activeLayer.id)}>
							{m.layerAiEdit}
						</button>
					{/if}
					{#if onDecomposeLayer}
						<button type="button" class="cf-layers__action" disabled={playing} data-cf-layer-action="decompose" onclick={() => onDecomposeLayer(activeLayer.id)}>
							{m.layerDecompose}
						</button>
					{/if}
					{#if onExportLayerPng}
						<button type="button" class="cf-layers__action" disabled={playing} data-cf-layer-action="export-png" onclick={() => onExportLayerPng(activeLayer.id)}>
							{m.layerExportPng}
						</button>
					{/if}
				</div>
			{/if}
		</div>
	{/if}
	<p id="{uid}-help" class="cf-layers__hidden">{m.layersHelp}</p>
	<p class="cf-layers__status" role="status">{status}</p>
</section>

<style>
	.cf-layers {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}

	.cf-layers__title {
		margin: 0;
		font-size: 0.8125rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		text-transform: uppercase;
		color: var(--cf-muted, #575d6b);
	}

	.cf-layers__toolbar {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}

	.cf-layers__controls {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding-top: 6px;
		border-top: 1px solid var(--cf-border, #d8dce3);
	}

	.cf-layers__parallax {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 0.75rem;
	}

	.cf-layers__parallax-label {
		color: var(--cf-muted, #575d6b);
		white-space: nowrap;
	}

	.cf-layers__parallax-range {
		flex: 1 1 auto;
		min-width: 0;
	}

	.cf-layers__parallax-number {
		width: 48px;
		font: inherit;
		padding: 2px 4px;
		border: 1px solid var(--cf-border, #d8dce3);
		border-radius: 4px;
		background: var(--cf-surface, #ffffff);
		color: inherit;
	}

	.cf-layers__presets,
	.cf-layers__actions {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}

	.cf-layers__preset,
	.cf-layers__action {
		font: inherit;
		font-size: 0.75rem;
		padding: 2px 6px;
		border: 1px solid var(--cf-border, #d8dce3);
		border-radius: 4px;
		background: var(--cf-surface, #ffffff);
		color: inherit;
		cursor: pointer;
	}

	.cf-layers__preset--active {
		border-color: var(--cf-focus, #1a5fd1);
		font-weight: 600;
	}

	.cf-layers__tool {
		min-height: 26px;
		padding: 2px 8px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 4px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		font-size: 0.75rem;
		cursor: pointer;
	}

	.cf-layers__tool[aria-pressed='true'] {
		border-color: var(--cf-accent, #3446c7);
		box-shadow: inset 0 0 0 1px var(--cf-accent, #3446c7);
	}

	.cf-layers__tool:disabled {
		color: var(--cf-muted, #575d6b);
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-layers__tool:focus-visible,
	.cf-layers__row:focus-visible,
	.cf-layers__rename:focus-visible {
		outline: 2px solid var(--cf-focus, #1a5fd1);
		outline-offset: -2px;
	}

	.cf-layers__tree {
		flex: 1 1 auto;
		/* Never squeezed away in a short panel: the panel scrolls instead. */
		min-height: 120px;
		overflow: auto;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-panel, #ffffff);
		contain: content;
	}

	.cf-layers__row {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 28px;
		padding-inline-end: 4px;
		border-top: 2px solid transparent;
		border-bottom: 2px solid transparent;
		color: var(--cf-ink, #1b1d22);
		font-size: 0.8125rem;
		cursor: default;
		user-select: none;
	}

	.cf-layers__row--layer {
		font-weight: 600;
		background: color-mix(in srgb, var(--cf-bg, #f4f5f7) 70%, transparent);
	}

	.cf-layers__row--guide {
		font-style: italic;
	}

	.cf-layers__row--selected {
		background: color-mix(in srgb, var(--cf-accent, #3446c7) 16%, var(--cf-panel, #ffffff));
		box-shadow: inset 3px 0 0 var(--cf-accent, #3446c7);
	}

	.cf-layers__row--dimmed .cf-layers__name {
		color: var(--cf-muted, #575d6b);
	}

	.cf-layers__row--drop-before {
		border-top-color: var(--cf-accent, #3446c7);
	}

	.cf-layers__row--drop-after {
		border-bottom-color: var(--cf-accent, #3446c7);
	}

	.cf-layers__row--drop-inside {
		box-shadow: inset 0 0 0 2px var(--cf-accent, #3446c7);
	}

	.cf-layers__expander {
		display: inline-grid;
		flex: none;
		place-items: center;
		width: 18px;
		height: 18px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--cf-muted, #575d6b);
		font: inherit;
		cursor: pointer;
	}

	.cf-layers__icon {
		flex: none;
		width: 14px;
		height: 14px;
		fill: none;
		stroke: var(--cf-muted, #575d6b);
		stroke-width: 1.4;
		stroke-linejoin: round;
		stroke-linecap: round;
	}

	.cf-layers__name {
		flex: 1 1 auto;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cf-layers__rename {
		flex: 1 1 auto;
		min-width: 0;
		padding: 1px 4px;
		border: 1px solid var(--cf-accent, #3446c7);
		border-radius: 3px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
	}

	.cf-layers__badge {
		flex: none;
		padding: 0 4px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 3px;
		color: var(--cf-muted, #575d6b);
		font-size: 0.6875rem;
		font-weight: 600;
	}

	.cf-layers__badge--masked {
		border-style: dashed;
	}

	.cf-layers__toggle {
		display: inline-grid;
		flex: none;
		place-items: center;
		width: 22px;
		height: 22px;
		padding: 0;
		border: 0;
		border-radius: 3px;
		background: none;
		color: var(--cf-muted, #575d6b);
		cursor: pointer;
	}

	.cf-layers__toggle[aria-pressed='true'] {
		color: var(--cf-ink, #1b1d22);
	}

	.cf-layers__toggle svg {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.4;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.cf-layers__toggle:disabled {
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-layers__empty,
	.cf-layers__status {
		margin: 0;
		color: var(--cf-muted, #575d6b);
		font-size: 0.75rem;
	}

	.cf-layers__hidden {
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
</style>
