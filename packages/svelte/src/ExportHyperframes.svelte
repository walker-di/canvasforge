<!--
@component
The Studio's "Export HyperFrames" control (CF-401, CF-402): a header button
that opens a modal dialog with the export mode: "Exact (canvas)" (mode 1,
the CanvasForge runtime draws every frame; the default) or "Editable (HTML
+ Web Animations)" (mode 2, positioned HTML and SVG animated by the
browser's Web Animations), each with
a description. With Editable chosen, the dialog lists what that mode draws
as images instead of HTML (from `editor.export.planHyperframes`: 3D,
procedural, chroma-keyed and some masked elements) and the transitions it
draws as crossfades, and the blended elements whose blend mode only reaches
inside their group or layer there. Export closes the dialog and calls
`onexport` with the mode; the Studio runs the export, reports progress and
the result in its status line and shows a Cancel button while it runs. Focus returns to the header button when the dialog closes.
-->
<script lang="ts">
	import type { Editor, EditableExportPlan, EditableUnsupportedReason, HyperFramesExportMode } from '@canvasforge/editor';
	import { tick } from 'svelte';
	import { formatMessage, type Messages } from './messages.js';

	interface Props {
		editor: Editor;
		/** Resolved messages. */
		m: Messages;
		disabled?: boolean;
		/** Whether an export runs (`aria-busy` on the header button). */
		busy?: boolean;
		/** Class of the header button (the Studio passes its button class). */
		buttonClass?: string;
		/** A display name of a node (its name, else its type). */
		nodeLabel: (nodeId: string) => string;
		/** Run the export in `mode`. */
		onexport: (mode: HyperFramesExportMode) => void;
	}

	const { editor, m, disabled = false, busy = false, buttonClass = '', nodeLabel, onexport }: Props = $props();

	const uid = $props.id();
	let dialog: HTMLDialogElement | undefined = $state();
	let opener: HTMLButtonElement | undefined = $state();
	let mode: HyperFramesExportMode = $state('frame-source');
	let plan: EditableExportPlan | undefined = $state.raw();
	let checking = $state(false);
	/** Bumped on every open, so a plan from an earlier opening is dropped. */
	let generation = 0;

	const reasonText = (reason: EditableUnsupportedReason): string =>
		({
			model3d: m.exportHyperframesReasonModel3d,
			procedural: m.exportHyperframesReasonProcedural,
			chroma_key: m.exportHyperframesReasonChromaKey,
			mask: m.exportHyperframesReasonMask,
			media_size: m.exportHyperframesReasonMediaSize
		})[reason];

	async function openDialog(): Promise<void> {
		if (!dialog || dialog.open) return;
		dialog.showModal();
		const current = ++generation;
		plan = undefined;
		checking = true;
		try {
			const next = await editor.export.planHyperframes();
			if (current === generation) plan = next;
		} catch {
			// No plan (e.g. a custom exporter without mode 2): the list stays empty.
		} finally {
			if (current === generation) checking = false;
		}
	}

	function start(): void {
		const chosen = mode;
		dialog?.close();
		onexport(chosen);
	}

	async function onClose(): Promise<void> {
		await tick();
		opener?.focus();
	}
</script>

<button
	bind:this={opener}
	type="button"
	class={buttonClass}
	aria-haspopup="dialog"
	aria-busy={busy}
	{disabled}
	data-cf-export-hyperframes=""
	onclick={openDialog}>{m.exportHyperframes}</button
