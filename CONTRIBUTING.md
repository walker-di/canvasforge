# Contributing

Thanks for your interest. The project is at an early stage, so please open an issue before starting anything large.

## Setup

The repository is a Bun workspace (`packages/*`, `apps/*`, `examples/*`, `tests/parity`, `tests/bench`), TypeScript strict ESM, tested with Vitest.

```sh
bun install
```

## Before opening a pull request

```sh
bun run check          # tsc -b, type-checks of the guard scripts, HyperFrames runtime, render Worker, parity suite and benches, schema freshness, dependency graph, determinism guard, lint, svelte-check, guide snippet sync
bun run test           # Node unit tests (vitest project `core`: core, exporter-svg, interaction, editor, exporter-hyperframes, exporter-pdf, storyboard, react, apps/studio and examples/guides; no *.browser / *.server tests)
bun run test:scripts   # tests of the guard scripts (bun test)
bun run test:browser   # renderer-pixi (also GPU), renderer-3d, video, exporter-svg, exporter-pdf, exporter-hyperframes, interaction, editor, Svelte, React and Studio tests in headless Chromium (heavy, see below)
bun run test:all       # every Vitest project: core, test:browser (12 projects), render-server, render-worker, parity and bench unit tests (what CI runs)
bun run build:svelte   # package @canvasforge/svelte into dist/ (svelte-package; also part of `bun run build`)
bun run build:studio   # static build of the example app in apps/studio (heavy)
```

CI (`.github/workflows/ci.yml`) runs each gate as its own step in the `check` job: `tsc -b`, `typecheck:scripts`, `typecheck:runtime`, `typecheck:parity`, `typecheck:bench`, `typecheck:worker`, `dry-run:worker` (`wrangler deploy --dry-run`), `build:runtime`, `lint:hyperframes`, `schema:check`, `lint`, `check:deps`, `check:determinism`, `check:svelte`, `build:svelte`, `build:examples`, `build:studio`, `check:pack`, `test:scripts`, `check:docs`, `docs:api` (typedoc), then the Playwright Chromium and HyperFrames headless-shell installs and `test:all` for unit and browser tests; the actual renders of failing goldens are uploaded as an artifact. A failing gate does not stop the later ones, so one run shows every failure. A separate `render-server-docker` job builds and starts the render-server container and runs the `vitest.docker.config.ts` integration tests against it.

- Every behaviour change needs a test. Assert exact values wherever the result is deterministic.
- Every exported function, type and constant gets JSDoc that states units and edge cases.
- Style: tabs, single quotes, explicit export types; relative imports inside `@canvasforge/core` use the `.js` suffix.

## The quality gates

### Lint

`bun run lint` runs ESLint (flat config in `eslint.config.js`) with typescript-eslint's recommended rules. Unused variables, parameters and caught errors are allowed when their name starts with `_`.

The config also carries one `no-restricted-imports` block per package, generated from the dependency graph, so an editor flags a forbidden import as you type it.

`.svelte` components are linted with `eslint-plugin-svelte` (`recommended`, TypeScript parser for `<script lang="ts">`), and the graph blocks cover them too.

### Svelte type-check (`bun run check:svelte`)

`@canvasforge/svelte` and `apps/studio` are not part of `tsc -b`; `svelte-check` type-checks their components and tests. It reads the editor's declaration files, so it runs after `tsc -b` (as in `bun run check`).

### Guard-script type-check (`bun run typecheck:scripts`)

The guard scripts, their tests (`scripts/test/`) and `eslint.config.js` sit outside the `tsc -b` package graph, and Bun does not type-check what it runs. `scripts/test/tsconfig.json` type-checks them (no emit, `checkJs` for the ESLint config).

### Dependency graph (`bun run check:deps`)

`scripts/check-deps.ts` enforces the package graph from `docs/implementation-plan.md` §2.1. The graph itself is the `DEPENDENCY_GRAPH` table in `eslint.config.js`, shared by ESLint and the script. It reads every `packages/*/package.json` and every import in `packages/*/src` (static, `import type`, every `export … from` form including `export * as ns from`, `require()`, `import('x')` types and `import()` with a string literal; symlinked folders and `.jsx` files included; `.svelte` components through their `<script>` blocks, not markup expressions) and fails when:

- a package imports a third-party module that is not in its `dependencies` or `peerDependencies` (devDependencies do not count, because consumers never install them);
- a package imports, or declares, an `@canvasforge/*` package outside its allowed edges;
- a package imports a third-party module its graph row forbids (for example `pixi.js`, `@pixi/*`, `three-*` or `@mediabunny/*` in core) or does not allow (renderer-pixi may use only `pixi.js` and `pixi-filters`; exporter-svg only `opentype.js` and `fflate`; exporter-pdf only `jspdf` and `svg2pdf.js`);
- browser-side code imports a Node built-in (`node:*`, `fs`, …). Only `render-server` may. The built-in list is Node's, hard-coded, so `ws` or `undici` count as ordinary packages that must be declared;
- any package imports a Bun runtime module (`bun`, `bun:*`) or a URL or protocol specifier (`https:`, `npm:`, `jsr:`, `data:`, …);
- a `package.json` is not valid JSON or not an object;
- a new package has no row in the table;
- workspace dependencies form a cycle.

