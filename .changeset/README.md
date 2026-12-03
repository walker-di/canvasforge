# Changesets

This folder is managed by [Changesets](https://github.com/changesets/changesets). Each Markdown file here describes one user-facing change and the semver bump it needs for each public `@canvasforge/*` package.

Add one with every pull request that changes a published package's behaviour or API:

```sh
bun run changeset
```

Pick the packages, the bump (`patch` for fixes, `minor` for features and, before `1.0.0`, for breaking changes; `major` only from `1.0.0` on), and write a sentence or two for the changelog. Commit the generated file with your change.

Configuration (`config.json`):

- `baseBranch: main`, `access: public`.
- `updateInternalDependencies: patch`: when a package is released, packages that depend on it get a patch bump of their dependency range.
- `privatePackages.version: false`: private workspace packages (the repo root, apps) are never versioned or tagged.
- `ignore: []`: every public package is versioned and released (CF-506; until then exporter-svg, exporter-pdf and render-server were held at `0.0.0`). An `ignore` entry would also stop a dependent package from being released, so keep the list empty.

Releases are cut by the release workflow (`.github/workflows/release.yml`, docs/implementation-plan.md §2.14): on every push to `main` it opens or updates a "chore: version packages" pull request (`bun run release:version`: `changeset version` and a refreshed `bun.lock`) and, when that pull request is merged, publishes the new versions (`bun run release:publish`: `bun pm pack` tarballs, checked like `bun run check:pack`, then `changeset publish --from-pack-dir`, with npm provenance; `next` dist-tag before 1.0.0). It does nothing until the owner enables it; see [docs/releasing.md](../docs/releasing.md). Do not run `changeset version` or `changeset publish` by hand.

The 1.0 changeset is written by `bun run release:prepare-1.0` once the definition-of-done checklist (plan §5) is green.
