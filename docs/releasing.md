# Releasing CanvasForge

How the `@canvasforge/*` packages reach npm (plan section 2.14, CF-506). Everything up to the publish is automated and checked in CI; the steps marked **owner** need the repository owner's accounts and approval.

## What is published

The 13 packages under `packages/`: `core`, `renderer-pixi`, `renderer-3d`, `interaction`, `video`, `editor`, `exporter-svg`, `exporter-pdf`, `exporter-hyperframes`, `storyboard`, `render-server`, `svelte` and `react`. `@canvasforge/render-server` is published too: the PRD (RF-12) and plan section 2.12 describe it as a Node library (`renderBundle`, `createServer`) that also ships a container image; the image itself is built from this repository (`packages/render-server/Dockerfile`), not from npm. The apps (`apps/studio`, `apps/render-worker`), the examples and the test workspaces are private and never published.

Each tarball holds `dist/` (ESM JavaScript and `.d.ts` declarations), `src/` (what the source maps and declaration maps point to; no tests), `README.md`, the MIT `LICENSE` and `CHANGELOG.md`. `@canvasforge/exporter-hyperframes` also ships the licence texts of what its runtime modules bundle (`dist/runtime/LICENSES-2d.txt`, `LICENSES-3d.txt`) and leaves out the bare bundles nothing imports. Dependencies on other CanvasForge packages are written `workspace:^` in the repository and published as a caret range of the version they were built with (`^0.2.0`). Every package has `publishConfig: { access: "public", provenance: true }`.

`bun run check:pack` packs every public package with `bun pm pack` (what the release publishes) and fails on a `workspace:` range left in a tarball, a missing entry point or declaration file, a file outside the allow-list (tests, snapshots, `.tsbuildinfo`, …), a missing or different LICENSE, missing publish metadata, an import of a package the manifest does not declare, a declaration that uses an untyped package (`three`, `react`) without declaring its `@types/` package, or an optional peer that a CanvasForge dependency requires. It then installs the tarballs as a consumer gets them (with only the third-party packages they declare), type-checks an import of every package with `skipLibCheck: false` and imports each one in Node (the Svelte components need a bundler and are left out). CI runs it on every pull request, and the release runs it again before publishing.

## Version policy

