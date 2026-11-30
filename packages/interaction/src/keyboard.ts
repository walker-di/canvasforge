import type { ReorderDirection } from './commands.js';

/** The subset of a `KeyboardEvent` the shortcut table reads. */
export interface KeyLike {
	/** `KeyboardEvent.key`. */
	readonly key: string;
	/** `KeyboardEvent.code` (layout-independent; used for `[` / `]`). */
	readonly code?: string | undefined;
	readonly shiftKey?: boolean | undefined;
	readonly ctrlKey?: boolean | undefined;
	readonly metaKey?: boolean | undefined;
	readonly altKey?: boolean | undefined;
	/** IME composition in progress: never a shortcut. */
	readonly isComposing?: boolean | undefined;
}

/** A keyboard shortcut of the interaction layer (see {@link resolveKeyCommand}). */
export type KeyCommand =
	| { readonly type: 'escape' }
	| { readonly type: 'enter' }
	| { readonly type: 'delete' }
	| { readonly type: 'nudge'; readonly dx: number; readonly dy: number }
	| { readonly type: 'select-all' }
	| { readonly type: 'group' }
	| { readonly type: 'ungroup' }
	| { readonly type: 'duplicate' }
	| { readonly type: 'reorder'; readonly direction: ReorderDirection };

/** Options of {@link resolveKeyCommand}. */
export interface KeyOptions {
	/** Arrow-key step, scene px. Default 1. */
	nudge?: number | undefined;
	/** Shift+arrow step, scene px. Default 10. */
	bigNudge?: number | undefined;
}

/** Default arrow-key step, scene px. */
export const DEFAULT_NUDGE_PX = 1;
/** Default Shift+arrow step, scene px. */
export const DEFAULT_BIG_NUDGE_PX = 10;

/**
 * Map a key press to a command, or `null` when it is not a shortcut of the
 * interaction layer. `Ctrl` means Ctrl or Cmd (Meta).
 *
 * | Keys | Command |
 * |---|---|
 * | Escape | `escape` (cancel drag, leave crop mode, leave group, clear selection) |
 * | Enter (no modifiers) | `enter` (enter crop mode on one croppable node, or leave it) |
 * | Delete, Backspace (no Ctrl/Alt) | `delete` |
 * | Arrows (no Ctrl/Alt) | `nudge` by `nudge`, with Shift by `bigNudge` (pans the image in crop mode) |
 * | Ctrl+A | `select-all` |
 * | Ctrl+G / Shift+Ctrl+G | `group` / `ungroup` |
 * | Ctrl+D | `duplicate` |
 * | Ctrl+] / Ctrl+[ | `reorder` forward / backward; with Shift front / back |
 *
 * Alt with Ctrl is never a shortcut; nothing matches while `isComposing`.
 */
export function resolveKeyCommand(e: KeyLike, options: KeyOptions = {}): KeyCommand | null {
	if (e.isComposing === true) return null;
	const ctrl = e.ctrlKey === true || e.metaKey === true;
	const shift = e.shiftKey === true;
	const alt = e.altKey === true;
	if (e.key === 'Escape') return ctrl || alt ? null : { type: 'escape' };
	if (!ctrl) {
		if (alt) return null;
		if (e.key === 'Delete' || e.key === 'Backspace') return { type: 'delete' };
		if (e.key === 'Enter') return shift ? null : { type: 'enter' };
		const step = shift ? (options.bigNudge ?? DEFAULT_BIG_NUDGE_PX) : (options.nudge ?? DEFAULT_NUDGE_PX);
		switch (e.key) {
			case 'ArrowLeft':
				return { type: 'nudge', dx: -step, dy: 0 };
			case 'ArrowRight':
				return { type: 'nudge', dx: step, dy: 0 };
			case 'ArrowUp':
				return { type: 'nudge', dx: 0, dy: -step };
			case 'ArrowDown':
				return { type: 'nudge', dx: 0, dy: step };
			default:
				return null;
		}
	}
	if (alt) return null;
	const key = e.key.toLowerCase();
	if (key === 'a' && !shift) return { type: 'select-all' };
	if (key === 'g') return shift ? { type: 'ungroup' } : { type: 'group' };
	if (key === 'd' && !shift) return { type: 'duplicate' };
	const forward = e.code === 'BracketRight' || e.key === ']' || e.key === '}';
	const backward = e.code === 'BracketLeft' || e.key === '[' || e.key === '{';
	if (forward) return { type: 'reorder', direction: shift ? 'front' : 'forward' };
	if (backward) return { type: 'reorder', direction: shift ? 'back' : 'backward' };
	return null;
}