>
<dialog bind:this={dialog} class="cf-export-hf" aria-labelledby={`${uid}-title`} onclose={onClose}>
	<h2 class="cf-export-hf__title" id={`${uid}-title`}>{m.exportHyperframesTitle}</h2>
	<fieldset class="cf-export-hf__modes">
		<legend class="cf-export-hf__legend">{m.exportHyperframesMode}</legend>
		<label class="cf-export-hf__mode">
			<input type="radio" name={`${uid}-mode`} value="frame-source" bind:group={mode} aria-describedby={`${uid}-exact`} data-cf-hf-mode="frame-source" />
			<span class="cf-export-hf__mode-text">
				<span class="cf-export-hf__mode-name">{m.exportHyperframesExact}</span>
				<span class="cf-export-hf__mode-note" id={`${uid}-exact`}>{m.exportHyperframesExactNote}</span>
			</span>
		</label>
		<label class="cf-export-hf__mode">
			<input type="radio" name={`${uid}-mode`} value="editable" bind:group={mode} aria-describedby={`${uid}-editable`} data-cf-hf-mode="editable" />
			<span class="cf-export-hf__mode-text">
				<span class="cf-export-hf__mode-name">{m.exportHyperframesEditable}</span>
				<span class="cf-export-hf__mode-note" id={`${uid}-editable`}>{m.exportHyperframesEditableNote}</span>
			</span>
		</label>
	</fieldset>
	{#if mode === 'editable'}
		<div class="cf-export-hf__plan" data-cf-hf-plan="">
			{#if checking}
				<p class="cf-export-hf__hint">{m.exportHyperframesChecking}</p>
			{:else if plan}
				{#if plan.unsupported.length > 0}
					<p class="cf-export-hf__hint" id={`${uid}-rasters`}>{formatMessage(m.exportHyperframesRasterized, { count: plan.unsupported.length })}</p>
					<ul class="cf-export-hf__list" aria-labelledby={`${uid}-rasters`} data-cf-hf-rasterized="">
						{#each plan.unsupported as item (`${item.sceneId}/${item.nodeId}`)}
							<li>{nodeLabel(item.nodeId)} <span class="cf-export-hf__reasons">({item.reasons.map(reasonText).join(', ')})</span></li>
						{/each}
					</ul>
				{/if}
				{#if plan.transitionFallbacks.length > 0}
					<p class="cf-export-hf__hint" data-cf-hf-fallbacks="">{formatMessage(m.exportHyperframesTransitionFallback, { count: plan.transitionFallbacks.length })}</p>
				{/if}
				{#if (plan.blendIsolated ?? []).length > 0}
					<p class="cf-export-hf__hint" id={`${uid}-blends`}>{formatMessage(m.exportHyperframesBlendIsolated, { count: plan.blendIsolated.length })}</p>
					<ul class="cf-export-hf__list" aria-labelledby={`${uid}-blends`} data-cf-hf-blends="">
						{#each plan.blendIsolated as item (`${item.sceneId}/${item.nodeId}`)}
							<li>{nodeLabel(item.nodeId)}</li>
						{/each}
					</ul>
				{/if}
				{#if plan.unsupported.length === 0 && plan.transitionFallbacks.length === 0 && (plan.blendIsolated ?? []).length === 0}
					<p class="cf-export-hf__hint">{m.exportHyperframesAllEditable}</p>
				{/if}
			{/if}
		</div>
	{/if}
	<div class="cf-export-hf__actions">
		<button type="button" class="cf-export-hf__button" onclick={() => dialog?.close()}>{m.exportHyperframesCancel}</button>
		<button type="button" class="cf-export-hf__button cf-export-hf__button--primary" onclick={start} data-cf-hf-start="">{m.exportHyperframesStart}</button>
	</div>
</dialog>

<style>
	.cf-export-hf {
		width: min(460px, calc(100vw - 32px));
		max-height: calc(100vh - 32px);
		padding: 18px 20px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 10px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		box-sizing: border-box;
		overflow: auto;
	}

	.cf-export-hf::backdrop {
		background: rgb(0 0 0 / 0.35);
	}

	.cf-export-hf__title {
		margin: 0 0 10px;
		font-size: 1.1rem;
	}

	.cf-export-hf__modes {
		display: grid;
		gap: 8px;
		margin: 0 0 10px;
		padding: 0;
		border: 0;
		min-width: 0;
	}

	.cf-export-hf__legend {
		margin-bottom: 6px;
		padding: 0;
		font-weight: 600;
	}

	.cf-export-hf__mode {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		padding: 8px 10px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 8px;
		cursor: pointer;
	}

	.cf-export-hf__mode:has(input:checked) {
		border-color: var(--cf-accent, #3446c7);
	}

	.cf-export-hf__mode input {
		margin: 3px 0 0;
		flex: none;
	}

	.cf-export-hf__mode input:focus-visible {
		outline: 3px solid var(--cf-focus, #1a5fd1);
		outline-offset: 2px;
	}

	.cf-export-hf__mode-text {
		display: grid;
		gap: 2px;
		min-width: 0;
	}

	.cf-export-hf__mode-name {
		font-weight: 600;
	}

	.cf-export-hf__mode-note,
	.cf-export-hf__hint,
	.cf-export-hf__reasons {
		color: var(--cf-muted, #575d6b);
		font-size: 0.9rem;
		overflow-wrap: anywhere;
	}

	.cf-export-hf__hint {
		margin: 0 0 6px;
	}

	.cf-export-hf__list {
		max-height: 9em;
		margin: 0 0 10px;
		padding-left: 1.2em;
		overflow: auto;
		overflow-wrap: anywhere;
	}

	.cf-export-hf__actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 8px;
		margin-top: 12px;
	}

	.cf-export-hf__button {
		min-height: 32px;
		padding: 4px 14px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		cursor: pointer;
	}

	.cf-export-hf__button--primary {
		border-color: var(--cf-accent, #3446c7);
		background: var(--cf-accent, #3446c7);
		color: var(--cf-on-accent, #ffffff);
	}

	.cf-export-hf__button:focus-visible {
		outline: 3px solid var(--cf-focus, #1a5fd1);
		outline-offset: 2px;
	}
</style>
