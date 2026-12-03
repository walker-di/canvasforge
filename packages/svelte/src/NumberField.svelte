<!--
@component
A labelled number input for the Inspector (CF-208). It shows `value` (times
`display`, e.g. opacity as percent) or, for a mixed selection, an empty field
with the `mixed` placeholder. Typing does not edit the document: Enter or
leaving the field commits, Escape reverts. ArrowUp/ArrowDown step by `step`
(Shift: 10 steps) and commit at once; on a mixed field (nothing typed) they do
nothing, so differing values are never replaced by one absolute value. A value outside `[min, max]` is clamped
(whole numbers rounded); text that is not a number is not committed and marks
the field `aria-invalid` (with the `invalid` message as its error) until it is
corrected or reverted, so the document never receives an invalid value.
The error is outside the `<label>` (linked with `aria-errormessage`), so it is
never part of the field's accessible name. Mount a new instance (`{#key}`) to
drop a draft when the field starts showing another element.
-->
<script lang="ts">
	import { MIXED } from '@canvasforge/editor';

	interface Props {
		/** Visible label. */
		label: string;
		/** Stored value, `'mixed'` when the selection differs, `undefined` for an empty field. */
		value: number | 'mixed' | undefined;
		min: number;
		max: number;
		/** Arrow-key step in stored units. Default 1. */
		step?: number;
		/** Whole numbers only. */
		integer?: boolean;
		/** Shown = stored × `display`. Default 1. */
		display?: number;
		disabled?: boolean;
		/** Placeholder of a mixed field. */
		mixedText: string;
		/** Error text for an entry that is not a number. */
		invalidText: string;
		/** The value is animated: the label says so (`keyframedLabel`) and the description explains it. */
		keyframed?: boolean;
		/** Accessible name used while `keyframed`. */
		keyframedLabel?: string;
		/** Id of an element describing the field (e.g. the keyframed hint). */
		describedby?: string | undefined;
		/** Called with a clamped value in stored units when it differs from `value`. */
		oncommit: (value: number) => void;
	}

	const { label, value, min, max, step = 1, integer = false, display = 1, disabled = false, mixedText, invalidText, keyframed = false, keyframedLabel, describedby, oncommit }: Props = $props();

	const uid = $props.id();
	/** Text being typed; `null` while the field shows the document's value. */
	let draft: string | null = $state(null);
	let invalid = $state(false);

	function format(stored: number | 'mixed' | undefined): string {
		if (stored === undefined || stored === MIXED) return '';
		const shown = Math.round(stored * display * 10_000) / 10_000;
		return String(Object.is(shown, -0) ? 0 : shown);
	}

	const shown = $derived(draft ?? format(value));

	function clamp(stored: number): number {
		const clamped = Math.min(max, Math.max(min, stored));
		return integer ? Math.round(clamped) : clamped;
	}

	function emit(stored: number): void {
		const next = clamp(stored);
		if (next !== value) oncommit(next);
	}

	function commit(input: HTMLInputElement): void {
		if (draft === null) return;
		const text = draft.trim().replace(',', '.');
		const parsed = Number(text);
		if (text === '' || !Number.isFinite(parsed)) {
			invalid = true;
			return;
		}
		invalid = false;
		draft = null;
		emit(parsed / display);
		// Show what the document holds now (a clamped or refused value is not left in the field).
		input.value = format(value);
	}

	function onkeydown(event: KeyboardEvent): void {
		const input = event.currentTarget as HTMLInputElement;
		if (event.key === 'Enter') {
			event.preventDefault();
			commit(input);
		} else if (event.key === 'Escape') {
			if (draft === null && !invalid) return;
			event.preventDefault();
			event.stopPropagation();
			draft = null;
			invalid = false;
		} else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
			const rawDraft = draft !== null ? draft.trim().replace(',', '.') : '';
			const parsedDraft = rawDraft === '' ? Number.NaN : Number(rawDraft);
			const typed = Number.isFinite(parsedDraft) ? parsedDraft / display : undefined;
			// A mixed field has no common value to step from: leave every element as it is.
			const base = typed ?? (typeof value === 'number' ? value : value === MIXED ? undefined : min > 0 ? min : 0);
			if (base === undefined) return;
			event.preventDefault();
			draft = null;
			invalid = false;
			emit(base + (event.key === 'ArrowUp' ? 1 : -1) * step * (event.shiftKey ? 10 : 1));
		}
	}
</script>

<div class="cf-field" class:cf-field--invalid={invalid}>
	<label class="cf-field__label" for="{uid}-input">{label}{#if keyframed}<span class="cf-field__key" aria-hidden="true"> ◆</span>{/if}</label>
	<input
		id="{uid}-input"
		type="text"
		inputmode="decimal"
		class="cf-field__input"
		value={shown}
		placeholder={value === MIXED ? mixedText : ''}
		{disabled}
		aria-label={keyframed && keyframedLabel ? keyframedLabel : undefined}
		aria-invalid={invalid ? 'true' : undefined}
		aria-errormessage={invalid ? `${uid}-error` : undefined}
		aria-describedby={describedby}
		data-cf-number=""
		oninput={(event) => {
			draft = (event.currentTarget as HTMLInputElement).value;
		}}
		onblur={(event) => commit(event.currentTarget as HTMLInputElement)}
		{onkeydown}
	/>
	{#if invalid}<span id="{uid}-error" class="cf-field__error">{invalidText}</span>{/if}
</div>

<style>
	.cf-field {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 2px;
		min-width: 0;
		color: var(--cf-muted, #575d6b);
		font-size: 0.75rem;
	}

	.cf-field__label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cf-field__key {
		color: var(--cf-accent, #3446c7);
	}

	.cf-field__input {
		box-sizing: border-box;
		width: 100%;
		min-height: 28px;
		padding: 2px 6px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 4px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		font-size: 0.8125rem;
		font-variant-numeric: tabular-nums;
	}

	.cf-field__input:focus-visible {
		outline: 2px solid var(--cf-focus, #1a5fd1);
		outline-offset: 1px;
	}

	.cf-field__input:disabled {
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-field--invalid .cf-field__input {
		border-color: var(--cf-danger, #b3261e);
		box-shadow: inset 0 0 0 1px var(--cf-danger, #b3261e);
	}

	.cf-field__error {
		color: var(--cf-danger, #b3261e);
	}
</style>
