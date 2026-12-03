<!--
@component
The SVG recolour group (CF-206), shared by the Studio header and the
Inspector (CF-208): one labelled colour field per original colour of the
selected SVG element (most used first, up to 16) and "Reset colours". Each
field recolours through `commands.setSvgColor` (a drag on one field is one
undo step; back to the original colour removes the entry).
-->
<script lang="ts">
	import type { Editor, SvgNode } from '@canvasforge/editor';
	import { tick } from 'svelte';
	import { formatMessage, type Messages } from './messages.js';

	interface Props {
		editor: Editor;
		/** The SVG node whose colours are shown. */
		node: SvgNode;
		/** Resolved messages. */
		m: Messages;
		disabled?: boolean;
		/** Called with a refused edit's error message. */
		onerror?: (message: string) => void;
		/** Class of the group (the Studio header styles it as a toolbar). */
		class?: string;
		/** Class of each colour field. */
		fieldClass?: string;
		/** Class of the reset button. */
		buttonClass?: string;
	}

	const { editor, node, m, disabled = false, onerror, class: className = '', fieldClass = '', buttonClass = '' }: Props = $props();

	/** Most colour fields shown (the most used colours first). */
	const MAX_SWATCHES = 16;
	const key = $derived(`${node.id}\n${node.assetId}`);
	let palette: { key: string; colors: readonly string[] } | undefined = $state.raw();
	const colors = $derived(palette !== undefined && palette.key === key ? palette.colors : []);

	// Read the palette (the SVG's original colours) when the node or its asset changes.
	$effect(() => {
		const current = key;
		const id = node.id;
		let live = true;
		editor.svgPalette(id).then(
			(uses) => {
				if (live) palette = { key: current, colors: uses.slice(0, MAX_SWATCHES).map((use) => use.color) };
			},
			() => {
				if (live) palette = { key: current, colors: [] };
			}
		);
		return () => {
			live = false;
		};
	});

	function colorValue(value: string): string {
		return /^#[0-9a-f]{6}/iu.test(value) ? value.slice(0, 7).toLowerCase() : '#000000';
	}

	function recolor(from: string, to: string): void {
		try {
			editor.commands.setSvgColor(node.id, from, to.toLowerCase() === from.slice(0, 7) ? null : to);
		} catch (error) {
			onerror?.(error instanceof Error ? error.message : String(error));
		}
	}

	async function reset(event: MouseEvent): Promise<void> {
		const button = event.currentTarget as HTMLButtonElement;
		try {
			editor.commands.setSvgRecolor(node.id, undefined);
		} catch (error) {
			onerror?.(error instanceof Error ? error.message : String(error));
			return;
		}
		await tick();
		// The button disabled itself: keep keyboard users on the stage rather than the page body.
		const active = document.activeElement;
		if (button.disabled && (active === button || active === null || active === document.body) && editor.overlay?.isConnected) editor.overlay.focus({ preventScroll: true });
	}
</script>

<div class={className} role="group" aria-label={m.svgColors} data-cf-svg-colors="">
	{#each colors as color, index (color)}
		<input
			type="color"
			class={fieldClass}
			aria-label={formatMessage(m.svgColor, { number: index + 1, color })}
			title={color}
			{disabled}
			value={colorValue(node.recolor?.[color] ?? color)}
			oninput={(event) => recolor(color, (event.currentTarget as HTMLInputElement).value)}
		/>
	{/each}
	<button type="button" class={buttonClass} disabled={disabled || node.recolor === undefined} onclick={reset}>{m.resetSvgColors}</button>
</div>
