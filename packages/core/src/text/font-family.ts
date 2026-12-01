/**
 * Font family as the renderer uses it for measuring and drawing: every C0
 * control character (U+0000-U+001F) and DEL (U+007F) becomes a space, since
 * they make a CSS `font` value invalid (a browser would silently keep the
 * previous font). Other characters are kept as they are.
 */
export function sanitizeFontFamily(family: string): string {
	return family.replace(/[\u0000-\u001f\u007f]/gu, ' ');
}
