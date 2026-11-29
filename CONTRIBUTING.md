# Contributing

Thanks for your interest. The project is at an early stage, so please open an issue before starting anything large.

- Run `bun run check` and `bun run test` before opening a pull request.
- Every behaviour change needs a test.
- `@canvasforge/core` must stay free of DOM, PixiJS and Three.js imports.
- Render paths must be deterministic: no wall-clock time, no `requestAnimationFrame`, no unseeded randomness. Time comes from the frame number only.
- After changing the schema, run `bun run schema:gen` and commit the result.
