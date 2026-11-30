<!--
Test harness: a runes host that keeps its document in deep `$state` (a proxy),
the usual Svelte 5 pattern, and writes `onchange` documents back into it.
-->
<script lang="ts">
	import type { CFDocument, Editor } from '@canvasforge/editor';
	import { untrack, type ComponentProps } from 'svelte';
	import Studio from '../src/Studio.svelte';

	type Props = Omit<ComponentProps<typeof Studio>, 'editor' | 'document' | 'onchange'> & {
		initial: CFDocument;
		/** Called once the editor exists, with a setter for the host's `$state` document. */
		onready: (editor: Editor, setDocument: (next: CFDocument) => void) => void;
		/** Called with the host's (proxied) document after each `onchange`. */
		onhostchange?: (document: CFDocument) => void;
	};

	const { initial, onready, onhostchange, ...rest }: Props = $props();
	let document: CFDocument = $state(untrack(() => structuredClone(initial)));
	let editor: Editor | undefined = $state();

	$effect(() => {
		if (editor) onready(editor, (next) => (document = next));
	});
</script>

<Studio
	{...rest}
	{document}
	onchange={(next) => {
		document = next;
		onhostchange?.(document);
	}}
	bind:editor
/>
