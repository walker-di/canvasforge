// CF-401: the determinism rewrite the HyperFrames runtime build applies to third-party modules.
import { describe, expect, test } from 'bun:test';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { collectLicenses, packageRootOf, rewriteForDeterminism } from '../build-hyperframes-runtime.ts';

const SHIM = '/shim.ts';
const rewrite = (source: string): string | undefined => rewriteForDeterminism(source, 'lib.mjs', SHIM);
const body = (source: string): string => {
	const out = rewrite(source);
	if (out === undefined) throw new Error('not rewritten');
	expect(out.startsWith(`import { __cfShim } from "${SHIM}";\n`)).toBe(true);
	return out.slice(out.indexOf('\n') + 1);
};

describe('rewriteForDeterminism', () => {
	test('replaces clock, random and frame-callback references in ES modules', () => {
		expect(body('export const t = () => performance.now() + Date.now() * Math.random();')).toBe(
			'export const t = () => __cfShim.performanceNow() + __cfShim.dateNow() * __cfShim.random();'
		);
		expect(body('export function f(cb) { return requestAnimationFrame(cb) + cancelAnimationFrame(1); }')).toBe(
			'export function f(cb) { return __cfShim.requestAnimationFrame(cb) + __cfShim.cancelAnimationFrame(1); }'
		);
	});

	test('follows global receivers, element access and references that are not calls', () => {
		expect(body("export const a = [globalThis.performance.now, window.Date['now'], self.requestAnimationFrame, (Math).random];")).toBe(
			'export const a = [__cfShim.performanceNow, __cfShim.dateNow, __cfShim.requestAnimationFrame, __cfShim.random];'
		);
		expect(body('export const o = { requestAnimationFrame };')).toBe('export const o = { requestAnimationFrame: __cfShim.requestAnimationFrame };');
	});

	test('leaves comments, strings, other receivers, declarations and polyfill assignments alone', () => {
		expect(rewrite('// Date.now()\nexport const s = "Math.random()";')).toBeUndefined();
		expect(rewrite('export const x = clock.performance.now() + ticker.requestAnimationFrame;')).toBeUndefined();
		expect(rewrite('export class A { requestAnimationFrame() {} }\nexport const o = { requestAnimationFrame: 1 };')).toBeUndefined();
		expect(body('performance.now = () => 0;\nexport const t = Date.now();')).toBe('performance.now = () => 0;\nexport const t = __cfShim.dateNow();');
		expect(rewrite('export const n = 1;')).toBeUndefined();
	});

	test('refuses CommonJS files that use one of the APIs', () => {
		expect(() => rewrite('module.exports = () => Date.now();')).toThrow(/CommonJS\/script file uses Date\.now/u);
		expect(rewrite('module.exports = 1;')).toBeUndefined();
	});
});

describe('bundled licences', () => {
	test('finds the package that owns a node_modules file, scoped or not', () => {
		expect(packageRootOf('/r/node_modules/.bun/three@0.187.0/node_modules/three/build/three.module.js')).toBe('/r/node_modules/.bun/three@0.187.0/node_modules/three');
		expect(packageRootOf('/r/node_modules/@pixi/a/lib/x.mjs')).toBe('/r/node_modules/@pixi/a');
		expect(packageRootOf('/r/src/x.ts')).toBeUndefined();
	});

	test('collects each package once with its licence text', () => {
		const pixi = realpathSync(fileURLToPath(new URL('../../packages/renderer-pixi/node_modules/pixi.js/package.json', import.meta.url)));
		const packages = collectLicenses([pixi, pixi]);
		expect(packages.map((pkg) => pkg.name)).toEqual(['pixi.js']);
		expect(packages[0]!.license).toBe('MIT');
		expect(packages[0]!.text).toMatch(/Permission is hereby granted/u);
	});
});
