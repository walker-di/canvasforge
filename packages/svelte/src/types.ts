import type { EditorOptions } from '@canvasforge/editor';

/** Colour theme of `<Studio>`: fixed light or dark, or `auto` (follows `prefers-color-scheme`). */
export type StudioTheme = 'light' | 'dark' | 'auto';

/**
 * `createEditor` options `<Studio>` passes through (everything it does not set
 * itself). The interaction strings come from the Studio's `messages`, and the
 * Studio announces selection changes in its own status line, so
 * `interaction.announce` defaults to `false` here.
 */
export type StudioEditorOptions = Omit<EditorOptions, 'document' | 'assets' | 'fonts' | 'mount' | 'messages'>;

/** What `<Studio>` shows (CF-501): the editor, or one of the storyboard views. */
export type StudioView = 'design' | 'board' | 'ekonte' | 'animatic';

/** Every {@link StudioView}, in the order of the Studio's view switcher. */
export const STUDIO_VIEWS: readonly StudioView[] = Object.freeze(['design', 'board', 'ekonte', 'animatic']);
