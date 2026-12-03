<!--
@component
Storyboard board (CF-501): every scene of the document as a card in a grid,
in document order, with its picture (the scene at its poster time, drawn by
the editor; see `createScenePictures`), cut number, name, duration, the
transition into it, the camera notes and the action.

- Click a card, or press Enter or Space on it, to select the scene
  (`editor.selectScene`); the active scene's card has `aria-current="true"`.
  Double-click a card to open it (`onopen`, for example to go back to the
  Design view).
- Reorder through `editor.commands.moveScene` (label `move-scene`, one undo
  step per move): drag a card onto another, press Alt with an arrow key on a
  card (Left/Up earlier, Right/Down later, with Home/End to the first or last
  place), or use the "Move cut earlier/later" buttons for the active cut.
  Each move is announced in a polite live region.
- The grid is one tab stop (roving tabindex); arrows move focus between
  cards (Up/Down by a row of the grid), Home/End to the first/last card.
- "Renumber cuts" numbers the cuts (`@canvasforge/storyboard`
  `applyCutNumbers`, label `renumber-cuts`, one undo step); with "Keep set
  numbers" only blank cut numbers are filled (`3A` after `3`).
- Durations follow `timing` (bindable; a select in the header changes it).

Strings come from `messages`; colours from the `--cf-*` custom properties.
-->
<script lang="ts">
	import type { Editor } from '@canvasforge/editor';
	import { applyCutNumbers, ekonteRows, formatTimecode, type TimingMode } from '@canvasforge/storyboard';
	import { tick, untrack } from 'svelte';
	import { formatMessage, resolveMessages, type MessageOverrides } from './messages.js';
	import { createScenePictures, type ScenePictures } from './scene-pictures.js';
	import { cameraSummary, transitionLabel } from './storyboard-labels.js';

	interface Props {
		/** The editor whose document is shown. */
		editor: Editor;
		/** Message overrides. */
		messages?: MessageOverrides;
		/** Heading level of the view title (1-6). Default 2. */
		headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
		/** Duration notation (bindable). Default `seconds`. */
		timing?: TimingMode;
		/** Draw scene pictures (one editor PNG export per changed scene). Default `true`. */
		pictures?: boolean;
		/** Width of a picture in CSS px (also the card width). Default 208. */
		pictureWidth?: number;
		/** Called on a double-click of a card, after it was selected. */
		onopen?: (sceneId: string) => void;
	}

	let { editor, messages, headingLevel = 2, timing = $bindable('seconds'), pictures = true, pictureWidth = 208, onopen }: Props = $props();

	const uid = $props.id();
	const m = $derived(resolveMessages(messages));
	const doc = $derived($editor.document);
	const rows = $derived(ekonteRows(doc));
	const active = $derived($editor.activeSceneIndex);
	const fps = $derived(doc.fps);
	const headingTag = $derived(`h${Math.min(6, Math.max(1, Math.round(headingLevel) || 2))}`);
	const summary = $derived(formatMessage(m.boardSummary, { count: rows.length, duration: formatTimecode($editor.durationMs, fps, timing) }));

	let focusIndex = $state(0);
	let list: HTMLOListElement | undefined = $state();
	let announcement = $state('');
	let keepNumbers = $state(false);
	let dragIndex: number | null = $state(null);
	let dropIndex: number | null = $state(null);
	/** Bumped when a picture is ready, so the cards read the cache again. */
	let pictureVersion = $state(0);

	let cache: ScenePictures | undefined = $state.raw(undefined);
	$effect.pre(() => {
		void editor;
		untrack(() => {
			announcement = '';
			dragIndex = null;
			dropIndex = null;
		});
	});
	$effect(() => {
		const target = editor;
		const width = pictureWidth;
		const next = createScenePictures(target, { width, onchange: () => pictureVersion++ });
		cache = next;
		return () => {
			next.destroy();
			if (cache === next) cache = undefined;
		};
	});
	$effect(() => {
		// Template preview values are drawn into the pictures: redraw when they change.
		void $editor.templatePreview;
		if (pictures) cache?.update(doc, rows.map((row) => row.picture));
	});

	function picture(sceneId: string): { url: string | null; failed: boolean } | undefined {
		void pictureVersion;
		return pictures ? cache?.get(sceneId) : undefined;
	}

	// Follow the active scene unless the user is moving focus inside the grid.
	$effect(() => {
		const index = active;
		if (!list?.contains(document.activeElement)) focusIndex = index;
	});
	$effect(() => {
		if (focusIndex > rows.length - 1) focusIndex = Math.max(0, rows.length - 1);
	});

	function sceneName(index: number): string {
		return rows[index]?.name || formatMessage(m.untitledScene, { number: index + 1 });
	}

	function cardLabel(index: number): string {
		const row = rows[index]!;
		return formatMessage(m.boardCard, { cut: row.cut, name: sceneName(index), duration: formatTimecode(row.time.durationMs, fps, timing), transition: transitionLabel(row.transition, m) });
	}

	function cards(): HTMLButtonElement[] {
		return [...(list?.querySelectorAll<HTMLButtonElement>('.cf-board__card') ?? [])];
	}

	async function focusCard(index: number): Promise<void> {
		focusIndex = Math.min(Math.max(index, 0), rows.length - 1);
		await tick();
		cards()[focusIndex]?.focus();
	}

	/** Cards per grid row, read from the layout (cards on the first row share its top). */
	function columns(): number {
		const all = cards();
		const top = all[0]?.getBoundingClientRect().top;
		if (top === undefined) return 1;
		return Math.max(1, all.filter((card) => Math.abs(card.getBoundingClientRect().top - top) < 2).length);
	}

	function select(index: number): void {
		const row = rows[index];
		if (!row) return;
		focusIndex = index;
		try {
			editor.selectScene(row.sceneId);
		} catch (error) {
			console.error(error);
		}
	}

	/** Move the cut at `from` to `to` (one `move-scene` step) and announce it; focus follows the card. */
	async function moveCut(from: number, to: number, keepFocus: boolean): Promise<void> {
		const row = rows[from];
		const target = Math.min(Math.max(to, 0), rows.length - 1);
		if (!row || target === from) return;
		try {
			editor.commands.moveScene(row.sceneId, target);
		} catch (error) {
			announcement = formatMessage(m.editRefused, { error: error instanceof Error ? error.message : String(error) });
			return;
		}
		announcement = formatMessage(m.cutMoved, { cut: row.cut, position: target + 1, total: rows.length });
		if (keepFocus) await focusCard(target);
		else focusIndex = target;
	}

	function onKeydown(event: KeyboardEvent, index: number): void {
		if (event.ctrlKey || event.metaKey) return;
		const cols = columns();
		if (event.altKey) {
			const to = { ArrowLeft: index - 1, ArrowUp: index - 1, ArrowRight: index + 1, ArrowDown: index + 1, Home: 0, End: rows.length - 1 }[event.key];
			if (to === undefined) return;
			event.preventDefault();
			void moveCut(index, to, true);
			return;
		}
		const to = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index - cols, ArrowDown: index + cols, Home: 0, End: rows.length - 1 }[event.key];
		if (to === undefined) return;
		event.preventDefault();
		if (to < 0 || to > rows.length - 1) return;
		void focusCard(to);
	}

	function renumber(): void {
		try {
			announcement = applyCutNumbers(editor.store, { locked: keepNumbers }) ? m.cutsRenumbered : m.cutsAlreadyNumbered;
		} catch (error) {
			announcement = formatMessage(m.editRefused, { error: error instanceof Error ? error.message : String(error) });
		}
	}

	function onDragStart(event: DragEvent, index: number): void {
		dragIndex = index;
		if (event.dataTransfer) {
			event.dataTransfer.effectAllowed = 'move';
			event.dataTransfer.setData('text/plain', rows[index]?.sceneId ?? '');
		}
	}

	function onDragOver(event: DragEvent, index: number): void {
		if (dragIndex === null) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
		dropIndex = index;
	}

	function onDrop(event: DragEvent, index: number): void {
		if (dragIndex === null) return;
		event.preventDefault();
		const from = dragIndex;
		dragIndex = null;
		dropIndex = null;
		void moveCut(from, index, false);
	}

	function onDragEnd(): void {
		dragIndex = null;
		dropIndex = null;
	}
