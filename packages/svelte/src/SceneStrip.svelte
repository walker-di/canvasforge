<!--
@component
Horizontal list of the document's scenes (number, name, duration, transition)
with Add, Duplicate, Delete and Move buttons acting on the active scene.

Keyboard: the list is one tab stop (roving tabindex); Left/Right/Home/End move
focus between scenes, Enter or Space selects the focused scene. The active
scene has `aria-current="true"`. Delete is disabled on the last scene. When
an action disables the button that was used (Move at an end, Delete down to
one scene), focus moves to the active scene in the list instead of being lost.
-->
<script lang="ts">
	import { formatTimecode, type Editor } from '@canvasforge/editor';
	import { tick } from 'svelte';
	import { formatMessage, resolveMessages, type MessageOverrides } from './messages.js';

	interface Props {
		/** The editor whose scenes are listed. */
		editor: Editor;
		/** Message overrides. */
		messages?: MessageOverrides;
	}

	const { editor, messages }: Props = $props();

	const m = $derived(resolveMessages(messages));
	const scenes = $derived($editor.document.scenes);
	const active = $derived($editor.activeSceneIndex);
	const fps = $derived($editor.document.fps);

	/** Index of the scene button that is the strip's tab stop. */
	let focusIndex = $state(0);
	let list: HTMLOListElement | undefined = $state();

	// Follow the active scene unless the user is moving focus inside the list.
	$effect(() => {
		const index = active;
		if (!list?.contains(document.activeElement)) focusIndex = index;
	});
	$effect(() => {
		if (focusIndex > scenes.length - 1) focusIndex = Math.max(0, scenes.length - 1);
	});

	function sceneName(index: number): string {
		return scenes[index]?.name || formatMessage(m.untitledScene, { number: index + 1 });
	}

	/** The way the incoming scene moves: from the left it moves right, and so on. */
	const DIRECTION_ARROWS = Object.freeze({ left: '→', right: '←', up: '↓', down: '↑', diagonal: '↘' } as const);
	const directionLabel = $derived({ left: m.directionLeft, right: m.directionRight, up: m.directionUp, down: m.directionDown, diagonal: m.directionDiagonal } as const);

	/** Localised kind; a slide or wipe also names the side it comes in from. */
	function transitionName(index: number): string {
		const transition = scenes[index]?.transitionIn;
		const name = m.transitions[transition?.kind ?? 'cut'];
		if (transition && 'direction' in transition) return formatMessage(m.transitionWithDirection, { transition: name, direction: directionLabel[transition.direction] });
		return name;
	}

	/**
	 * What the strip shows (its 168 px card has no room for the side's words):
	 * the kind, and for a slide or wipe an arrow pointing the way the incoming
	 * scene moves. The full name is the meta line's tooltip and part of the
	 * button's accessible name.
	 */
	function transitionShort(index: number): string {
		const transition = scenes[index]?.transitionIn;
		const name = m.transitions[transition?.kind ?? 'cut'];
		if (transition && 'direction' in transition) return formatMessage(m.transitionWithArrow, { transition: name, arrow: DIRECTION_ARROWS[transition.direction] });
		return name;
	}

	function duration(index: number): string {
		return formatTimecode(scenes[index]?.durationMs ?? 0, 'clock', fps);
	}

	/** Run a command; a refused one (CommandError) is reported to the console, never thrown into Svelte. */
	function run(command: () => unknown): void {
		try {
			command();
		} catch (error) {
			console.error(error);
		}
	}

	async function focusScene(index: number): Promise<void> {
		focusIndex = Math.min(Math.max(index, 0), scenes.length - 1);
		await tick();
		list?.querySelectorAll<HTMLButtonElement>('.cf-strip__scene')[focusIndex]?.focus();
	}

	function onKeydown(event: KeyboardEvent, index: number): void {
		const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: scenes.length - 1 }[event.key];
		if (target === undefined) return;
		event.preventDefault();
		void focusScene(target);
	}

	function select(index: number): void {
		const scene = scenes[index];
		if (!scene) return;
		focusIndex = index;
		run(() => editor.selectScene(scene.id));
	}

	function move(delta: number): void {
		const scene = scenes[active];
		if (scene) run(() => editor.commands.moveScene(scene.id, active + delta));
	}

	/**
	 * Run an action button's command; when the update disables that button while
	 * it had focus, move focus to the active scene so keyboard users keep their place.
	 */
	async function act(event: MouseEvent, command: () => void): Promise<void> {
		const button = event.currentTarget as HTMLButtonElement;
		command();
		await tick();
		const focused = document.activeElement;
		if (button.disabled && (focused === button || focused === null || focused === document.body)) await focusScene(active);
	}
