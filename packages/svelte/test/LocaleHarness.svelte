<!--
Test harness: renders <Studio> with `messages` held in host state, so a test can switch the
locale at runtime (as a host's language picker would).
-->
<script lang="ts">
	import type { Editor } from '@canvasforge/editor';
	import { untrack, type ComponentProps } from 'svelte';
	import Studio from '../src/Studio.svelte';
	import type { MessageOverrides } from '../src/messages.js';

	type Props = Omit<ComponentProps<typeof Studio>, 'editor' | 'messages'> & {
		initialMessages?: MessageOverrides;
		/** Called once the editor exists, with a setter for the host's `messages`. */
		onready: (editor: Editor, setMessages: (next: MessageOverrides | undefined) => void) => void;
	};

	const { initialMessages, onready, ...rest }: Props = $props();
	let messages: MessageOverrides | undefined = $state.raw(untrack(() => initialMessages));
	let editor: Editor | undefined = $state();

	$effect(() => {
		if (editor) onready(editor, (next) => (messages = next));
	});
</script>

<Studio {...rest} {messages} bind:editor />
