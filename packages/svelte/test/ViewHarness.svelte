<!--
Test harness: <Studio> whose view the host changes from outside through `bind:view` (as a page's hash routing does).
-->
<script lang="ts">
	import type { Editor } from '@canvasforge/editor';
	import type { ComponentProps } from 'svelte';
	import Studio from '../src/Studio.svelte';
	import type { StudioView } from '../src/index.js';

	type Props = Omit<ComponentProps<typeof Studio>, 'editor' | 'view'> & { onready: (editor: Editor) => void };

	const { onready, ...rest }: Props = $props();
	let editor: Editor | undefined = $state();
	let view: StudioView = $state('design');

	/** Change the view the way a host does: by writing the bound prop, not through the tabs. */
	export function setView(next: StudioView): void {
		view = next;
	}

	$effect(() => {
		if (editor) onready(editor);
	});
</script>

<Studio {...rest} bind:editor bind:view />