</script>

<div class="cf-strip">
	<ol class="cf-strip__list" aria-label={m.scenes} bind:this={list}>
		{#each scenes as scene, index (scene.id)}
			<li class="cf-strip__item">
				<button
					type="button"
					class="cf-strip__scene"
					tabindex={index === focusIndex ? 0 : -1}
					aria-current={index === active ? 'true' : undefined}
					aria-label={formatMessage(m.sceneItem, { number: index + 1, name: sceneName(index), duration: duration(index), transition: transitionName(index) })}
					onclick={() => select(index)}
					onkeydown={(event) => onKeydown(event, index)}
					onfocus={() => (focusIndex = index)}
				>
					<span class="cf-strip__number" aria-hidden="true">{index + 1}</span>
					<span class="cf-strip__name" aria-hidden="true">{sceneName(index)}</span>
					<span class="cf-strip__meta" aria-hidden="true" title={`${duration(index)} · ${transitionName(index)}`}>{duration(index)} · {transitionShort(index)}</span>
				</button>
			</li>
		{/each}
	</ol>
	<div class="cf-strip__actions" role="group" aria-label={m.sceneActions}>
		<button type="button" class="cf-button" onclick={() => run(() => editor.commands.addScene())}>{m.addScene}</button>
		<button type="button" class="cf-button" onclick={() => run(() => editor.commands.duplicateScene())}>{m.duplicateScene}</button>
		<button type="button" class="cf-button" disabled={scenes.length <= 1} onclick={(event) => act(event, () => run(() => editor.commands.removeScene()))}>{m.deleteScene}</button>
		<button type="button" class="cf-button" aria-label={m.moveSceneLeft} title={m.moveSceneLeft} disabled={active <= 0} onclick={(event) => act(event, () => move(-1))}>
			<span aria-hidden="true">←</span>
		</button>
		<button
			type="button"
			class="cf-button"
			aria-label={m.moveSceneRight}
			title={m.moveSceneRight}
			disabled={active >= scenes.length - 1}
			onclick={(event) => act(event, () => move(1))}
		>
			<span aria-hidden="true">→</span>
		</button>
	</div>
</div>

<style>
	.cf-strip {
		display: flex;
		align-items: stretch;
		gap: 12px;
		min-width: 0;
	}

	.cf-strip__list {
		display: flex;
		gap: 8px;
		flex: 1 1 auto;
		min-width: 0;
		margin: 0;
		padding: 4px;
		list-style: none;
		overflow-x: auto;
	}

	.cf-strip__item {
		flex: none;
	}

	.cf-strip__scene {
		display: grid;
		grid-template-columns: auto 1fr;
		grid-template-areas: 'number name' 'number meta';
		column-gap: 8px;
		align-items: center;
		width: 168px;
		padding: 8px 10px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 8px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}

	.cf-strip__scene[aria-current='true'] {
		border-color: var(--cf-accent, #3446c7);
		box-shadow: inset 0 0 0 1px var(--cf-accent, #3446c7);
	}

	.cf-strip__scene:focus-visible,
	.cf-button:focus-visible {
		outline: 3px solid var(--cf-focus, #1a5fd1);
		outline-offset: 2px;
	}

	.cf-strip__number {
		grid-area: number;
		display: grid;
		place-items: center;
		min-width: 1.75em;
		height: 1.75em;
		border-radius: 999px;
		background: var(--cf-bg, #f4f5f7);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}

	.cf-strip__scene[aria-current='true'] .cf-strip__number {
		background: var(--cf-accent, #3446c7);
		color: var(--cf-on-accent, #ffffff);
	}

	.cf-strip__name {
		grid-area: name;
		overflow: hidden;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cf-strip__meta {
		grid-area: meta;
		overflow: hidden;
		color: var(--cf-muted, #575d6b);
		font-size: 0.8125em;
		font-variant-numeric: tabular-nums;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cf-strip__actions {
		display: flex;
		flex-wrap: wrap;
		align-content: center;
		gap: 6px;
		flex: none;
		max-width: 50%;
	}

	.cf-button {
		min-height: 32px;
		padding: 4px 12px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		cursor: pointer;
	}

	.cf-button:hover:not(:disabled) {
		border-color: var(--cf-accent, #3446c7);
	}

	.cf-button:disabled {
		color: var(--cf-muted, #575d6b);
		cursor: not-allowed;
		opacity: 0.6;
	}
</style>
