<!--
Test harness: renders <Studio> with `bind:editor` and reports the editor once it exists.
-->
<script lang="ts">
	import type { Editor } from '@canvasforge/editor';
	import type { ComponentProps } from 'svelte';
	import Studio from '../src/Studio.svelte';

	type Props = Omit<ComponentProps<typeof Studio>, 'editor'> & { onready: (editor: Editor) => void };

	const { onready, ...rest }: Props = $props();
	let editor: Editor | undefined = $state();

	$effect(() => {
		if (editor) onready(editor);
	});
</script>

<Studio {...rest} bind:editor />
