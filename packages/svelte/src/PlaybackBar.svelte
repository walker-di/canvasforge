<!--
@component
Play/pause toggle, `current / total` timecode and a playhead slider over the
document time (one step = one frame at the document's fps). The slider is a
native range input, so arrows, Page Up/Down and Home/End work on it.
-->
<script lang="ts">
	import { formatTimecode, type Editor } from '@canvasforge/editor';
	import { formatMessage, resolveMessages, type MessageOverrides } from './messages.js';

	interface Props {
		/** The editor to control. */
		editor: Editor;
		/** Message overrides. */
		messages?: MessageOverrides;
	}

	const { editor, messages }: Props = $props();

	const m = $derived(resolveMessages(messages));
	const fps = $derived($editor.document.fps);
	const current = $derived(formatTimecode($editor.timeMs, 'clock', fps));
	const total = $derived(formatTimecode($editor.durationMs, 'clock', fps));
	const valueText = $derived(formatMessage(m.timecode, { current, total }));

	function onInput(event: Event & { currentTarget: HTMLInputElement }): void {
		const ms = Number(event.currentTarget.value);
		if (Number.isFinite(ms)) editor.seek(ms);
	}
</script>

<div class="cf-playback" role="group" aria-label={m.playback}>
	<button type="button" class="cf-playback__toggle" onclick={() => editor.togglePlay()}>
		<span class="cf-playback__icon" aria-hidden="true">{$editor.playing ? '❚❚' : '▶'}</span>
		{$editor.playing ? m.pause : m.play}
	</button>
	<span class="cf-playback__time" title={valueText}>
		<span>{current}</span>
		<span class="cf-playback__total">/ {total}</span>
	</span>
	<input
		class="cf-playback__seek"
		type="range"
		min="0"
		max={$editor.durationMs}
		step={1000 / fps}
		value={$editor.timeMs}
		aria-label={m.seek}
		aria-valuetext={valueText}
		oninput={onInput}
	/>
</div>

<style>
	.cf-playback {
		display: flex;
		align-items: center;
		gap: 12px;
		min-width: 0;
	}

	.cf-playback__toggle {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-width: 6.5em;
		min-height: 32px;
		padding: 4px 12px;
		border: 1px solid var(--cf-accent, #3446c7);
		border-radius: 6px;
		background: var(--cf-accent, #3446c7);
		color: var(--cf-on-accent, #ffffff);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.cf-playback__icon {
		display: inline-block;
		width: 1.1em;
		font-size: 0.8em;
		text-align: center;
	}

	.cf-playback__toggle:focus-visible,
	.cf-playback__seek:focus-visible {
		outline: 3px solid var(--cf-focus, #1a5fd1);
		outline-offset: 2px;
	}

	.cf-playback__time {
		flex: none;
		color: var(--cf-ink, #1b1d22);
		font-variant-numeric: tabular-nums;
	}

	.cf-playback__total {
		color: var(--cf-muted, #575d6b);
	}

	.cf-playback__seek {
		flex: 1 1 auto;
		min-width: 80px;
		accent-color: var(--cf-accent, #3446c7);
	}
</style>
