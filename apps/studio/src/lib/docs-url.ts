/** The published guides and API reference (CF-504). */
export const HOSTED_DOCS_URL = 'https://walker-di.github.io/canvasforge/docs/';

/**
 * Where the Studio's Docs link goes, from the build-time `VITE_DOCS_URL`. `.github/workflows/pages.yml` builds the
 * documentation next to the Studio and sets it to `docs/` (relative, so it follows `BASE_PATH`). Everywhere else
 * (`bun run dev:studio`, a plain `build:studio` and its preview, the CI artifact) there is no local `docs/`, so
 * the link opens the hosted site instead of a 404.
 */
export function docsUrl(value: string | undefined): string {
	return value === undefined || value.trim() === '' ? HOSTED_DOCS_URL : value.trim();
}
