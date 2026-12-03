<script lang="ts">
	import type { Easing } from '@canvasforge/editor';
	import { untrack } from 'svelte';
	import EasingEditor from '../src/EasingEditor.svelte';
	import type { Messages } from '../src/messages.js';

	const {
		initial,
		m,
		onapply,
		onclose,
		onready
	}: {
		initial: Easing | undefined | 'mixed';
		m: Messages;
		onapply: (easing: Easing) => void;
		onclose: () => void;
		onready: (set: (next: Easing | undefined | 'mixed') => void) => void;
	} = $props();
	let value: Easing | undefined | 'mixed' = $state(untrack(() => initial));

	$effect(() => {
		onready((next) => (value = next));
	});
</script>

<EasingEditor {value} {m} {onapply} {onclose} />
