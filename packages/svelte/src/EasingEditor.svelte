<!--
@component
Easing editor (CF-306): a non-modal dialog for the easing of keyframes. The
four presets (linear, ease in, ease out, ease in and out) apply at once; a
custom cubic-bezier curve is edited with two draggable handles (pointer, or
focus a handle and use the arrow keys: 0.01, Shift 0.1) or four numbers
(`x1`, `x2` between 0 and 1, `y1`, `y2` any number; invalid entries are
marked `aria-invalid` with an error and never applied), while the preview
curve follows live; "Apply curve" (or Enter in a number) applies it. Escape
or Close closes it (`onclose`), and focus goes back to where it came from.
Every apply is one undo step.
-->
<script lang="ts">
	import { EASING_PRESETS, cubicBezier, ease, easingIssue, type Easing } from '@canvasforge/editor';
	import { onMount, untrack } from 'svelte';
	import { formatMessage, type Messages } from './messages.js';

	interface Props {
		/** The current easing (`undefined` = linear), or `'mixed'` when the keyframes differ. */
		value: Easing | undefined | 'mixed';
		/** Messages (already resolved). */
		m: Messages;
		/** Called with the easing to apply. */
		onapply: (easing: Easing) => void;
		/** Called when the dialog closes (Escape or Close). */
		onclose: () => void;
	}

	const { value, m, onapply, onclose }: Props = $props();
	const uid = $props.id();

	type Preset = (typeof EASING_PRESETS)[number];
	/** Control points of the presets (the curve each draws), used as the custom curve's start. */
	const PRESET_POINTS: Readonly<Record<Preset, [number, number, number, number]>> = {
		linear: [0, 0, 1, 1],
		ease_in: [0.33, 0, 0.67, 0.33],
		ease_out: [0.33, 0.67, 0.67, 1],
		ease_in_out: [0.5, 0, 0.5, 1]
	};
	const presetLabel = $derived({ linear: m.easingLinear, ease_in: m.easingEaseIn, ease_out: m.easingEaseOut, ease_in_out: m.easingEaseInOut } as const);

	function pointsOf(easing: Easing | undefined | 'mixed'): [number, number, number, number] {
		if (easing === 'mixed' || easing === undefined) return [...PRESET_POINTS.linear];
		return typeof easing === 'string' ? [...PRESET_POINTS[easing]] : [...easing.cubicBezier];
	}

	/** The custom curve being edited (the dialog's draft). */
	let points: [number, number, number, number] = $state(untrack(() => pointsOf(value)));
	/** Text of the four number fields (a draft may be invalid). */
	let texts: string[] = $state(untrack(() => pointsOf(value).map(String)));
	let dragBounds = $state<{ yMin: number; yMax: number } | null>(null);
	let lastSyncedValue = untrack(() => JSON.stringify(value));
	$effect(() => {
		const nextKey = JSON.stringify(value);
		if (nextKey === lastSyncedValue) return;
		lastSyncedValue = nextKey;
		if (dragging !== null) return;
		const next = pointsOf(value);
		points = next;
		texts = next.map(String);
	});
	const labels = $derived([m.easingX1, m.easingY1, m.easingX2, m.easingY2]);
	const errors = $derived(
		texts.map((text, index) => {
			const number = Number(text.trim().replace(',', '.'));
			if (text.trim() === '' || !Number.isFinite(number)) return formatMessage(m.easingNumberError, { label: labels[index]! });
			if ((index === 0 || index === 2) && (number < 0 || number > 1)) return formatMessage(m.easingRangeError, { label: labels[index]! });
			return null;
		})
	);
	const draft = $derived<Easing>({ cubicBezier: [...points] as [number, number, number, number] });
	const canApply = $derived(errors.every((error) => error === null) && easingIssue(draft) === null);
	const activePreset = $derived(value !== 'mixed' && (value === undefined || typeof value === 'string') ? (value ?? 'linear') : null);

	// Curve geometry.
	const SIZE = 160;
	const PAD_X = 20;
	const yMin: number = $derived(dragBounds ? dragBounds.yMin : Math.min(-0.25, points[1] - 0.1, points[3] - 0.1));
	const yMax: number = $derived(dragBounds ? dragBounds.yMax : Math.max(1.25, points[1] + 0.1, points[3] + 0.1));
	const px = (x: number): number => PAD_X + x * SIZE;
	// The unit square stays fixed (1 unit = SIZE px); the box grows with overshoot above and below.
	const top = $derived(Math.max(0, yMax - 1) * SIZE);
	const bottom = $derived(Math.max(0, -yMin) * SIZE);
	const boxHeight = $derived(SIZE + top + bottom + 2 * 12);
	const vy = (y: number): number => 12 + top + (1 - y) * SIZE;
	const curve = $derived.by(() => {
		const [x1, y1, x2, y2] = points;
		const out: string[] = [];
		for (let i = 0; i <= 48; i++) {
			const t = i / 48;
			out.push(`${i === 0 ? 'M' : 'L'}${px(t).toFixed(2)} ${vy(cubicBezier(x1, y1, x2, y2, t)).toFixed(2)}`);
		}
		return out.join(' ');
	});
	/** Preview of the applied value next to the draft (a preset as the core easing evaluates it). */
	const presetCurve = (preset: Preset): string => {
		const out: string[] = [];
		for (let i = 0; i <= 24; i++) {
			const t = i / 24;
			out.push(`${i === 0 ? 'M' : 'L'}${(2 + t * 28).toFixed(1)} ${(30 - ease(preset, t) * 28).toFixed(1)}`);
		}
		return out.join(' ');
	};

	function setPoint(index: number, next: number): void {
		const value = index === 0 || index === 2 ? Math.min(1, Math.max(0, next)) : Math.min(10, Math.max(-10, next));
		const rounded = Math.round(value * 1000) / 1000;
		points[index] = rounded;
		texts[index] = String(rounded);
	}

	function onText(index: number, text: string): void {
		texts[index] = text;
		const number = Number(text.trim().replace(',', '.'));
		if (text.trim() !== '' && Number.isFinite(number) && ((index !== 0 && index !== 2) || (number >= 0 && number <= 1))) points[index] = number;
	}

	function apply(): void {
		if (canApply) onapply({ cubicBezier: [...points] as [number, number, number, number] });
	}

	function choosePreset(preset: Preset): void {
		points = [...PRESET_POINTS[preset]];
		texts = points.map(String);
		onapply(preset);
	}

	// Handle dragging -----------------------------------------------------------

	let svg: SVGSVGElement | undefined = $state();
	let dragging: 0 | 1 | null = null;

	function pointerToPoint(event: PointerEvent): { x: number; y: number } | null {
		if (!svg) return null;
		const box = svg.getBoundingClientRect();
		if (!(box.width > 0)) return null;
		const scale = box.width / (SIZE + 2 * PAD_X);
		const x = (event.clientX - box.left) / scale;
		const y = (event.clientY - box.top) / scale;
		return { x: (x - PAD_X) / SIZE, y: 1 - (y - 12 - top) / SIZE };
	}

	function onHandleDown(event: PointerEvent, handle: 0 | 1): void {
		if (event.button !== 0) return;
		event.preventDefault();
		dragging = handle;
		dragBounds = { yMin, yMax };
		try {
			(event.currentTarget as Element).setPointerCapture(event.pointerId);
		} catch {
			// not an active pointer (synthetic events)
		}
		(event.currentTarget as SVGElement).focus();
	}

	function onHandleMove(event: PointerEvent, handle: 0 | 1): void {
		if (dragging !== handle) return;
		const point = pointerToPoint(event);
		if (!point) return;
		setPoint(handle * 2, point.x);
		setPoint(handle * 2 + 1, point.y);
	}

	function onHandleUp(handle: 0 | 1): void {
		if (dragging !== handle) return;
		dragging = null;
		dragBounds = null;
		apply();
	}

	function cancelHandle(): void {
		dragging = null;
		dragBounds = null;
	}

	function onHandleKey(event: KeyboardEvent, handle: 0 | 1): void {
		const step = event.shiftKey ? 0.1 : 0.01;
		const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0;
		const dy = event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : 0;
		if (event.key === 'Enter') {
			event.preventDefault();
			apply();
			return;
		}
		if (dx === 0 && dy === 0) return;
		event.preventDefault();
		event.stopPropagation();
		setPoint(handle * 2, points[handle * 2]! + dx);
		setPoint(handle * 2 + 1, points[handle * 2 + 1]! + dy);
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			onclose();
		}
	}

	let dialog: HTMLElement | undefined = $state();
	onMount(() => {
		(dialog?.querySelector<HTMLElement>('[data-cf-easing-preset][aria-pressed="true"]') ?? dialog?.querySelector<HTMLElement>('[data-cf-easing-preset]'))?.focus();
	});

	const fixed = (value: number): string => (Math.round(value * 100) / 100).toString();