</script>

<section class="cf-board" aria-labelledby="{uid}-title">
	<div class="cf-board__header">
		<svelte:element this={headingTag} id="{uid}-title" class="cf-board__title">{m.boardTitle}</svelte:element>
		<span class="cf-board__summary">{summary}</span>
		<label class="cf-board__field">
			<span>{m.timingMode}</span>
			<select class="cf-board__select" bind:value={timing}>
				<option value="seconds">{m.timingSeconds}</option>
				<option value="sec_frames">{m.timingSecFrames}</option>
			</select>
		</label>
		<div class="cf-board__group" role="group" aria-label={m.cutNumbering}>
			<label class="cf-board__check"><input type="checkbox" bind:checked={keepNumbers} /> {m.keepCutNumbers}</label>
			<button type="button" class="cf-board__button" onclick={renumber}>{m.renumberCuts}</button>
		</div>
		<div class="cf-board__group" role="group" aria-label={m.sceneActions}>
			<!-- aria-disabled, not disabled: a control that disables itself under focus would drop keyboard focus to the page
			     when a move reaches either end. A move past the end does nothing (moveCut clamps). -->
			<button type="button" class="cf-board__button" aria-disabled={active <= 0 ? 'true' : undefined} aria-keyshortcuts="Alt+ArrowLeft" onclick={() => void moveCut(active, active - 1, false)}>{m.moveCutEarlier}</button>
			<button type="button" class="cf-board__button" aria-disabled={active >= rows.length - 1 ? 'true' : undefined} aria-keyshortcuts="Alt+ArrowRight" onclick={() => void moveCut(active, active + 1, false)}>{m.moveCutLater}</button>
		</div>
	</div>
	<p id="{uid}-keys" class="cf-board__hint">{m.boardKeys}</p>
	<ol
		class="cf-board__grid"
		style:--cf-board-card={`${pictureWidth}px`}
		aria-label={m.boardCuts}
		aria-describedby="{uid}-keys"
		bind:this={list}
		ondragleave={(event) => {
			if (!event.currentTarget.contains(event.relatedTarget as Node | null)) dropIndex = null;
		}}
	>
		{#each rows as row, index (row.sceneId)}
			{@const pic = picture(row.sceneId)}
			{@const camera = cameraSummary(row.camera, m)}
			<li
				class="cf-board__item"
				class:cf-board__item--drop={dropIndex === index && dragIndex !== index}
				class:cf-board__item--dragging={dragIndex === index}
				draggable="true"
				ondragstart={(event) => onDragStart(event, index)}
				ondragover={(event) => onDragOver(event, index)}
				ondragleave={(event) => {
					if (dropIndex === index && !event.currentTarget.contains(event.relatedTarget as Node | null)) dropIndex = null;
				}}
				ondrop={(event) => onDrop(event, index)}
				ondragend={onDragEnd}
				data-cf-scene={row.sceneId}
			>
				<button
					type="button"
					class="cf-board__card"
					tabindex={index === focusIndex ? 0 : -1}
					aria-current={index === active ? 'true' : undefined}
					aria-label={cardLabel(index)}
					aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
					onclick={() => select(index)}
					ondblclick={() => onopen?.(row.sceneId)}
					onkeydown={(event) => onKeydown(event, index)}
					onfocus={() => (focusIndex = index)}
				>
					<span class="cf-board__picture" style:aspect-ratio={`${row.picture.width} / ${row.picture.height}`} aria-hidden="true">
						{#if pic?.url}
							<img src={pic.url} alt="" draggable="false" />
						{:else if pictures}
							<span class="cf-board__placeholder">{pic?.failed ? m.pictureFailed : m.pictureLoading}</span>
						{/if}
						<span class="cf-board__cut">{row.cut}</span>
						{#if row.reuse}<span class="cf-board__tag">{m.reuseTag}</span>{/if}
					</span>
					<span class="cf-board__name" aria-hidden="true">{sceneName(index)}</span>
					<span class="cf-board__meta" aria-hidden="true">{formatTimecode(row.time.durationMs, fps, timing)} · {transitionLabel(row.transition, m)}</span>
					{#if camera}<span class="cf-board__camera" aria-hidden="true">{camera}</span>{/if}
					{#if row.action}<span class="cf-board__action" aria-hidden="true">{row.action}</span>{/if}
				</button>
			</li>
		{/each}
	</ol>
	<p class="cf-board__visually-hidden" role="status">{announcement}</p>
</section>

<style>
	.cf-board {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
		min-height: 0;
		height: 100%;
		padding: 12px 16px;
		box-sizing: border-box;
		background: var(--cf-bg, #f4f5f7);
		color: var(--cf-ink, #1b1d22);
	}

	.cf-board__header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
	}

	.cf-board__title {
		margin: 0;
		font-size: 1.125em;
	}

	.cf-board__summary,
	.cf-board__hint {
		color: var(--cf-muted, #575d6b);
		font-variant-numeric: tabular-nums;
	}

	.cf-board__hint {
		margin: 0;
		font-size: 0.8125em;
	}

	.cf-board__field,
	.cf-board__check {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.cf-board__group {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	.cf-board__select,
	.cf-board__button {
		min-height: 32px;
		padding: 4px 10px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
	}

	.cf-board__button {
		cursor: pointer;
	}

	.cf-board__button:disabled,
	.cf-board__button[aria-disabled='true'] {
		color: var(--cf-muted, #575d6b);
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-board__grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(var(--cf-board-card, 208px), 1fr));
		align-content: start;
		gap: 12px;
		flex: 1 1 auto;
		min-height: 0;
		margin: 0;
		padding: 4px;
		list-style: none;
		overflow: auto;
	}

	.cf-board__item {
		display: flex;
		border-radius: 10px;
	}

	.cf-board__item--dragging {
		opacity: 0.5;
	}

	.cf-board__item--drop {
		box-shadow: 0 0 0 3px var(--cf-accent, #3446c7);
	}

	.cf-board__card {
		display: flex;
		flex-direction: column;
		gap: 4px;
		width: 100%;
		padding: 8px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 10px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}

	.cf-board__card[aria-current='true'] {
		border-color: var(--cf-accent, #3446c7);
		box-shadow: inset 0 0 0 1px var(--cf-accent, #3446c7);
	}

	.cf-board__card:focus-visible,
	.cf-board__button:focus-visible,
	.cf-board__select:focus-visible,
	.cf-board__check input:focus-visible {
		outline: 3px solid var(--cf-focus, #1a5fd1);
		outline-offset: 2px;
	}

	.cf-board__picture {
		position: relative;
		display: grid;
		place-items: center;
		width: 100%;
		overflow: hidden;
		border-radius: 6px;
		background: var(--cf-stage, #e9ebef);
	}

	.cf-board__picture img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.cf-board__placeholder {
		color: var(--cf-muted, #575d6b);
		font-size: 0.8125em;
	}

	.cf-board__cut,
	.cf-board__tag {
		position: absolute;
		top: 6px;
		min-width: 1.75em;
		padding: 2px 6px;
		border-radius: 999px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font-weight: 600;
		font-size: 0.8125em;
		text-align: center;
		font-variant-numeric: tabular-nums;
	}

	.cf-board__cut {
		left: 6px;
	}

	.cf-board__card[aria-current='true'] .cf-board__cut {
		background: var(--cf-accent, #3446c7);
		color: var(--cf-on-accent, #ffffff);
	}

	.cf-board__tag {
		right: 6px;
		font-weight: 500;
	}

	.cf-board__name {
		overflow: hidden;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cf-board__meta,
	.cf-board__camera {
		color: var(--cf-muted, #575d6b);
		font-size: 0.8125em;
		font-variant-numeric: tabular-nums;
	}

	.cf-board__action {
		display: -webkit-box;
		overflow: hidden;
		font-size: 0.8125em;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
	}

	.cf-board__visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		padding: 0;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
		border: 0;
	}
</style>