Adding a package or an edge means changing the table on purpose, in the same pull request, with a reason.

### Determinism guard (`bun run check:determinism`)

Render and evaluation code must give the same pixels for the same document and frame number (RNF-03). Time comes from the frame number only; randomness comes from `mulberry32(seed)` only. `scripts/check-determinism.ts` parses `packages/core/src` (except `store/` and `clock.ts`, which own the only allowed clocks), `packages/renderer-pixi/src`, `packages/renderer-3d/src`, `packages/exporter-svg/src`, `packages/exporter-pdf/src`, `packages/interaction/src` (it writes keyframes at the stage time), `packages/editor/src` (the editor takes its time from the `TimelineClock`), `packages/video/src`, `packages/exporter-hyperframes/src`, `packages/exporter-hyperframes/runtime` (except `runtime/guard.ts`, which wraps the real globals by design) and `packages/storyboard/src`, and fails with `file:line:col` on `Date.now`, `Date()`, `new Date(...)` (only a single numeric epoch-milliseconds argument is accepted: the multi-argument form and offset-free strings are read in local time), `performance.now` / `timeOrigin`, `Math.random`, `crypto.randomUUID` / `getRandomValues`, `Temporal.Now`, `process.hrtime`, `requestAnimationFrame`, `requestIdleCallback`, `setTimeout`, `setInterval` and `setImmediate`. Globals are seen through `globalThis` / `window` / `self` (dotted or bracketed) and through casts. Aliasing `Date`, `Math`, `performance`, `crypto` or `Temporal` (`const M = Math`, `const { random } = Math`, `Math[key]`) is flagged too, because it would hide the uses above.

If a use truly cannot affect output, add an entry to `DETERMINISM_ALLOWLIST` in the script with the file, the token and the reason. An entry that stops matching fails the check, so remove it when the code goes.

### Schema freshness

After changing the document schema, run `bun run schema:gen` and commit `docs/schema/canvasforge-document-1.0.json`; `bun run schema:check` fails while it is stale.

## Heavy tests

Browser tests (`bun run test:browser`, `bun run test:all`), full builds and benchmarks launch Chromium with software WebGL and use a lot of CPU. Run them one at a time, and on a shared machine run them through whatever job queue or lease the machine provides rather than in parallel with other heavy work. Run a single file while iterating:

```sh
bunx vitest run --project renderer-pixi packages/renderer-pixi/test/render.test.ts
```

The first run needs a browser: `bunx playwright install chromium`.

The stress and KPI benches (`bun run bench:editor`, `bench:svg`, `bench:server`, `bench:report`) are heavier still and are not part of `test:all`; they run weekly in `.github/workflows/stress.yml`. `bun run bench:3d` (CF-308's 1080p frame budget with 3D nodes) needs a GPU and runs by hand only. See [tests/bench/README.md](tests/bench/README.md) for what each measures, its gate, and how to run the server benches locally or against the container.

## Golden images

Renderer golden PNGs are compared with a small pixel tolerance. When a rendering change is intended, regenerate the affected goldens, look at every changed image before committing it, and say why it changed in the pull request. How to regenerate them (delete the file, or run with the update environment variable) is described in the comment at the top of `packages/renderer-pixi/test/golden.test.ts`. Text goldens and the S5 layout baseline are kept per platform under `goldens/<platform>/` (`darwin`, `linux`), because glyph rasterisation differs by OS. CI never writes a baseline: a missing or mismatching one fails the run, and the actual render is uploaded as the `golden-actuals` artifact for review.

## Changesets and releases

Public packages are versioned with [Changesets](https://github.com/changesets/changesets). A pull request that changes a published package's behaviour or API adds a changeset:

```sh
bun run changeset
```

Before `1.0.0`, features and breaking changes are `minor` bumps and fixes are `patch` bumps. Commit the generated `.changeset/*.md` file with your change. Versioning (`changeset version`) and publishing happen in the release workflow only (`.github/workflows/release.yml`); never run them by hand. Every public package is released, including `@canvasforge/exporter-svg`, `@canvasforge/exporter-pdf` and `@canvasforge/render-server` (the config's `ignore` list is empty since CF-506). A package that depends on another CanvasForge package uses `workspace:^`, which the release turns into a caret range of the version it was built with. `bun run check:pack` checks the tarballs the release would publish. See `.changeset/README.md` and [docs/releasing.md](docs/releasing.md).

## Architecture rules

- `@canvasforge/core` must stay free of DOM, PixiJS and Three.js imports; it runs in browsers, Node, Bun and Workers.
- Render paths must be deterministic: no wall-clock time, no `requestAnimationFrame`, no unseeded randomness.
- Package dependencies follow the graph in `docs/implementation-plan.md` §2.1.
