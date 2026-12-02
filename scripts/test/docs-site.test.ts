// CF-504: the documentation site (docs/guides + the typedoc API reference) and the guide snippet checker.
import { describe, expect, test } from 'bun:test';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { CHECKED_LANGUAGES, extractRegion, languageOf, listGuides, syncGuide, syncGuides } from '../docs-snippets.ts';
import { inheritedFromThirdParty } from '../typedoc-plugin-own-members.mjs';
import { REPO_ROOT } from './fixture.ts';

const json = async (path: string) => JSON.parse(await readFile(join(REPO_ROOT, path), 'utf8')) as Record<string, unknown>;

const FOOTER_URL = 'https://ai-maker-lab.com/storyboard?utm_source=canvasforge&amp;utm_medium=docs';

describe('typedoc.json', () => {
	test('documents every published package from its entry point, with the guides as the site', async () => {
		const config = await json('typedoc.json');
		expect(config.entryPointStrategy).toBe('packages');
		expect(config.entryPoints).toEqual(['packages/*']);
		expect(config.packageOptions).toEqual({ entryPoints: ['src/index.ts'] });
		// @canvasforge/svelte ships .svelte files, so it is documented from its built declarations.
		expect(await json('packages/svelte/typedoc.json')).toEqual({ entryPoints: ['dist/index.d.ts'], tsconfig: 'tsconfig.typedoc.json' });
		// Every package under packages/ is published (none is private), so packages/* covers them all.
		for (const name of await readdir(join(REPO_ROOT, 'packages'))) {
			const pkg = await json(`packages/${name}/package.json`).catch(() => null);
			if (pkg) expect(pkg.private, name).toBeUndefined();
		}
		expect(config.readme).toBe('docs/guides/README.md');
		const guides = (await listGuides(REPO_ROOT)).filter((path) => !path.endsWith('/README.md'));
		expect([...(config.projectDocuments as string[])].sort()).toEqual(guides);
	});

	test('fails on a link to a symbol that is not exported and on a broken link', async () => {
		const config = await json('typedoc.json');
		expect(config.treatWarningsAsErrors).toBe(true);
		expect(config.validation).toMatchObject({ notExported: true, invalidLink: true });
		expect(config.excludeExternals).toBe(true);
		expect(config.plugin).toEqual(['./scripts/typedoc-plugin-own-members.mjs']);
	});

	test('writes a gitignored folder, served under /canvasforge/docs/ with the production footer link', async () => {
		const config = await json('typedoc.json');
		expect(config.out).toBe('docs-site');
		expect((await readFile(join(REPO_ROOT, '.gitignore'), 'utf8')).split('\n')).toContain('docs-site/');
		expect(config.hostedBaseUrl).toBe('https://walker-di.github.io/canvasforge/docs/');
		expect(config.customFooterHtml).toContain(`href="${FOOTER_URL}"`);
		expect(config.customFooterHtml).toContain('Used in production');
		expect(config.customFooterHtml).toContain('AI Maker Lab Storyboard');
		expect(config.navigationLinks).toMatchObject({ Studio: 'https://walker-di.github.io/canvasforge/' });
		const scripts = (await json('package.json')).scripts as Record<string, string>;
		expect(scripts['docs:api']).toBe('typedoc');
		expect((await json('package.json')).devDependencies).toHaveProperty('typedoc');
	});

	test('the landing page shows the Studio screenshot and the production link', async () => {
		const readme = await readFile(join(REPO_ROOT, 'docs/guides/README.md'), 'utf8');
		expect(readme).toContain('](../images/studio-showcase.webp)');
		expect(readme).toContain('https://ai-maker-lab.com/storyboard?utm_source=canvasforge&utm_medium=docs');
	});
});

