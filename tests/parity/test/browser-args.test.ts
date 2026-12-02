// The parity client's Chrome launch (CF-407): the producer's font and colour flags, and in the Docker job the producer's
// own chrome-headless-shell. The first Docker run (GitHub run 46931836141) failed every Latin-text frame because the
// client ran Linux headless Chrome's default full hinting (whole-pixel advances, different line breaks) while the
// producer turns hinting off; these tests keep the two launches from drifting apart again.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PARITY_CHROME_ARGS, parityChromePath } from '../browser-args.js';
import { browserMismatch, chromeVersion } from '../report.js';

const SUITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = resolve(SUITE, '../..');
/** The engine the render server (and so the producer) runs, from render-server's own dependencies. */
const ENGINE = resolve(ROOT, 'packages/render-server/node_modules/@hyperframes/engine');

type BuildChromeArgs = (options: { width: number; height: number; captureMode?: 'screenshot' | 'beginframe'; platform?: NodeJS.Platform }, config?: { browserGpuMode?: 'software' | 'hardware' | 'auto' }) => string[];

async function engineChromeArgs(platform: NodeJS.Platform): Promise<string[]> {
	const { buildChromeArgs } = (await import(pathToFileURL(resolve(ENGINE, 'dist/index.js')).href)) as { buildChromeArgs: BuildChromeArgs };
	return buildChromeArgs({ width: 800, height: 600, captureMode: 'screenshot', platform }, { browserGpuMode: 'software' });
}

describe('parity client Chrome flags', () => {
	it('are all flags the producer launches its Chrome with (buildChromeArgs of @hyperframes/engine, software GPU mode)', { timeout: 60_000 }, async () => {
		for (const platform of ['linux', 'darwin'] as const) {
			const engine = await engineChromeArgs(platform);
			expect(PARITY_CHROME_ARGS.filter((flag) => !engine.includes(flag)), `flags the engine no longer passes on ${platform}`).toEqual([]);
		}
	});

	it('include the font and colour flags whose absence broke the first Docker run', () => {
		for (const flag of ['--font-render-hinting=none', '--disable-lcd-text', '--force-color-profile=srgb', '--force-device-scale-factor=1']) expect(PARITY_CHROME_ARGS).toContain(flag);
		// The client reads WebGL pixels, not the compositor: no software compositing, no BeginFrame control.
		expect(PARITY_CHROME_ARGS.some((flag) => /disable-gpu-compositing|begin-frame|deterministic/u.test(flag))).toBe(false);
	});

	it('the pinned binary comes from CF_PARITY_CHROME only when it is set', () => {
		expect(parityChromePath({})).toBeUndefined();
		expect(parityChromePath({ CF_PARITY_CHROME: '  ' })).toBeUndefined();
		expect(parityChromePath({ CF_PARITY_CHROME: '/opt/hf/shell/chrome-headless-shell' })).toBe('/opt/hf/shell/chrome-headless-shell');
	});

	it('vitest.config.ts launches the client with them (and the pinned binary when set)', () => {
		const config = readFileSync(resolve(SUITE, 'vitest.config.ts'), 'utf8');
		expect(config).toMatch(/args: \[\.\.\.PARITY_CHROME_ARGS\]/u);
		expect(config).toMatch(/executablePath: chrome/u);
	});
});

describe('parity client image (client.Dockerfile)', () => {
	const dockerfile = readFileSync(resolve(SUITE, 'client.Dockerfile'), 'utf8');
	const serverDockerfile = readFileSync(resolve(ROOT, 'packages/render-server/Dockerfile'), 'utf8');
	const engineVersion = (JSON.parse(readFileSync(resolve(ENGINE, 'package.json'), 'utf8')) as { version: string }).version;

	it('installs the producer\'s chrome-headless-shell with the same HyperFrames CLI as the render-server image', () => {
		const pinned = (text: string): string[] => [...text.matchAll(/npx --yes hyperframes@([0-9.]+) browser ensure/gu)].map((match) => match[1]!);
		expect(pinned(serverDockerfile)).toEqual([engineVersion]);
		expect(pinned(dockerfile)).toEqual([engineVersion]);
	});

	it('points CF_PARITY_CHROME at it, fails the build when it is missing, and keeps Playwright for its libraries', () => {
		expect(dockerfile).toMatch(/^ENV CF_PARITY_CHROME=\S+chrome-headless-shell$/mu);
		expect(dockerfile).toMatch(/--version/u);
		expect(dockerfile).toMatch(/playwright@[0-9.]+ install --with-deps chromium/u);
	});
});

describe('browser versions in the report', () => {
	it('reads a Chrome version from a user agent and from --version', () => {
		expect(chromeVersion('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.8127.88 Safari/537.36')).toBe('158.0.8127.88');
		expect(chromeVersion('Google Chrome for Testing 158.0.8127.88')).toBe('158.0.8127.88');
		expect(chromeVersion(undefined)).toBeUndefined();
		expect(chromeVersion('no version')).toBeUndefined();
	});

	it('require the same build on both sides only when the client is pinned', () => {
		const ua = (version: string): string => `Mozilla/5.0 HeadlessChrome/${version} Safari/537.36`;
		const pinned = '/opt/hf/shell/chrome-headless-shell';
		expect(browserMismatch({ userAgent: ua('158.0.8127.88'), executable: pinned }, { version: 'Google Chrome for Testing 158.0.8127.88' })).toBeUndefined();
		expect(browserMismatch({ userAgent: ua('151.0.7700.10'), executable: pinned }, { version: 'Google Chrome for Testing 158.0.8127.88' })).toMatch(/is not the producer's/u);
		expect(browserMismatch({ userAgent: ua('158.0.8127.88'), executable: pinned }, { error: 'no shell' })).toMatch(/unknown/u);
		expect(browserMismatch({ userAgent: ua('158.0.8127.88'), executable: pinned }, undefined)).toMatch(/unknown/u);
		// Unpinned (a development machine): reported, not required.
		expect(browserMismatch({ userAgent: ua('151.0.7700.10'), executable: null }, { version: 'Google Chrome for Testing 158.0.8127.88' })).toBeUndefined();
		expect(browserMismatch(undefined, undefined)).toBeUndefined();
	});
});
