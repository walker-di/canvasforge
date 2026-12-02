/**
 * The sub-path the Studio is served from (CF-503), from the `BASE_PATH`
 * environment variable: `/canvasforge` for GitHub Pages
 * (`.github/workflows/pages.yml`), empty (the default) to serve from the
 * root. It must start with `/`, must not end with one, and may hold only
 * URL path characters, so it can be used as SvelteKit's `paths.base` as is.
 * @throws Error naming the bad value.
 */
export function basePath(value: string | undefined): '' | `/${string}` {
	const base = value ?? '';
	if (base === '') return '';
	if (!/^(?:\/[A-Za-z0-9._~-]+)+$/u.test(base)) throw new Error(`BASE_PATH must start with "/", not end with one and hold only letters, digits and . _ ~ - between slashes, got "${base}"`);
	return base as `/${string}`;
}
