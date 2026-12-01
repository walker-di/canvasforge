<!--
@component
A labelled colour input for the Inspector (CF-208). `oninput` runs on every
change while the picker is open (the Inspector gives those edits one history
target, so a drag through the picker is one undo step); `onchange` runs when
the pick is final. A mixed value shows black and says "(mixed)" in its name.
-->
<script lang="ts">
	import { MIXED } from '@canvasforge/editor';

	interface Props {
		label: string;
		/** `#rrggbb[aa]` (alpha is not shown), `'mixed'`, or `undefined` (black). */
		value: string | 'mixed' | undefined;
		/** Accessible name when mixed, e.g. "Fill colour (mixed)". */
		mixedLabel: string;
		disabled?: boolean;
		/** Live changes (picker drag); omit to edit on `change` only. */
		oninput?: (color: string) => void;
		/** Final change. */
		onchange?: (color: string) => void;
	}

	const { label, value, mixedLabel, disabled = false, oninput, onchange }: Props = $props();

	const shown = $derived(typeof value === 'string' && value !== MIXED && /^#[0-9a-f]{6}/iu.test(value) ? value.slice(0, 7).toLowerCase() : '#000000');
</script>

<label class="cf-color">
	<span class="cf-color__label">{label}</span>
	<input
		type="color"
		class="cf-color__input"
		value={shown}
		{disabled}
		aria-label={value === MIXED ? mixedLabel : undefined}
		oninput={oninput ? (event) => oninput((event.currentTarget as HTMLInputElement).value) : undefined}
		onchange={onchange ? (event) => onchange((event.currentTarget as HTMLInputElement).value) : undefined}
	/>
</label>

<style>
	.cf-color {
		display: grid;
		gap: 2px;
		min-width: 0;
		color: var(--cf-muted, #575d6b);
		font-size: 0.75rem;
	}

	.cf-color__label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cf-color__input {
		box-sizing: border-box;
		width: 100%;
		min-height: 28px;
		padding: 1px 2px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 4px;
		background: var(--cf-panel, #ffffff);
		cursor: pointer;
	}

	.cf-color__input:focus-visible {
		outline: 2px solid var(--cf-focus, #1a5fd1);
		outline-offset: 1px;
	}

	.cf-color__input:disabled {
		cursor: not-allowed;
		opacity: 0.6;
	}
</style>
