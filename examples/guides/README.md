# `examples/guides`

The code samples of the [guides](../../docs/guides/README.md) (CF-504). A private workspace package: nothing here is published.

Guides never hold code of their own. Each TypeScript, TSX or Svelte block in `docs/guides/*.md` quotes a region of a file here:

```md
<!-- snippet: examples/guides/src/document.ts#minimal-document -->
```

and the region is marked in the source with `// #region minimal-document` … `// #endregion minimal-document` (`<!-- #region … -->` in `.svelte` files). Shell, JSON and text blocks may stand alone.

| Command | |
|---|---|
| `bun run check:docs` (root) | `tsc` over `src` and `test`, `svelte-check` over `src/svelte`, then `scripts/docs-snippets.ts`, which fails when a quoted block differs from its region, names a missing file or region, or when a code block has no marker |
| `bun run docs:snippets` (root) | Rewrites every quoted block from its region after a sample changed |

The samples also run, so they cannot only type-check and still be wrong:

- `test/samples.test.ts` (Vitest project `core`, Node): the document, store, animation, 3D, audio, storyboard, template, migration, SVG, bundle and Worker-signature samples.
- `test/render-server.server.test.ts` (project `render-server`): the HTTP client of the self-hosting guide against an in-process `createServer`, rendering SVG.
- `test/editor.browser.test.ts` (project `editor`, Chromium): the getting-started, editing, animation and save / load samples on a real editor, destroyed afterwards.

The samples import the packages through their published entry points (`@canvasforge/*`), so they read the packages' built declarations: run `bun run build` (or at least `bunx tsc -b`) first. The Svelte samples resolve `@canvasforge/svelte` to its sources, as `apps/studio` does.
