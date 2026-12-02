/**
 * Chromium flags of the parity suite's client side (CF-407). No imports: `vitest.config.ts` loads this file, and Vite
 * loads a config without `resolve.alias`, so it must reach neither a workspace package nor `@hyperframes/engine`.
 *
 * They mirror the producer's own launch flags (`buildChromeArgs` in `@hyperframes/engine` 0.9.107,
 * dist/services/browserManager.js), so the client draws text and colour under the same settings as the server:
 *
 * - `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`: software WebGL (the producer's
 *   `browserGpuMode: 'software'`), so the goldens do not depend on the host's GPU;
 * - `--font-render-hinting=none`: headless Chrome on Linux hints fonts fully by default, which rounds every glyph
 *   advance to a whole pixel, so `measureText` widths and therefore line breaks differ from the producer (which turns
 *   hinting off and lays glyphs out on fractional advances). The first Docker run (GitHub run 46931836141) failed
 *   every scene with Latin text on exactly that: `text-latin` broke "dog," onto line 3 on the client and kept it on
 *   line 2 on the server, and every other text line was a few pixels wider. CJK advances are whole pixels either way,
 *   which is why `text-japanese` passed. macOS ignores the flag (CoreText), so local runs score about 1.0 with or
 *   without it;
 * - `--disable-lcd-text`: greyscale glyph anti-aliasing, no subpixel colour fringes;
 * - `--force-color-profile=srgb`, `--force-device-scale-factor=1`: no display colour profile or DPR scaling.
 *
 * Not copied: `--disable-gpu-compositing` and the BeginFrame / deterministic-mode flags. The client reads its pixels
 * from WebGL (`readPixels`), not from the compositor, and those flags need a BeginFrame driver.
 *
 * `test/browser-args.test.ts` fails when an engine bump stops producing any of these flags.
 */
export const PARITY_CHROME_ARGS: readonly string[] = Object.freeze([
	'--use-gl=angle',
	'--use-angle=swiftshader',
	'--enable-unsafe-swiftshader',
	'--font-render-hinting=none',
	'--disable-lcd-text',
	'--force-color-profile=srgb',
	'--force-device-scale-factor=1'
]);

/**
 * The Chrome binary the client launches: `CF_PARITY_CHROME` (set by tests/parity/client.Dockerfile to the producer's
 * own chrome-headless-shell, installed by the same `hyperframes browser ensure` as the render-server image), else
 * undefined (Playwright's Chromium, as on a development machine).
 */
export function parityChromePath(env: Record<string, string | undefined> = process.env): string | undefined {
	const path = env.CF_PARITY_CHROME?.trim();
	return path ? path : undefined;
}
