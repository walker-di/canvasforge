import type { EditorOptions } from '@canvasforge/editor';

/** Colour theme of `<Studio>`: fixed light or dark, or `auto` (follows `prefers-color-scheme`). */
export type StudioTheme = 'light' | 'dark' | 'auto';

/** `createEditor` options `<Studio>` passes through (everything it does not set itself). */
export type StudioEditorOptions = Omit<EditorOptions, 'document' | 'assets' | 'fonts' | 'mount'>;
