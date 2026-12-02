---
title: Security model
---

# Security model

CanvasForge treats every document, `.cfz` bundle, SVG file and template value from outside as hostile. The full threat model, the render server's guarantees and the known gaps are in [SECURITY.md](https://github.com/walker-di/canvasforge/blob/main/SECURITY.md); report vulnerabilities privately as it describes. This page is the short version for application developers.

## In your application

- **Validate before you open.** `parseAnyVersion` (or `parseDocument` for the current schema) checks a document from a file, a request or storage. `createEditor` and the store check what each command writes, not the whole document you hand them ([Document model](./document-model.md)).
- **Bundles.** `unpackBundle` is the only way to read a `.cfz`. It refuses path traversal, symbolic links, case and Unicode name collisions, zip bombs, data hidden in the archive, hash and MIME mismatches and anything over `BUNDLE_LIMITS`, and never writes to disk.
- **SVG.** Imported SVG (`importSvg`, pasted or dropped markup) goes through core's allow-list sanitiser (`sanitizeSvgDetailed`): only known elements and attributes are re-serialised, so scripts, event handlers, links outside the file, non-fragment `url()` values and CSS at-rules such as `@import` are gone, and what was removed is reported. The same sanitiser runs again in every exporter.
- **Template values** are checked by type and against the document (`TemplateError`), and a server checks self-containment again after applying them.
- **Asset URLs.** In a browser, assets may be `https:`, `data:` or `blob:` URLs, fetched by your `AssetLoader`. Load only from origins you trust, and set a Content Security Policy for the page as you would for any user content.

## On a server

- Render only self-contained bundles: every asset `src` must be `asset:assets/<sha256>.<ext>`, so a document cannot make the server fetch a URL (no SSRF).
- The render server checks a bundle completely before Chrome or FFmpeg starts, works in its own temp folder that is always deleted, compares its bearer token in constant time and never sends stack traces or tool output to the client.
- Chrome inside the render server has no network block of its own: run the container without internet access. The Cloudflare deployment does (`enableInternet: false`) and signs every request with HMAC-SHA256. See [Self-hosting the render server](./self-hosting-render-server.md).

## Determinism is a safety property too

Render paths read no clock and no `Math.random` (a CI guard enforces it), so the same document gives the same frame in the editor, in an export and on a server, and a seeked frame equals a played one.