describe('pages.yml', () => {
	type Step = { name?: string; run?: string; uses?: string; env?: Record<string, string>; with?: Record<string, string> };

	test('builds the docs into the Studio artifact after the Studio, with the Svelte dist built first', async () => {
		const workflow = Bun.YAML.parse(await readFile(join(REPO_ROOT, '.github/workflows/pages.yml'), 'utf8')) as {
			jobs: Record<string, { steps: Step[] }>;
		};
		const steps = workflow.jobs.build!.steps;
		const packages = steps.findIndex((step) => step.run?.includes('tsc -b') && step.run.includes('build:svelte'));
		const studio = steps.findIndex((step) => step.run === 'bun run build:studio');
		const docs = steps.findIndex((step) => step.run === 'bun run docs:api --out apps/studio/build/docs');
		const upload = steps.findIndex((step) => step.uses?.startsWith('actions/upload-pages-artifact@'));
		expect(packages).toBeGreaterThan(-1);
		expect(docs).toBeGreaterThan(studio);
		expect(docs).toBeGreaterThan(packages);
		expect(upload).toBeGreaterThan(docs);
		expect(steps[upload]!.with).toEqual({ path: 'apps/studio/build' });
	});

	test('the Studio links the docs next to it only in the build that puts them there', async () => {
		const workflow = Bun.YAML.parse(await readFile(join(REPO_ROOT, '.github/workflows/pages.yml'), 'utf8')) as {
			jobs: Record<string, { steps: Step[] }>;
		};
		const steps = workflow.jobs.build!.steps;
		const studio = steps.find((step) => step.run === 'bun run build:studio')!;
		expect(studio.env).toEqual({ BASE_PATH: '/canvasforge', VITE_DOCS_URL: 'docs/' });
		// No other build of the Studio (ci.yml, dev:studio) sets it, so its link falls back to the hosted docs.
		const ci = await readFile(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
		expect(ci).not.toContain('VITE_DOCS_URL');
		const page = await readFile(join(REPO_ROOT, 'apps/studio/src/routes/+page.svelte'), 'utf8');
		expect(page).toContain('const DOCS_URL = docsUrl(import.meta.env.VITE_DOCS_URL);');
		expect(page).toContain('<a class="docs" href={DOCS_URL} rel="external">Docs</a>');
	});
});

/** The anchor GitHub gives a Markdown heading (github-slugger over the rendered text). */
function githubSlug(heading: string): string {
	const text = heading
		.replace(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1')
		.replace(/[`*]/gu, '')
		.trim()
		.toLowerCase();
	return text.replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /gu, '-');
}

describe('guide links', () => {
	test('githubSlug keeps what GitHub keeps', () => {
		expect(githubSlug('## `.cfz` bundles'.slice(3))).toBe('cfz-bundles');
		expect(githubSlug('Export PNG and MP4')).toBe('export-png-and-mp4');
		expect(githubSlug('`animate()` becomes keyframes')).toBe('animate-becomes-keyframes');
		expect(githubSlug('Docker: build and run')).toBe('docker-build-and-run');
	});

	test('every anchor a guide links to exists on GitHub too (typedoc builds its own; the site build checks those)', async () => {
		const guides = await listGuides(REPO_ROOT);
		const anchors = new Map<string, Set<string>>();
		for (const guide of guides) {
			const markdown = await readFile(join(REPO_ROOT, guide), 'utf8');
			const seen = new Map<string, number>();
			const slugs = new Set<string>();
			let fenced = false;
			for (const line of markdown.split('\n')) {
				if (line.startsWith('```')) fenced = !fenced;
				const heading = fenced ? null : /^#{1,6} (.+)$/u.exec(line);
				if (!heading) continue;
				const slug = githubSlug(heading[1]!);
				const count = seen.get(slug) ?? 0;
				seen.set(slug, count + 1);
				slugs.add(count === 0 ? slug : `${slug}-${count}`);
			}
			anchors.set(guide.slice('docs/guides/'.length), slugs);
		}
		const broken: string[] = [];
		for (const guide of guides) {
			const markdown = await readFile(join(REPO_ROOT, guide), 'utf8');
			for (const match of markdown.matchAll(/\]\((?:\.\/)?([a-z0-9-]+\.md)?#([^)\s]+)\)/gu)) {
				const target = match[1] ?? guide.slice('docs/guides/'.length);
				if (!anchors.get(target)?.has(match[2]!)) broken.push(`${guide}: ${match[0]}`);
			}
		}
		expect(broken).toEqual([]);
	});

	test('package READMEs (the API module pages) link files typedoc cannot render by URL, not into media/', async () => {
		// typedoc copies a relatively linked file that is not a package README into media/ and links the raw copy.
		const allowed = /^(?:\.\.\/[a-z0-9-]+\/README\.md(?:#[^)]*)?|.*\.(?:png|webp|svg|jpe?g|gif)|\.\.\/\.\.\/docs\/schema\/[a-z0-9.-]+\.json)$/u;
		const offending: string[] = [];
		for (const name of await readdir(join(REPO_ROOT, 'packages'))) {
			const readme = await readFile(join(REPO_ROOT, 'packages', name, 'README.md'), 'utf8').catch(() => null);
			if (readme === null) continue;
			for (const match of readme.matchAll(/\]\(([^)\s]+)\)/gu)) {
				const target = match[1]!;
				if (/^(?:[a-z]+:|#)/u.test(target)) continue;
				if (!allowed.test(target)) offending.push(`packages/${name}/README.md: ${target}`);
			}
		}
		expect(offending).toEqual([]);
	});
});

describe('guide statements checked against the code', () => {
	const guide = (name: string) => readFile(join(REPO_ROOT, 'docs/guides', name), 'utf8');
	const source = (path: string) => readFile(join(REPO_ROOT, path), 'utf8');
	const tableRow = (markdown: string, label: string) => {
		const row = markdown.split('\n').find((line) => line.startsWith(`| ${label} |`));
		expect(row, label).toBeDefined();
		return row!.split('|').slice(2, -1).map((cell) => cell.trim());
	};

	test('document-model.md: the frame time formula is core frameToMs', async () => {
		const { frameToMs } = (await import(join(REPO_ROOT, 'packages/core/src/time.ts'))) as { frameToMs: (frame: number, fps: number) => number };
		const formula = /frame time is `([^`]+)`/u.exec(await guide('document-model.md'))?.[1];
		expect(formula).toBeDefined();
		const js = formula!.replace(/\bround\(/gu, 'Math.round(').replace(/\bfloor\(/gu, 'Math.floor(');
		expect(js).toMatch(/^[\sA-Za-z.()*/+\d-]+$/u);
		const stated = new Function('frame', 'fps', `return ${js};`) as (frame: number, fps: number) => number;
		for (const fps of [24, 25, 30, 60]) {
			for (const frame of [0, 1, 2, 7, 1001, 2.5]) expect(stated(frame, fps), `${frame} @ ${fps}`).toBe(frameToMs(frame, fps));
		}
	});

	test('editing.md: the numeric steps it lists are exactly the numeric InteractionOptions', async () => {
		const options = await source('packages/interaction/src/interaction.ts');
		const body = /export interface InteractionOptions \{([\s\S]*?)\n\}/u.exec(options)![1]!;
		const numeric = [...body.matchAll(/^\t(\w+)\?: number(?: \| undefined)?;/gmu)].map((match) => match[1]).sort();
		expect(numeric.length).toBeGreaterThan(0);
		const listed = /`interaction` option of `createEditor` sets the numeric steps \(([^)]*)\)/u.exec(await guide('editing.md'))?.[1];
		expect(listed).toBeDefined();
		expect([...listed!.matchAll(/`(\w+)`/gu)].map((match) => match[1]).sort()).toEqual(numeric);
		// The snap distance the guide gives is the constant (it is no option).
		const threshold = Number(/SNAP_THRESHOLD_PX = (\d+)/u.exec(await source('packages/interaction/src/smart-guides.ts'))![1]);
		expect(await guide('editing.md')).toContain(`snap distance (${threshold} CSS px) is fixed`);
	});

	test('framework-bindings.md: how each binding loads and frees the editor', async () => {
		const valueImport = /import\s+\{([^}]*)\}\s+from\s+'@canvasforge\/editor'/gu;
		const importsValues = async (dir: string) => {
			for (const name of await readdir(join(REPO_ROOT, dir), { recursive: true })) {
				if (!/\.(?:ts|svelte)$/u.test(name) || /\.test\./u.test(name)) continue;
				const text = await source(join(dir, name));
				for (const match of text.matchAll(valueImport)) {
					if (match[0].startsWith('import type')) continue;
					if (match[1]!.split(',').some((part) => part.trim() !== '' && !part.trim().startsWith('type '))) return true;
				}
			}
			return false;
		};
		const markdown = await guide('framework-bindings.md');
		const [svelteModule, reactModule] = tableRow(markdown, 'Editor module');
		const reactStage = await source('packages/react/src/stage.ts');
		expect(await importsValues('packages/svelte/src')).toBe(true);
		expect(svelteModule).toContain('imported statically');
		expect(await importsValues('packages/react/src')).toBe(false);
		expect(reactStage).toContain("import('@canvasforge/editor')");
		expect(reactModule).toContain('`import()`');
		const [svelteLife, reactLife] = tableRow(markdown, 'Editor lifetime');
		expect(await source('packages/svelte/src/Studio.svelte')).toMatch(/\.destroy\(\)/u);
		expect(svelteLife).toContain('`<Studio>` creates it and destroys it');
		expect(await source('packages/svelte/src/Stage.svelte')).not.toMatch(/\.destroy\(\)/u);
		expect(svelteLife).toContain('`<Stage>` only mounts the `editor` you pass, so you destroy it');
		expect(reactStage).toMatch(/\.destroy\(\)/u);
		expect(reactLife).toContain('destroys it on unmount');
	});
});

describe('docs-snippets', () => {
	const SAMPLE = ['// head', '// #region one', '\tconst a = 1;', '\t// #region inner', '\tconst b = 2;', '\t// #endregion inner', '// #endregion one', ''].join('\n');

	test('extracts a region, dedented, without nested markers', () => {
		expect(extractRegion(SAMPLE, 'one')).toBe('const a = 1;\nconst b = 2;');
		expect(extractRegion(SAMPLE, 'inner')).toBe('const b = 2;');
		expect(extractRegion(SAMPLE, 'missing')).toBeNull();
		expect(extractRegion('<!-- #region s -->\n<p>x</p>\n<!-- #endregion s -->', 's')).toBe('<p>x</p>');
		expect(languageOf('a/b.svelte')).toBe('svelte');
		expect(languageOf('a/b.tsx')).toBe('tsx');
		expect(languageOf('a/b.ts')).toBe('ts');
		expect(CHECKED_LANGUAGES.has('sh')).toBe(false);
	});

	const load = async (path: string) => (path === 'x.ts' ? SAMPLE : null);

	test('writes a quoted block and then finds it fresh', async () => {
		const guide = '# T\n\n<!-- snippet: x.ts#one -->\n```ts\n```\n';
		const written = await syncGuide('g.md', guide, load, true);
		expect(written.issues).toEqual([]);
		expect(written.markdown).toBe('# T\n\n<!-- snippet: x.ts#one -->\n```ts\nconst a = 1;\nconst b = 2;\n```\n');
		expect((await syncGuide('g.md', written.markdown, load)).issues).toEqual([]);
	});

	test('reports stale, missing and unquoted samples', async () => {
		const kinds = async (markdown: string) => (await syncGuide('g.md', markdown, load)).issues.map((issue) => issue.kind);
		expect(await kinds('<!-- snippet: x.ts#one -->\n```ts\nconst a = 2;\n```')).toEqual(['stale']);
		expect(await kinds('<!-- snippet: x.ts#one -->\n```js\nconst a = 1;\nconst b = 2;\n```')).toEqual(['stale']);
		expect(await kinds('<!-- snippet: x.ts#nope -->\n```ts\n```')).toEqual(['missing-region']);
		expect(await kinds('<!-- snippet: y.ts#one -->\n```ts\n```')).toEqual(['missing-file']);
		expect(await kinds('<!-- snippet: x.ts#one -->\ntext')).toEqual(['no-block']);
		expect(await kinds('```ts\nlet x = 1;\n```')).toEqual(['unquoted-code']);
		expect(await kinds('```svelte\n<p />\n```')).toEqual(['unquoted-code']);
		expect(await kinds('```sh\nbun install\n```\n\n```json\n{}\n```')).toEqual([]);
	});

	test('every guide in the repository quotes its samples unchanged', async () => {
		expect(await syncGuides(REPO_ROOT)).toEqual([]);
		const guides = await listGuides(REPO_ROOT);
		for (const topic of ['getting-started', 'document-model', 'editing', 'timeline-and-animation', '3d-nodes', 'video-and-audio', 'exporting', 'storyboard', 'templates-and-variables', 'framework-bindings', 'security', 'migrating-from-konva', 'migrating-from-fabric', 'self-hosting-render-server']) {
			expect(guides).toContain(`docs/guides/${topic}.md`);
		}
	});

	test('the security guide and the self-hosting guide link SECURITY.md and the READMEs instead of copying them', async () => {
		const security = await readFile(join(REPO_ROOT, 'docs/guides/security.md'), 'utf8');
		expect(security).toContain('https://github.com/walker-di/canvasforge/blob/main/SECURITY.md');
		const hosting = await readFile(join(REPO_ROOT, 'docs/guides/self-hosting-render-server.md'), 'utf8');
		expect(hosting).toContain('packages/render-server#readme');
		expect(hosting).toContain('apps/render-worker#readme');
		expect(hosting).toContain('SECURITY.md');
	});
});

describe('typedoc plugin', () => {
	const member = (inheritedFrom: unknown, isExternal = false, pkg?: string) =>
		({ inheritedFrom: inheritedFrom === null ? undefined : { package: pkg, ...(inheritedFrom as object) }, flags: { isExternal } }) as never;

	test('drops only members inherited from outside @canvasforge', () => {
		expect(inheritedFromThirdParty(member(null))).toBe(false);
		expect(inheritedFromThirdParty(member({}, true))).toBe(true);
		expect(inheritedFromThirdParty(member({}, false, 'pixi.js'))).toBe(true);
		expect(inheritedFromThirdParty(member({}, false, '@canvasforge/core'))).toBe(false);
		expect(inheritedFromThirdParty(member({}, false))).toBe(false);
	});
});
