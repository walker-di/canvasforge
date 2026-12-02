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
- `ignore: ["@canvasforge/exporter-svg", "@canvasforge/exporter-pdf", "@canvasforge/render-server"]`: exporter-svg, exporter-pdf (which depends on it) and render-server (which depends on both; its deliverable is the Docker image) stay at `0.0.0` until their first release; without this, `updateInternalDependencies` would give them a patch bump whenever core is released, and Changesets refuses a released package that depends on an ignored one. An ignored package may be named in a changeset body but not in its frontmatter. Remove a package from the list in the pull request that ships it.

Releases are cut by the release workflow (docs/implementation-plan.md §2.14): it opens a "Version packages" pull request (`changeset version`) and publishes on merge. Do not run `changeset version` or `changeset publish` by hand.
