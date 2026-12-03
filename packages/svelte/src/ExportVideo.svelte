<!--
@component
The Studio's "Export video" control (CF-305): a header button that opens a
modal dialog with a format choice (MP4 or WebM; a format this browser cannot
encode is disabled and says so, from `editor.export.canVideo`), an Export
button, a progress bar with the stage and frame count, Cancel (aborts the
export: encoders are released and nothing is downloaded) and Close. A
finished export downloads `<fileStem>.mp4` / `.webm`. A video too large to
build in memory (`editor.export.planVideo` says `needsTarget`, over 1.5 GB
by default) is written straight into a file the user picks with the File
System Access save picker (Chrome, Edge); a browser without it gets a
message instead. While it runs, playback is held and Escape does not close
the dialog (Cancel first); edits made meanwhile are not in the file (the
editor exports a snapshot). Unmounting the control aborts a running export
(nothing is downloaded afterwards). Focus returns to the header button when
the dialog closes.
-->
<script lang="ts">
	import type { Editor, VideoExportCapability, VideoExportFormat, VideoExportProgress } from '@canvasforge/editor';
	import { onDestroy, tick } from 'svelte';
	import { formatMessage, type Messages } from './messages.js';
	import { errorText } from './import-errors.js';

	interface Props {
		editor: Editor;
		/** Resolved messages. */
		m: Messages;
		/** File name without extension. */
		fileStem: string;
		disabled?: boolean;
		/** Class of the header button (the Studio passes its button class). */
		buttonClass?: string;
	}

	const { editor, m, fileStem, disabled = false, buttonClass = '' }: Props = $props();

	const FORMATS: readonly VideoExportFormat[] = ['mp4', 'webm'];
	const uid = $props.id();

	let dialog: HTMLDialogElement | undefined = $state();
	let opener: HTMLButtonElement | undefined = $state();
	let open = $state(false);
	let checking = $state(false);
	let capabilities: Partial<Record<VideoExportFormat, VideoExportCapability>> = $state({});
	let format: VideoExportFormat = $state('mp4');
	let running = $state(false);
	let progress: VideoExportProgress | undefined = $state.raw();
	let status = $state('');
	let controller: AbortController | undefined;
	/** The media module could not be loaded (both formats unavailable for that reason, not a codec). */
	let loadFailed = $state(false);
	let unmounted = false;
	/** Bumped on every open so a stale canVideo probe never clobbers a newer dialog opening. */
	let openGeneration = 0;

	onDestroy(() => {
		unmounted = true;
		controller?.abort();
	});

	const supported = (value: VideoExportFormat): boolean => capabilities[value]?.supported === true;
	const unavailable = $derived(loadFailed ? [] : FORMATS.filter((value) => !checking && capabilities[value] !== undefined && !supported(value)));
	/** Ids of the hints that explain the format choice, for the select's `aria-describedby`. */
	const hintIds = $derived(checking ? `${uid}-checking` : loadFailed ? `${uid}-load-failed` : unavailable.map((value) => `${uid}-unavailable-${value}`).join(' '));
	const canStart = $derived(!checking && !running && supported(format));
	const stageText = $derived.by(() => {
		if (!running || !progress) return '';
		if (progress.stage === 'audio') return m.exportVideoAudio;
		if (progress.stage === 'finalize') return m.exportVideoFinalize;
		return formatMessage(m.exportVideoProgress, { done: progress.framesDone, total: progress.framesTotal });
	});
	/** Size and frame rate of the document when the dialog opened (what an export writes). */
	let info = $state({ width: 0, height: 0, fps: 0 });

	function formatLabel(value: VideoExportFormat): string {
		return value === 'mp4' ? m.exportVideoMp4 : m.exportVideoWebm;
	}

	async function openDialog(): Promise<void> {
		if (!dialog || open) return;
		const generation = ++openGeneration;
		status = '';
		progress = undefined;
		const current = editor.getState().document;
		info = { width: current.width - (current.width % 2), height: current.height - (current.height % 2), fps: current.fps };
		open = true;
		dialog.showModal();
		checking = true;
		loadFailed = false;
		try {
			let failed = false;
			const results = await Promise.all(
				FORMATS.map((value) =>
					editor.export.canVideo(value).catch(() => {
						failed = true;
						return undefined;
					})
				)
			);
			if (unmounted || !open || generation !== openGeneration) return;
			loadFailed = failed;
			const next: Partial<Record<VideoExportFormat, VideoExportCapability>> = {};
			FORMATS.forEach((value, index) => {
				next[value] = results[index] ?? { format: value, supported: false, videoCodec: null, audioCodec: null, reasons: [] };
			});
			capabilities = next;
			if (!supported(format)) format = FORMATS.find((value) => supported(value)) ?? format;
		} finally {
			if (!unmounted && generation === openGeneration) checking = false;
		}
	}

	function download(blob: Blob, name: string): void {
		const url = URL.createObjectURL(blob);
		const link = window.document.createElement('a');
		link.href = url;
		link.download = name;
		link.rel = 'noopener';
		link.style.display = 'none';
		window.document.body.appendChild(link);
		try {
			link.click();
		} finally {
			link.remove();
			setTimeout(() => URL.revokeObjectURL(url), 0);
		}
	}

	async function start(): Promise<void> {
		if (!canStart) return;
		const chosen = format;
		const name = `${fileStem}.${chosen}`;
		controller = new AbortController();
		const signal = controller.signal;
		running = true;
		progress = undefined;
		status = '';
		let target: WritableStream | undefined;
		try {
			// Too large for memory: stream into a file the user picks (the picker runs within the click's activation).
			const plan = await editor.export.planVideo({ format: chosen }).catch(() => undefined);
			if (signal.aborted) signal.throwIfAborted();
			if (plan?.needsTarget) {
				const picker = (window as { showSaveFilePicker?: (options: unknown) => Promise<{ createWritable(): Promise<WritableStream> }> }).showSaveFilePicker;
				if (typeof picker !== 'function') {
					status = formatMessage(m.exportVideoTooLarge, { size: Math.round(plan.estimatedBytes / 1e6) });
					return;
				}
				const handle = await picker({ suggestedName: name, types: [{ description: formatLabel(chosen), accept: { [chosen === 'mp4' ? 'video/mp4' : 'video/webm']: [`.${chosen}`] } }] });
				target = await handle.createWritable();
				if (signal.aborted) {
					await target.abort().catch(() => undefined);
					signal.throwIfAborted();
				}
			}
			const blob = await editor.export.video({
				format: chosen,
				signal,
				onProgress: (p) => {
					if (!unmounted) progress = p;
				},
				...(target ? { target } : {})
			});
			if (unmounted) return;
			if (blob) {
				download(blob, name);
				status = formatMessage(m.exportVideoDone, { name });
			} else status = formatMessage(m.exportVideoSaved, { name });
		} catch (error) {
			if (unmounted) return;
			status = error instanceof DOMException && error.name === 'AbortError' ? m.exportVideoCancelled : formatMessage(m.exportFailed, { error: errorText(error) });
		} finally {
			running = false;
			controller = undefined;
		}
	}

	function cancel(): void {
		controller?.abort();
	}

	function close(): void {
		if (running) return;
		dialog?.close();
	}

	async function onClose(): Promise<void> {
		open = false;
		await tick();
		opener?.focus();
	}

	function onCancel(event: Event): void {
		// Escape while exporting keeps the dialog: the export is stopped with Cancel only.
		if (running) event.preventDefault();
	}