- Before 1.0.0, a feature or a breaking change is a `minor` changeset and a fix a `patch` one (CONTRIBUTING.md).
- Versions before 1.0.0 are published under the npm dist-tag `next`, so `npm install @canvasforge/editor` does not pick them by accident; users install `@canvasforge/editor@next`. From 1.0.0 on, releases go to `latest`. The publish script chooses the tag per package from its version (or uses the pre-release tag in pre mode, below).
- npm gives every new package a `latest` tag on its very first publish, whatever tag it was published under. If `npm view @canvasforge/core dist-tags` shows `latest` on the first 0.x version, that is expected; 1.0.0 moves it.
- 1.0.0 comes when the checklist in [plan section 5](implementation-plan.md#5-definition-of-done) is green.

## How a release happens

`.github/workflows/release.yml` runs on every push to `main` (and when started by hand from the Actions tab):

1. A `gate` job checks that the run is on `main` and the repository variable `RELEASE_ENABLED`. A run started by hand on any other branch or tag is skipped with a "Release skipped" notice, so nothing is versioned or published from code that has not been merged (`release:publish` refuses a non-`main` ref in Actions as well). Until the owner sets `RELEASE_ENABLED` to `true` it leaves a "Release skipped" notice and succeeds, so pushes to `main` stay green. With `RELEASE_ENABLED=true` but neither an `NPM_TOKEN` secret nor `NPM_TRUSTED_PUBLISHING=true`, it fails with a "Release misconfigured" error.
2. The `release` job installs with the frozen lockfile, builds what the packages export (`tsc -b`, `build:runtime`, `build:svelte`) and runs `bun run check:pack`.
3. [changesets/action](https://github.com/changesets/action) then does one of two things:
   - **Changesets pending:** it runs `bun run release:version` (`changeset version`, which bumps versions and writes the CHANGELOGs, then `bun install --lockfile-only` so the lockfile matches) on the branch `changeset-release/main` and opens or updates the pull request **"chore: version packages"**.
   - **No changeset pending** (the version pull request was just merged): it runs `bun run release:publish` (`scripts/release-publish.ts`). That script asks Changesets which package versions are not on npm yet, packs each with `bun pm pack` (npm itself would publish `workspace:` ranges as they are), checks each tarball, and calls `changeset publish --from-pack-dir` to run `npm publish <tarball> --access public --tag <next|latest>` in dependency order with provenance (`NPM_CONFIG_PROVENANCE=true`). It then creates one git tag per package (`@canvasforge/core@0.2.0`), and the action pushes the tags and creates a GitHub release for each from its CHANGELOG.

A publish that fails half-way (say core published, then npm refused editor) fails the run before changesets/action pushes any tag, so the tags of the packages that did publish stay on the runner and are lost. Re-run the job (Actions, "Re-run jobs"): versions already on npm are skipped, and `release:publish` tags every public package whose version is on npm but has no git tag, so the re-run pushes those tags and creates their GitHub releases too. If a run fails after the tags were pushed but before every GitHub release was created, create the missing releases from their tags by hand (the CHANGELOG entry is the text).

Locally, without credentials and without publishing anything:

```sh
bunx changeset status                       # which packages the pending changesets bump
bun run build && bun run check:pack         # the tarballs the release would publish
bun run release:publish --dry-run           # the publish plan and dist-tags (reads the npm registry)
```

Never run `changeset version`, `changeset publish` or `npm publish` by hand.

## Owner: one-time setup

Nothing is published until all of this is done.

1. **npm organisation.** On npmjs.com, create the organisation `canvasforge` (the `@canvasforge` scope; plan D3 found it free) with an account that has two-factor authentication on.
2. **npm credentials** for the workflow. Either:
   - **An automation token** (simplest for the first release): create a granular access token on npmjs.com with read and write access to the `@canvasforge` scope (packages and the organisation), a short expiry, and save it as the repository secret `NPM_TOKEN` (Settings → Secrets and variables → Actions → New repository secret).
   - **Trusted publishing** (no long-lived token; recommended once the packages exist, because npm attaches a trusted publisher to an existing package): for each of the 13 packages, on npmjs.com → package → Settings → Trusted publishing, add GitHub Actions with organisation `walker-di`, repository `canvasforge` and workflow `release.yml` (no environment). Then set the repository variable `NPM_TRUSTED_PUBLISHING=true` (Settings → Secrets and variables → Actions → Variables), delete the `NPM_TOKEN` secret, and optionally set each package's publishing access to "Require two-factor authentication and disallow tokens". The workflow's `id-token: write` permission and Node 24 (npm 11.5.1 or later) are already in place.
3. **Let Actions open pull requests.** Settings → Actions → General → Workflow permissions: tick "Allow GitHub Actions to create and approve pull requests" (the workflow sets its own job permissions, so the default can stay read-only). Without it the version step fails with "GitHub Actions is not permitted to create or approve pull requests".
4. **Turn the workflow on:** set the repository variable `RELEASE_ENABLED=true`. The next push to `main` (or Actions → release → Run workflow with the branch `main`; any other branch is skipped) opens the "chore: version packages" pull request.

Pull requests that the workflow opens with `GITHUB_TOKEN` do not start other workflows, so `ci.yml` does not run on the version pull request by itself. Its changes are versions, CHANGELOGs and `bun.lock`; to see CI on it anyway, close and reopen it, or push an empty commit to its branch.

## Owner: each 0.x release

1. Review the "chore: version packages" pull request: the version of every package and the CHANGELOG entries.
2. Merge it. The workflow publishes under `next`; check the run's summary, `npm view @canvasforge/core dist-tags` and the provenance badge on npmjs.com.
3. After the first release whose packages show the provenance badge, tick "Packages published with provenance" in plan section 5.

**Optional pre mode.** To publish numbered pre-releases (`0.3.0-next.0`, `0.3.0-next.1`, …) instead of plain 0.x versions, run `bunx changeset pre enter next` on a branch and merge it; every version pull request then produces `-next.N` versions under the `next` tag. Leave pre mode with `bunx changeset pre exit` (also on a branch) before the 1.0 release. Plain 0.x versions under `next` need no pre mode.

## Owner: the 1.0.0 release

When every box of [plan section 5](implementation-plan.md#5-definition-of-done) is ticked, except possibly "Packages published with provenance" (closed by the first release with provenance, which can be this one):

1. On a branch, run:

   ```sh
   bun run release:prepare-1.0
   ```

   It writes `.changeset/release-1-0.md`, a `major` changeset for every public package (each `0.x` becomes `1.0.0`). It refuses while a section 5 box other than "Packages published with provenance" is open (it lists them; `--allow-open-checklist` overrides that for a deliberate decision), in pre mode, or when a package is already at 1.0.0. `--check` prints the file without writing it. The file looks like this:

   ```md
   ---
   '@canvasforge/core': major
   '@canvasforge/editor': major
   '@canvasforge/exporter-hyperframes': major
   '@canvasforge/exporter-pdf': major
   '@canvasforge/exporter-svg': major
   '@canvasforge/interaction': major
   '@canvasforge/react': major
   '@canvasforge/render-server': major
   '@canvasforge/renderer-3d': major
   '@canvasforge/renderer-pixi': major
   '@canvasforge/storyboard': major
   '@canvasforge/svelte': major
   '@canvasforge/video': major
   ---

   CanvasForge 1.0.0: the first stable release of every public package (...).
   ```

2. `bunx changeset status` lists all 13 packages under "major". Open a pull request with the file and merge it.
3. The workflow updates the "chore: version packages" pull request: every package at `1.0.0`. Review and merge it. The packages are published under `latest`, with provenance.
4. If it is still open, tick "Packages published with provenance" in plan section 5; mark CF-506 done.

## Status (CF-506)

Done in the repository: the workflow, the publish and 1.0 scripts, the package metadata, the tarball, consumer and tree-shaking checks, and a dry `changeset version` (all pending changesets, then the 1.0 changeset: every package at 1.0.0) checked in a scratch worktree.

Left before the first 0.x release, all **Owner**: steps 1–4 of the one-time setup, then reviewing and merging the first version pull request.

Left before 1.0.0, the open boxes of plan section 5 (`bun run release:prepare-1.0 --check` lists them from the plan):

- **Owner**: RNF-01 measured on two reference machines (an M1 Air and a mid-range Windows laptop) and recorded; GitHub Pages enabled with "GitHub Actions" as the source, so the Studio goes live (CF-503); the GSAP licence question of the mode 2 export (CF-402); optionally a CI runner with a GPU, so CF-308's 1080p frame budget (`bun run bench:3d`, verified on an M1 Max; CF-308 is done and this is no section 5 box) becomes a continuous gate; the first publish with provenance (CF-506), which can be the 1.0 release itself.
- **Engineering**: a green CI run of the two tests added after the CF-506 audit, which have only passed locally so far: `hyperframes render` of every exported fixture in both modes (CI's `render-server-docker` job, never run yet; the fixtures without media also render in `test:all`), and a test that draws a 3D node together with a video node (`test:all`); tick the two section 5 boxes only after that run.