</script>

<div class="cf-easing" role="dialog" aria-modal="false" aria-labelledby="{uid}-title" aria-describedby="{uid}-note" tabindex="-1" bind:this={dialog} onkeydown={onKeydown} data-cf-easing-editor="">
	<div class="cf-easing__head">
		<h4 id="{uid}-title" class="cf-easing__title">{m.easingEditorTitle}</h4>
		<button type="button" class="cf-easing__close" onclick={onclose} data-cf-easing-close="">{m.easingClose}</button>
	</div>
	<p id="{uid}-note" class="cf-easing__note">{m.easingEditorNote}{#if value === 'mixed'} {m.easingMixed}{/if}</p>
	<div class="cf-easing__presets" role="group" aria-label={m.easingEditorTitle}>
		{#each EASING_PRESETS as preset (preset)}
			<button type="button" class="cf-easing__preset" aria-pressed={activePreset === preset} data-cf-easing-preset={preset} onclick={() => choosePreset(preset)}>
				<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><path d={presetCurve(preset)} /></svg>
				<span>{presetLabel[preset]}</span>
			</button>
		{/each}
	</div>
	<div class="cf-easing__custom">
		<svg
			bind:this={svg}
			class="cf-easing__curve"
			viewBox="0 0 {SIZE + 2 * PAD_X} {boxHeight}"
			role="group"
			aria-label={m.easingCurve}
			data-cf-easing-curve=""
		>
			<rect class="cf-easing__square" x={px(0)} y={vy(1)} width={SIZE} height={SIZE} />
			<line class="cf-easing__diagonal" x1={px(0)} y1={vy(0)} x2={px(1)} y2={vy(1)} />
			<line class="cf-easing__arm" x1={px(0)} y1={vy(0)} x2={px(points[0])} y2={vy(points[1])} />
			<line class="cf-easing__arm" x1={px(1)} y1={vy(1)} x2={px(points[2])} y2={vy(points[3])} />
			<path class="cf-easing__path" d={curve} data-cf-easing-path="" />
			{#each [0, 1] as const as handle (handle)}
				<circle
					class="cf-easing__handle"
					cx={px(points[handle * 2]!)}
					cy={vy(points[handle * 2 + 1]!)}
					r="8"
					tabindex="0"
					role="slider"
					aria-label={handle === 0 ? m.easingHandleStart : m.easingHandleEnd}
					aria-valuemin={0}
					aria-valuemax={1}
					aria-valuenow={points[handle * 2]}
					aria-valuetext={formatMessage(m.easingHandleValue, { x: fixed(points[handle * 2]!), y: fixed(points[handle * 2 + 1]!) })}
					data-cf-easing-handle={handle}
					onpointerdown={(event) => onHandleDown(event, handle)}
					onpointermove={(event) => onHandleMove(event, handle)}
					onpointerup={() => onHandleUp(handle)}
					onpointercancel={cancelHandle}
					onlostpointercapture={cancelHandle}
					onkeydown={(event) => onHandleKey(event, handle)}
				/>
			{/each}
		</svg>
		<div class="cf-easing__numbers">
			{#each labels as label, index (index)}
				<div class="cf-easing__field">
					<label for="{uid}-n{index}">{label}</label>
					<input
						id="{uid}-n{index}"
						type="text"
						inputmode="decimal"
						class="cf-easing__input"
						value={texts[index]}
						aria-invalid={errors[index] ? 'true' : undefined}
						aria-errormessage={errors[index] ? `${uid}-e${index}` : undefined}
						data-cf-easing-number={index}
						oninput={(event) => onText(index, (event.currentTarget as HTMLInputElement).value)}
						onkeydown={(event) => {
							if (event.key === 'Enter') {
								event.preventDefault();
								apply();
							}
						}}
					/>
					{#if errors[index]}<span id="{uid}-e{index}" class="cf-easing__error">{errors[index]}</span>{/if}
				</div>
			{/each}
			<button type="button" class="cf-easing__apply" disabled={!canApply} onclick={apply} data-cf-easing-apply="">{m.easingApply}</button>
		</div>
	</div>
</div>

<style>
	.cf-easing {
		box-sizing: border-box;
		width: min(320px, calc(100vw - 24px));
		max-height: var(--cf-popover-max-height, 100%);
		overflow: auto;
		padding: 10px 12px 12px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 8px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.25);
		font-size: 0.8125rem;
	}

	.cf-easing:focus-visible {
		outline: 3px solid var(--cf-focus, #1a5fd1);
		outline-offset: 2px;
	}

	.cf-easing__head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.cf-easing__title {
		margin: 0;
		font-size: 0.875rem;
	}

	.cf-easing__note {
		margin: 4px 0 8px;
		color: var(--cf-muted, #575d6b);
	}

	.cf-easing__presets {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 4px;
	}

	.cf-easing__preset,
	.cf-easing__close,
	.cf-easing__apply {
		min-height: 28px;
		padding: 2px 6px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		cursor: pointer;
	}

	.cf-easing__preset {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		font-size: 0.6875rem;
		line-height: 1.2;
	}

	.cf-easing__preset svg {
		width: 28px;
		height: 28px;
	}

	.cf-easing__preset path {
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
	}

	.cf-easing__preset[aria-pressed='true'] {
		border-color: var(--cf-accent, #3446c7);
		box-shadow: inset 0 0 0 1px var(--cf-accent, #3446c7);
	}

	.cf-easing__preset:focus-visible,
	.cf-easing__close:focus-visible,
	.cf-easing__apply:focus-visible,
	.cf-easing__input:focus-visible {
		outline: 2px solid var(--cf-focus, #1a5fd1);
		outline-offset: 1px;
	}

	.cf-easing__apply:disabled {
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-easing__custom {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 8px;
		margin-top: 8px;
		align-items: start;
	}

	.cf-easing__curve {
		width: 100%;
		height: auto;
		touch-action: none;
	}

	.cf-easing__square {
		fill: var(--cf-stage, #e9ebef);
		stroke: var(--cf-border, #c9cdd6);
	}

	.cf-easing__diagonal {
		stroke: var(--cf-border, #c9cdd6);
		stroke-dasharray: 4 4;
	}

	.cf-easing__arm {
		stroke: var(--cf-muted, #575d6b);
		stroke-width: 1.5;
	}

	.cf-easing__path {
		fill: none;
		stroke: var(--cf-accent, #3446c7);
		stroke-width: 3;
	}

	.cf-easing__handle {
		fill: var(--cf-panel, #ffffff);
		stroke: var(--cf-accent, #3446c7);
		stroke-width: 3;
		cursor: grab;
	}

	.cf-easing__handle:focus-visible {
		outline: none;
		stroke: var(--cf-focus, #1a5fd1);
		stroke-width: 5;
	}

	.cf-easing__numbers {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 6px;
	}

	.cf-easing__field {
		display: grid;
		gap: 2px;
		min-width: 0;
		color: var(--cf-muted, #575d6b);
	}

	.cf-easing__input {
		box-sizing: border-box;
		width: 100%;
		min-height: 28px;
		padding: 2px 6px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 4px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		font-variant-numeric: tabular-nums;
	}

	.cf-easing__input[aria-invalid='true'] {
		border-color: var(--cf-danger, #b3261e);
		box-shadow: inset 0 0 0 1px var(--cf-danger, #b3261e);
	}

	.cf-easing__error {
		color: var(--cf-danger, #b3261e);
		font-size: 0.75rem;
	}

	.cf-easing__apply {
		grid-column: 1 / -1;
	}
</style>