</script>

<button
	bind:this={opener}
	type="button"
	class={buttonClass}
	aria-haspopup="dialog"
	disabled={disabled || !editor.export.videoAvailable}
	data-cf-export-video=""
	onclick={openDialog}>{m.exportVideo}</button
>
<dialog bind:this={dialog} class="cf-export-video" aria-labelledby={`${uid}-title`} aria-describedby={`${uid}-note`} onclose={onClose} oncancel={onCancel}>
	<h2 class="cf-export-video__title" id={`${uid}-title`}>{m.exportVideoTitle}</h2>
	<p class="cf-export-video__note" id={`${uid}-note`}>{formatMessage(m.exportVideoNote, info)}</p>
	<label class="cf-export-video__field">
		<span>{m.exportVideoFormat}</span>
		<select bind:value={format} disabled={checking || running} aria-describedby={hintIds || undefined} data-cf-export-format="">
			{#each FORMATS as value (value)}
				<option {value} disabled={!checking && capabilities[value] !== undefined && !supported(value)}>{formatLabel(value)}</option>
			{/each}
		</select>
	</label>
	{#if checking}
		<p class="cf-export-video__hint" id={`${uid}-checking`}>{m.exportVideoChecking}</p>
	{:else if loadFailed}
		<p class="cf-export-video__hint" id={`${uid}-load-failed`} data-cf-export-load-failed="">{m.exportVideoLoadFailed}</p>
	{/if}
	{#each unavailable as value (value)}
		{@const reasons = capabilities[value]?.reasons ?? []}
		<p class="cf-export-video__hint" id={`${uid}-unavailable-${value}`} data-cf-export-unavailable={value}>
			{formatMessage(m.exportVideoUnavailable, { format: formatLabel(value) })}
			{#if reasons.length > 0}
				<!-- The browser's own reasons (English, technical) for support requests. -->
				<span class="cf-export-video__reasons" lang="en">({reasons.join('; ')})</span>
			{/if}
		</p>
	{/each}
	<progress class="cf-export-video__progress" max={progress?.framesTotal ?? 1} value={progress?.framesDone ?? 0} aria-label={m.exportVideoProgressLabel}></progress>
	<p class="cf-export-video__status" role="status" data-cf-export-status="">{running ? stageText : status}</p>
	<div class="cf-export-video__actions">
		{#if running}
			<button type="button" class="cf-export-video__button" onclick={cancel} data-cf-export-cancel="">{m.exportVideoCancel}</button>
		{:else}
			<button type="button" class="cf-export-video__button" onclick={close}>{m.exportVideoClose}</button>
			<button type="button" class="cf-export-video__button cf-export-video__button--primary" disabled={!canStart} onclick={start} data-cf-export-start="">{m.exportVideoStart}</button>
		{/if}
	</div>
</dialog>

<style>
	.cf-export-video {
		width: min(420px, calc(100vw - 32px));
		padding: 18px 20px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 10px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
	}

	.cf-export-video::backdrop {
		background: rgb(0 0 0 / 0.35);
	}

	.cf-export-video__title {
		margin: 0 0 6px;
		font-size: 1.1rem;
	}

	.cf-export-video__note,
	.cf-export-video__hint {
		margin: 0 0 10px;
		color: var(--cf-muted, #575d6b);
		font-size: 0.9rem;
	}

	.cf-export-video__reasons {
		display: block;
		margin-top: 2px;
		font-size: 0.8rem;
		overflow-wrap: anywhere;
	}

	.cf-export-video__field {
		display: flex;
		align-items: center;
		gap: 10px;
		margin-bottom: 10px;
	}

	.cf-export-video__field select {
		min-height: 32px;
		padding: 2px 8px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
	}

	.cf-export-video__progress {
		width: 100%;
		height: 10px;
		accent-color: var(--cf-accent, #3446c7);
	}

	.cf-export-video__status {
		min-height: 1.4em;
		margin: 6px 0 12px;
	}

	.cf-export-video__actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}

	.cf-export-video__button {
		min-height: 32px;
		padding: 4px 14px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		cursor: pointer;
	}

	.cf-export-video__button--primary {
		border-color: var(--cf-accent, #3446c7);
		background: var(--cf-accent, #3446c7);
		color: var(--cf-on-accent, #ffffff);
	}

	.cf-export-video__button:disabled {
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-export-video__button:focus-visible,
	.cf-export-video__field select:focus-visible {
		outline: 3px solid var(--cf-focus, #1a5fd1);
		outline-offset: 2px;
	}
</style>
