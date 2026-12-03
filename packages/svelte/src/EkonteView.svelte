<!--
@component
Ekonte (絵コンテ) sheet (CF-501): a table with one row per scene, from
`@canvasforge/storyboard` `ekonteRows`: CUT (cut label), PICTURE (the scene
at its poster time; the picture is a button that selects the scene), ACTION /
CAMERA (editable action, then shot size, angle, move and the transition into
the cut), DIALOGUE / SE / BGM (editable dialogue, sound and telop) and TIME
(editable duration, and where the cut starts).

Edits commit when a field changes (blur, or Enter in a one-line field) and
are one undo step each: texts through `updateStoryboardMeta` (label
`update-storyboard`), the duration through `editor.commands.setSceneDuration`
(label `update-scene`). Escape in a field restores the stored value. A
duration is read with `parseDurationInput` in any notation (`3.5`, `3.5s`,
`3+12`, `1:05`); text that cannot be read stays in the field, marked
`aria-invalid` with an error message, and changes nothing; the error goes
when the field is committed, restored with Escape, or rewritten with another
stored value (timing mode, undo, an edit elsewhere). Text fields carry
the schema's length limits as `maxlength`. The active scene's row has
`aria-current="true"`.
-->
<script lang="ts">
	import type { Editor } from '@canvasforge/editor';
	import { ekonteRows, formatTimecode, parseDurationInput, updateStoryboardMeta, type EkonteRow, type TimingMode } from '@canvasforge/storyboard';
	import { untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { formatMessage, resolveMessages, type MessageOverrides } from './messages.js';
	import { createScenePictures, type ScenePictures } from './scene-pictures.js';
	import { cameraSummary, transitionLabel } from './storyboard-labels.js';

	interface Props {
		/** The editor whose document is shown and edited. */
		editor: Editor;
		/** Message overrides. */
		messages?: MessageOverrides;
		/** Heading level of the view title (1-6). Default 2. */
		headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
		/** Duration notation (bindable). Default `seconds`. */
		timing?: TimingMode;
		/** Draw scene pictures (one editor PNG export per changed scene). Default `true`. */
		pictures?: boolean;
		/** Width of a picture in CSS px. Default 176. */
		pictureWidth?: number;
	}

	let { editor, messages, headingLevel = 2, timing = $bindable('seconds'), pictures = true, pictureWidth = 176 }: Props = $props();

	/** Schema limits of the storyboard texts (core `StoryboardMeta`). */
	const LIMITS = { action: 4000, dialogue: 4000, sound: 2000, telop: 1000 } as const;
	type TextField = keyof typeof LIMITS;

	const uid = $props.id();
	const m = $derived(resolveMessages(messages));
	const doc = $derived($editor.document);
	const rows = $derived(ekonteRows(doc));
	const active = $derived($editor.activeSceneIndex);
	const fps = $derived(doc.fps);
	const headingTag = $derived(`h${Math.min(6, Math.max(1, Math.round(headingLevel) || 2))}`);
	const summary = $derived(formatMessage(m.boardSummary, { count: rows.length, duration: formatTimecode($editor.durationMs, fps, timing) }));
	const fieldName = $derived({ action: m.fieldAction, dialogue: m.fieldDialogue, sound: m.fieldSound, telop: m.fieldTelop } as const);

	/**
	 * Scenes whose typed duration could not be read, with the stored value the
	 * field showed then. The error belongs to that value: when the shown value
	 * changes (timing mode, undo, an edit elsewhere) the field is rewritten and
	 * the error goes.
	 */
	const invalid = new SvelteMap<string, string>();
	let status = $state('');
	let pictureVersion = $state(0);

	let cache: ScenePictures | undefined = $state.raw(undefined);
	$effect.pre(() => {
		void editor;
		untrack(() => {
			invalid.clear();
			status = '';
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

	function label(field: string, row: EkonteRow): string {
		return formatMessage(m.fieldInCut, { field, cut: row.cut });
	}

	function refused(error: unknown): void {
		status = formatMessage(m.editRefused, { error: error instanceof Error ? error.message : String(error) });
	}

	function commitText(row: EkonteRow, field: TextField, input: HTMLInputElement | HTMLTextAreaElement): void {
		if (input.value === row[field]) return;
		try {
			updateStoryboardMeta(editor.store, row.sceneId, { [field]: input.value });
			status = '';
		} catch (error) {
			refused(error);
		}
	}

	function shownDuration(row: EkonteRow): string {
		return formatTimecode(row.time.durationMs, fps, timing);
	}

	function setInvalid(row: EkonteRow, on: boolean): void {
		if (on) invalid.set(row.sceneId, shownDuration(row));
		else invalid.delete(row.sceneId);
	}

	function isInvalid(row: EkonteRow, durationText: string): boolean {
		return invalid.get(row.sceneId) === durationText;
	}

	$effect(() => {
		// Drop errors whose field now shows another stored value (or whose scene is gone).
		const shown = new Map(rows.map((row) => [row.sceneId, shownDuration(row)]));
		for (const [sceneId, text] of invalid) if (shown.get(sceneId) !== text) invalid.delete(sceneId);
	});

	function commitDuration(row: EkonteRow, input: HTMLInputElement): void {
		const ms = parseDurationInput(input.value, fps);
		if (ms === null) {
			setInvalid(row, true);
			return;
		}
		setInvalid(row, false);
		try {
			if (ms !== row.time.durationMs) editor.commands.setSceneDuration(row.sceneId, ms);
			status = '';
		} catch (error) {
			refused(error);
		}
		// Show the stored value in the current notation (also when it did not change: `3.5` → `3.5s`).
		input.value = formatTimecode(editor.getState().document.scenes.find((scene) => scene.id === row.sceneId)?.durationMs ?? ms, fps, timing);
	}

	/** Escape restores the stored value; Enter in a one-line field commits it. */
	function onFieldKeydown(event: KeyboardEvent, restore: string, row: EkonteRow): void {
		const input = event.currentTarget as HTMLInputElement | HTMLTextAreaElement;
		if (event.key === 'Escape') {
			event.preventDefault();
			input.value = restore;
			if (input.dataset['cfField'] === 'duration') setInvalid(row, false);
		} else if (event.key === 'Enter' && input instanceof HTMLInputElement) {
			event.preventDefault();
			input.dispatchEvent(new Event('change', { bubbles: true }));
		}
	}

	function select(row: EkonteRow): void {
		try {
			editor.selectScene(row.sceneId);
		} catch (error) {
			console.error(error);
		}
	}
</script>

<section class="cf-ekonte" aria-labelledby="{uid}-title">
	<div class="cf-ekonte__header">
		<svelte:element this={headingTag} id="{uid}-title" class="cf-ekonte__title">{m.ekonteTitle}</svelte:element>
		<span class="cf-ekonte__summary">{summary}</span>
		<label class="cf-ekonte__field">
			<span>{m.timingMode}</span>
			<select class="cf-ekonte__input cf-ekonte__select" bind:value={timing}>
				<option value="seconds">{m.timingSeconds}</option>
				<option value="sec_frames">{m.timingSecFrames}</option>
			</select>
		</label>
		<p class="cf-ekonte__status" role="status">{status}</p>
	</div>
	<!-- The scroll container is focusable so keyboard users can scroll a wide sheet. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="cf-ekonte__scroll" role="group" aria-labelledby="{uid}-title" tabindex="0">
		<table class="cf-ekonte__table">
			<caption class="cf-ekonte__visually-hidden">{m.ekonteCaption}</caption>
			<thead>
				<tr>
					<th scope="col" class="cf-ekonte__col-cut">{m.colCut}</th>
					<th scope="col" class="cf-ekonte__col-picture" style:width={`${pictureWidth + 16}px`}>{m.colPicture}</th>
					<th scope="col">{m.colAction}</th>
					<th scope="col">{m.colDialogue}</th>
					<th scope="col" class="cf-ekonte__col-time">{m.colTime}</th>
				</tr>
			</thead>
			<tbody>
				{#each rows as row, index (row.sceneId)}
					{@const pic = picture(row.sceneId)}
					{@const camera = cameraSummary(row.camera, m)}
					{@const durationText = formatTimecode(row.time.durationMs, fps, timing)}
					<tr class="cf-ekonte__row" aria-current={index === active ? 'true' : undefined} data-cf-scene={row.sceneId}>
						<th scope="row" class="cf-ekonte__cut">
							<span class="cf-ekonte__cut-number">{row.cut}</span>
							{#if row.reuse}<span class="cf-ekonte__tag">{m.reuseTag}</span>{/if}
						</th>
						<td>
							<button type="button" class="cf-ekonte__picture" style:width={`${pictureWidth}px`} style:aspect-ratio={`${row.picture.width} / ${row.picture.height}`} aria-label={formatMessage(m.selectCut, { cut: row.cut })} onclick={() => select(row)}>
								{#if pic?.url}
									<img src={pic.url} alt={formatMessage(m.cutPicture, { cut: row.cut })} />
								{:else if pictures}
									<span class="cf-ekonte__placeholder">{pic?.failed ? m.pictureFailed : m.pictureLoading}</span>
								{/if}
							</button>
							<span class="cf-ekonte__name">{row.name || formatMessage(m.untitledScene, { number: index + 1 })}</span>
						</td>
						<td class="cf-ekonte__stack">
							<textarea class="cf-ekonte__input" rows="3" maxlength={LIMITS.action} aria-label={label(fieldName.action, row)} value={row.action} onchange={(event) => commitText(row, 'action', event.currentTarget)} onkeydown={(event) => onFieldKeydown(event, row.action, row)}></textarea>
							{#if camera}<span class="cf-ekonte__note">{camera}</span>{/if}
							{#if row.transition}<span class="cf-ekonte__note">{transitionLabel(row.transition, m)}</span>{/if}
						</td>
						<td class="cf-ekonte__stack">
							<textarea class="cf-ekonte__input" rows="2" maxlength={LIMITS.dialogue} aria-label={label(fieldName.dialogue, row)} placeholder={fieldName.dialogue} value={row.dialogue} onchange={(event) => commitText(row, 'dialogue', event.currentTarget)} onkeydown={(event) => onFieldKeydown(event, row.dialogue, row)}></textarea>
							<input class="cf-ekonte__input" type="text" maxlength={LIMITS.sound} aria-label={label(fieldName.sound, row)} placeholder={fieldName.sound} value={row.sound} onchange={(event) => commitText(row, 'sound', event.currentTarget)} onkeydown={(event) => onFieldKeydown(event, row.sound, row)} />
							<input class="cf-ekonte__input" type="text" maxlength={LIMITS.telop} aria-label={label(fieldName.telop, row)} placeholder={fieldName.telop} value={row.telop} onchange={(event) => commitText(row, 'telop', event.currentTarget)} onkeydown={(event) => onFieldKeydown(event, row.telop, row)} />
						</td>
						<td class="cf-ekonte__stack cf-ekonte__time">
							<input
								class="cf-ekonte__input cf-ekonte__duration"
								type="text"
								inputmode="decimal"
								data-cf-field="duration"
								aria-label={label(m.cutDuration, row)}
								aria-invalid={isInvalid(row, durationText) ? 'true' : undefined}
								aria-describedby={isInvalid(row, durationText) ? `${uid}-error-${index}` : undefined}
								value={durationText}
								onchange={(event) => commitDuration(row, event.currentTarget)}
								onkeydown={(event) => onFieldKeydown(event, durationText, row)}
							/>
							{#if isInvalid(row, durationText)}<span id="{uid}-error-{index}" class="cf-ekonte__error">{m.durationInvalid}</span>{/if}
							<span class="cf-ekonte__note">{formatMessage(m.cutStart, { time: formatTimecode(row.time.startMs, fps, timing) })}</span>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</section>

<style>
	.cf-ekonte {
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

	.cf-ekonte__header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
	}

	.cf-ekonte__title {
		margin: 0;
		font-size: 1.125em;
	}

	.cf-ekonte__summary,
	.cf-ekonte__note {
		color: var(--cf-muted, #575d6b);
		font-variant-numeric: tabular-nums;
	}

	.cf-ekonte__note {
		font-size: 0.8125em;
	}

	.cf-ekonte__status {
		margin: 0;
		color: var(--cf-danger, #b3261e);
	}

	.cf-ekonte__field {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.cf-ekonte__scroll {
		flex: 1 1 auto;
		min-height: 0;
		overflow: auto;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 8px;
		background: var(--cf-panel, #ffffff);
	}

	.cf-ekonte__scroll:focus-visible {
		outline: 3px solid var(--cf-focus, #1a5fd1);
		outline-offset: 2px;
	}

	.cf-ekonte__table {
		width: 100%;
		min-width: 880px;
		border-collapse: collapse;
	}

	.cf-ekonte__table th,
	.cf-ekonte__table td {
		padding: 8px;
		border-bottom: 1px solid var(--cf-border, #c9cdd6);
		text-align: start;
		vertical-align: top;
	}

	.cf-ekonte__table thead th {
		position: sticky;
		top: 0;
		z-index: 1;
		background: var(--cf-panel, #ffffff);
		font-size: 0.8125em;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.cf-ekonte__col-cut {
		width: 4.5em;
	}

	.cf-ekonte__col-time {
		width: 9em;
	}

	.cf-ekonte__row[aria-current='true'] > th {
		box-shadow: inset 4px 0 0 var(--cf-accent, #3446c7);
	}

	.cf-ekonte__cut {
		display: table-cell;
	}

	.cf-ekonte__cut-number {
		display: block;
		font-size: 1.25em;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.cf-ekonte__tag {
		display: inline-block;
		margin-top: 4px;
		padding: 1px 6px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 999px;
		font-size: 0.75em;
		font-weight: 500;
	}

	.cf-ekonte__picture {
		display: grid;
		place-items: center;
		padding: 0;
		overflow: hidden;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-stage, #e9ebef);
		color: var(--cf-muted, #575d6b);
		font: inherit;
		cursor: pointer;
	}

	.cf-ekonte__picture img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.cf-ekonte__placeholder {
		font-size: 0.8125em;
	}

	.cf-ekonte__name {
		display: block;
		margin-top: 4px;
		font-size: 0.8125em;
		font-weight: 600;
	}

	.cf-ekonte__stack {
		display: table-cell;
	}

	.cf-ekonte__stack > * + * {
		margin-top: 6px;
	}

	.cf-ekonte__input {
		display: block;
		box-sizing: border-box;
		width: 100%;
		min-height: 32px;
		padding: 4px 8px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-bg, #f4f5f7);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		resize: vertical;
	}

	.cf-ekonte__select {
		display: inline-block;
		width: auto;
	}

	.cf-ekonte__input::placeholder {
		color: var(--cf-muted, #575d6b);
	}

	.cf-ekonte__input[aria-invalid='true'] {
		border-color: var(--cf-danger, #b3261e);
		box-shadow: inset 0 0 0 1px var(--cf-danger, #b3261e);
	}

	.cf-ekonte__error {
		display: block;
		color: var(--cf-danger, #b3261e);
		font-size: 0.8125em;
	}

	.cf-ekonte__input:focus-visible,
	.cf-ekonte__picture:focus-visible {
		outline: 3px solid var(--cf-focus, #1a5fd1);
		outline-offset: 2px;
	}

	.cf-ekonte__duration {
		font-variant-numeric: tabular-nums;
	}

	.cf-ekonte__visually-hidden {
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
