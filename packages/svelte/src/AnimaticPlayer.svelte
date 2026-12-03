<!--
@component
Animatic player (CF-501): plays the document on the editor's stage through
the scene cameras (the stage is switched to the camera view while the player
is mounted, view-only, and back when it unmounts; with no template preview
on, it shows each variable's default value meanwhile, as an export does) with captions from
`@canvasforge/storyboard` `animaticCaptions`: each cut's telop (top) and
dialogue (bottom), timed like the picture (D5/D6), cross-fading during
transitions.

Transport: Previous cut, Play/Pause, Next cut, a Captions toggle
(`aria-pressed`), `current / total` time, the cut position, a playhead
slider (one step per frame; arrows, Page Up/Down, Home/End work on it) and a
strip of cut buttons sized by duration (the current one has
`aria-current="true"`; with more cuts than fit, the strip scrolls sideways
and keeps the current cut in view). Keys anywhere in the player (outside text fields):
Space or K plays and pauses, Left/Right go to the previous/next cut (the
start before the first cut, the end after the last) (the
slider keeps its own arrows), comma/period step one frame back/forward, Home/End go
to the start/end. Handled keys are not passed on (`preventDefault`), so the
Studio's own shortcuts do not run twice.

It mounts the editor's canvas (`Stage`): do not show another `Stage` of the
same editor at the same time. The caption text sits in a polite live region,
announced when the cut changes.
-->
<script lang="ts">
	import { formatTimecode as formatClock, type Editor } from '@canvasforge/editor';
	import { animaticCaptions, formatTimecode, listCuts, type TimingMode } from '@canvasforge/storyboard';
	import { untrack } from 'svelte';
	import { formatMessage, resolveMessages, type MessageOverrides } from './messages.js';
	import Stage from './Stage.svelte';
	import { isTypingTarget } from './storyboard-labels.js';

	interface Props {
		/** The editor to play. */
		editor: Editor;
		/** Message overrides. */
		messages?: MessageOverrides;
		/** Heading level of the view title (1-6). Default 2. */
		headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
		/** Duration notation of the cut buttons (bindable). Default `seconds`. */
		timing?: TimingMode;
		/** Whether captions are shown (bindable; the Captions toggle changes it). Default `true`. */
		captions?: boolean;
	}

	let { editor, messages, headingLevel = 2, timing = $bindable('seconds'), captions = $bindable(true) }: Props = $props();

	const uid = $props.id();
	const m = $derived(resolveMessages(messages));
	const doc = $derived($editor.document);
	const cuts = $derived(listCuts(doc));
	const fps = $derived(doc.fps);
	const frame = $derived(animaticCaptions(doc, $editor.timeMs));
	const current = $derived(Math.max(0, frame.sceneIndex));
	const headingTag = $derived(`h${Math.min(6, Math.max(1, Math.round(headingLevel) || 2))}`);
	const time = $derived(formatClock($editor.timeMs, 'clock', fps));
	const total = $derived(formatClock($editor.durationMs, 'clock', fps));
	const valueText = $derived(formatMessage(m.timecode, { current: time, total }));
	const position = $derived(formatMessage(m.animaticPosition, { cut: frame.cut, position: current + 1, total: cuts.length }));
	const telops = $derived(frame.captions.filter((caption) => caption.telop !== ''));
	const lines = $derived(frame.captions.filter((caption) => caption.dialogue !== ''));
	/** What the live region reads: the fully visible captions, so it changes once per cut, not per frame. */
	const spoken = $derived(
		frame.captions
			.filter((caption) => caption.opacity >= 0.5)
			.map((caption) => [caption.telop, caption.dialogue].filter(Boolean).join(' — '))
			.join(' ')
	);

	// Show the output (scene cameras, no selection handles) while the player is mounted.
	$effect(() => {
		const target = untrack(() => editor);
		const previous = target.getState().stageView;
		target.camera.setView('camera');
		return () => {
			try {
				if (target.getState().stageView === 'camera') target.camera.setView(previous);
			} catch {
				// The editor may already be destroyed.
			}
		};
	});

	// Play the output as an export draws it: with no template preview on, every variable shows its default
	// (`{}`), not its `{{name}}` placeholder, like the Board and Ekonte pictures. A preview already on is kept.
	$effect(() => {
		const target = untrack(() => editor);
		if (target.getState().templatePreview !== null) return;
		target.setTemplatePreview({});
		const ours = target.getState().templatePreview;
		return () => {
			try {
				if (target.getState().templatePreview === ours) target.setTemplatePreview(null);
			} catch {
				// The editor may already be destroyed.
			}
		};
	});

	let strip: HTMLOListElement | undefined = $state();

	// Keep the current cut in view when the strip scrolls (many cuts): only the strip scrolls, never the page.
	$effect(() => {
		const button = strip?.querySelectorAll<HTMLElement>('.cf-animatic__cut')[current];
		if (!strip || !button) return;
		const box = strip.getBoundingClientRect();
		const own = button.getBoundingClientRect();
		if (own.left < box.left) strip.scrollLeft -= box.left - own.left + 5;
		else if (own.right > box.right) strip.scrollLeft += own.right - box.right + 5;
	});

	function seek(ms: number): void {
		editor.seek(Math.min(Math.max(ms, 0), $editor.durationMs));
	}

	/** Seek to a cut's start; before the first cut is the start, past the last one the end. */
	function goToCut(index: number): void {
		if (index >= cuts.length) seek($editor.durationMs);
		else seek(cuts[Math.max(index, 0)]?.startMs ?? 0);
	}

	function stepFrame(direction: 1 | -1): void {
		editor.pause();
		const frameIndex = Math.round(($editor.timeMs * fps) / 1000) + direction;
		seek(Math.round((frameIndex * 1000) / fps));
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return;
		const onSlider = event.target instanceof HTMLInputElement && event.target.type === 'range';
		const onButton = event.target instanceof HTMLButtonElement;
		let handled = true;
		if (!event.repeat && ((event.key === ' ' && !onButton) || event.key === 'k' || event.key === 'K')) editor.togglePlay();
		else if (event.key === 'ArrowLeft' && !onSlider) goToCut(current - 1);
		else if (event.key === 'ArrowRight' && !onSlider) goToCut(current + 1);
		else if (event.key === ',') stepFrame(-1);
		else if (event.key === '.') stepFrame(1);
		else if (event.key === 'Home' && !onSlider) seek(0);
		else if (event.key === 'End' && !onSlider) seek($editor.durationMs);
		else handled = false;
		if (handled) event.preventDefault();
	}

	function onSeekInput(event: Event & { currentTarget: HTMLInputElement }): void {
		const ms = Number(event.currentTarget.value);
		if (Number.isFinite(ms)) seek(ms);
	}
</script>

<!-- Keys pressed anywhere inside the player drive it (the controls are the focusable part). -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="cf-animatic" aria-labelledby="{uid}-title" aria-describedby="{uid}-keys" onkeydown={onKeydown}>
	<div class="cf-animatic__header">
		<svelte:element this={headingTag} id="{uid}-title" class="cf-animatic__title">{m.animaticTitle}</svelte:element>
		<span class="cf-animatic__position" data-cf-animatic-position="">{position}</span>
		<label class="cf-animatic__field">
			<span>{m.timingMode}</span>
			<select class="cf-animatic__control" bind:value={timing}>
				<option value="seconds">{m.timingSeconds}</option>
				<option value="sec_frames">{m.timingSecFrames}</option>
			</select>
		</label>
	</div>
	<div class="cf-animatic__screen">
		<Stage {editor} {messages} cameraNote={false} label={formatMessage(m.animaticPicture, { cut: frame.cut })} />
		{#if captions}
			<div class="cf-animatic__captions" aria-hidden="true">
				<div class="cf-animatic__telops">
					{#each telops as caption (caption.sceneId)}
						<p class="cf-animatic__telop" style:opacity={caption.opacity} data-cf-caption="telop">{caption.telop}</p>
					{/each}
				</div>
				<div class="cf-animatic__lines">
					{#each lines as caption (caption.sceneId)}
						<p class="cf-animatic__line" style:opacity={caption.opacity} data-cf-caption="dialogue">{caption.dialogue}</p>
					{/each}
				</div>
			</div>
			<p class="cf-animatic__visually-hidden" aria-live="polite" data-cf-caption-live="">{spoken}</p>
		{/if}
	</div>
	<div class="cf-animatic__transport" role="group" aria-label={m.playback}>
		<!-- Never disabled, so focus is not lost at either end: before the first cut is the start, past the last one the end. -->
		<button type="button" class="cf-animatic__control" aria-keyshortcuts="ArrowLeft" onclick={() => goToCut(current - 1)}>
			<span aria-hidden="true">⏮</span> {m.previousCut}
		</button>
		<button type="button" class="cf-animatic__control cf-animatic__play" aria-keyshortcuts="Space K" onclick={() => editor.togglePlay()}>
			<span aria-hidden="true">{$editor.playing ? '❚❚' : '▶'}</span>
			{$editor.playing ? m.pause : m.play}
		</button>
		<button type="button" class="cf-animatic__control" aria-keyshortcuts="ArrowRight" onclick={() => goToCut(current + 1)}>
			{m.nextCut} <span aria-hidden="true">⏭</span>
		</button>
		<button type="button" class="cf-animatic__control" aria-pressed={captions} onclick={() => (captions = !captions)}>{m.captions}</button>
		<span class="cf-animatic__time" title={valueText}><span>{time}</span> <span class="cf-animatic__total">/ {total}</span></span>
		<input
			class="cf-animatic__seek"
			type="range"
			min="0"
			max={$editor.durationMs}
			step={1000 / fps}
			value={$editor.timeMs}
			aria-label={m.seek}
			aria-valuetext={`${valueText}, ${position}`}
			oninput={onSeekInput}
		/>
	</div>
	<ol class="cf-animatic__cuts" aria-label={m.animaticCuts} bind:this={strip}>
		{#each cuts as cut, index (cut.sceneId)}
			<li class="cf-animatic__cut-item" style:flex-grow={cut.durationMs}>
				<button
					type="button"
					class="cf-animatic__cut"
					aria-current={index === current ? 'true' : undefined}
					aria-label={formatMessage(m.animaticGoToCut, { cut: cut.label, duration: formatTimecode(cut.durationMs, fps, timing) })}
					onclick={() => goToCut(index)}
				>
					<span aria-hidden="true">{cut.label}</span>
				</button>
			</li>
		{/each}
	</ol>
	<p id="{uid}-keys" class="cf-animatic__hint">{m.animaticKeys}</p>
</section>

<style>
	.cf-animatic {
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

	.cf-animatic__header,
	.cf-animatic__transport {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}

	.cf-animatic__title {
		margin: 0;
		font-size: 1.125em;
	}

	.cf-animatic__position,
	.cf-animatic__hint,
	.cf-animatic__total {
		color: var(--cf-muted, #575d6b);
		font-variant-numeric: tabular-nums;
	}

	.cf-animatic__hint {
		margin: 0;
		font-size: 0.8125em;
	}

	.cf-animatic__field {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.cf-animatic__screen {
		position: relative;
		display: flex;
		flex: 1 1 auto;
		min-height: 160px;
		overflow: hidden;
		border-radius: 8px;
	}

	.cf-animatic__captions {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		padding: 40px 48px;
		pointer-events: none;
	}

	.cf-animatic__telops,
	.cf-animatic__lines {
		display: grid;
		justify-items: center;
	}

	/* Cross-fading captions share one grid cell. */
	.cf-animatic__telops > *,
	.cf-animatic__lines > * {
		grid-area: 1 / 1;
	}

	.cf-animatic__telop,
	.cf-animatic__line {
		max-width: 80%;
		margin: 0;
		padding: 4px 12px;
		border-radius: 6px;
		background: rgb(0 0 0 / 0.72);
		color: #ffffff;
		text-align: center;
		white-space: pre-line;
	}

	.cf-animatic__telop {
		font-weight: 700;
		letter-spacing: 0.04em;
	}

	.cf-animatic__control {
		min-height: 32px;
		padding: 4px 12px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		cursor: pointer;
	}

	.cf-animatic__control[aria-pressed='true'] {
		border-color: var(--cf-accent, #3446c7);
		box-shadow: inset 0 0 0 1px var(--cf-accent, #3446c7);
	}

	.cf-animatic__play {
		min-width: 6.5em;
		border-color: var(--cf-accent, #3446c7);
		background: var(--cf-accent, #3446c7);
		color: var(--cf-on-accent, #ffffff);
		font-weight: 600;
	}

	.cf-animatic__time {
		font-variant-numeric: tabular-nums;
	}

	.cf-animatic__seek {
		flex: 1 1 160px;
		min-width: 120px;
		accent-color: var(--cf-accent, #3446c7);
	}

	.cf-animatic__cuts {
		display: flex;
		gap: 2px;
		min-width: 0;
		margin: 0;
		/* Room for the focus ring (3px + 2px offset), which the scroll box would clip. */
		padding: 5px;
		/* With many cuts the buttons keep their minimum width and the strip scrolls, not the page. */
		overflow-x: auto;
		overscroll-behavior-x: contain;
		list-style: none;
	}

	.cf-animatic__cut-item {
		flex-basis: 0;
		min-width: 24px;
	}

	.cf-animatic__cut {
		width: 100%;
		min-height: 28px;
		padding: 2px 4px;
		overflow: hidden;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 4px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		font-size: 0.8125em;
		font-variant-numeric: tabular-nums;
		text-overflow: ellipsis;
		white-space: nowrap;
		cursor: pointer;
	}

	.cf-animatic__cut[aria-current='true'] {
		border-color: var(--cf-accent, #3446c7);
		background: var(--cf-accent, #3446c7);
		color: var(--cf-on-accent, #ffffff);
	}

	.cf-animatic__control:focus-visible,
	.cf-animatic__cut:focus-visible,
	.cf-animatic__seek:focus-visible {
		outline: 3px solid var(--cf-focus, #1a5fd1);
		outline-offset: 2px;
	}

	.cf-animatic__visually-hidden {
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
