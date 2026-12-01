import type { NodeType } from '@canvasforge/core';

/**
 * Strings of the interaction layer (screen-reader output, the viewport's
 * label and the name of a new group). Placeholders are `{name}`, filled by
 * {@link formatInteractionMessage}. Hosts pass translations through
 * `createInteraction({ messages })` and later `Interaction.setMessages`.
 */
export interface InteractionMessages {
	/** `aria-label` given to the viewport when it has none (it becomes focusable for keyboard editing). */
	viewport: string;
	/** Announced when the selection becomes empty. */
	selectionNone: string;
	/** Announced when exactly one element is selected. Placeholder: `{name}` (node name, or its type from {@link InteractionMessages.nodeTypes}). */
	selectionOne: string;
	/** Announced when several elements are selected. Placeholder: `{count}`. */
	selectionMany: string;
	/** Announced when crop mode starts (CF-203). Placeholder: `{name}` (node name, or its type). */
	cropStart: string;
	/** Announced when crop mode ends. Placeholder: `{name}`. */
	cropEnd: string;
	/** Announced when inline text editing starts (CF-204). Placeholder: `{name}` (node name, or its type). */
	textEditStart: string;
	/** Announced when inline text editing ends. Placeholder: `{name}`. */
	textEditEnd: string;
	/** Accessible name of the inline text box when the node has no name. */
	textEditor: string;
	/** Name of a group made by the `group` command (Ctrl/Cmd+G). */
	groupName: string;
	/** Name of each node type, used for a node without a name. */
	nodeTypes: Readonly<Record<NodeType, string>>;
}

/** Partial overrides of {@link InteractionMessages}; `nodeTypes` is merged key by key. */
export type InteractionMessageOverrides = Partial<Omit<InteractionMessages, 'nodeTypes'>> & {
	nodeTypes?: Partial<Record<NodeType, string>> | undefined;
};

/** English strings (the default). */
export const defaultInteractionMessages: Readonly<InteractionMessages> = Object.freeze({
	viewport: 'Canvas editing area',
	selectionNone: 'Selection cleared',
	selectionOne: '1 element selected: {name}',
	selectionMany: '{count} elements selected',
	cropStart: 'Cropping {name}. Drag to move the image in its frame, drag a corner to scale it, arrow keys to nudge; Enter or Escape to finish.',
	cropEnd: 'Finished cropping {name}.',
	textEditStart: 'Editing text {name}. Ctrl or Cmd with B, I or U for bold, italic or underline; Alt+F10 for the formatting toolbar; Escape to finish.',
	textEditEnd: 'Finished editing text {name}.',
	textEditor: 'Text',
	groupName: 'Group',
	nodeTypes: Object.freeze({
		group: 'group',
		shape: 'shape',
		path: 'path',
		text: 'text',
		image: 'image',
		svg: 'SVG',
		video: 'video',
		audio: 'audio',
		model3d: '3D model',
		procedural: 'procedural'
	})
});

/**
 * Merge overrides onto a base set of strings (default
 * {@link defaultInteractionMessages}); `nodeTypes` is merged key by key and
 * `undefined` values are ignored.
 */
export function resolveInteractionMessages(overrides?: InteractionMessageOverrides, base: Readonly<InteractionMessages> = defaultInteractionMessages): InteractionMessages {
	const out: InteractionMessages = { ...base, nodeTypes: { ...base.nodeTypes } };
	if (!overrides) return out;
	for (const key of ['viewport', 'selectionNone', 'selectionOne', 'selectionMany', 'cropStart', 'cropEnd', 'textEditStart', 'textEditEnd', 'textEditor', 'groupName'] as const) {
		const value = overrides[key];
		if (typeof value === 'string') out[key] = value;
	}
	const types: Record<string, string> = { ...base.nodeTypes };
	for (const [type, label] of Object.entries(overrides.nodeTypes ?? {})) {
		if (typeof label === 'string') types[type] = label;
	}
	out.nodeTypes = types as Record<NodeType, string>;
	return out;
}

/** Replace each `{key}` in `template` with `values[key]`; unknown placeholders stay as they are. */
export function formatInteractionMessage(template: string, values: Readonly<Record<string, string | number>>): string {
	return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}
