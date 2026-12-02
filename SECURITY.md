# Security

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's "Report a vulnerability" button on this repository (Security tab). Do not open a public issue for a security problem. If you can, include a minimal document or bundle that reproduces the problem, either built with code or attached as a zip. Use only synthetic media.

Areas we care about most: parsing untrusted documents, bundles and SVG files, and anything in the server renderer that could reach the network or the file system outside its working directory.

## Threat model

CanvasForge treats every document, `.cfz` bundle, SVG file and template value from outside as hostile. The attacker controls the bytes of the bundle and the HTTP request to the render server. They do not control the server's configuration, its limits or its token.

| Asset | Threat | Where it is handled |
|---|---|---|
| Server file system | Zip path traversal, absolute paths, symbolic links and other special files (whatever host system the archive names), names that collide by case or Unicode normalisation, writes outside the temp folder | core `unpackBundle`: a strict zip reader and name rules. Files stay in memory and are written under the render's own temp folder by name only |
| Server network (SSRF) | Asset URLs, URLs injected through template variables, glTF external buffers, SVG `href` / `url()` / `@import`, FFmpeg protocols (`http:`, `concat:`, `subfile:`, playlists) | `assertSelfContained` runs before and after variables are applied, so every asset `src` must be `asset:assets/<sha256>.<ext>`. Also: the glTF URI check, `sanitizeSvgDetailed` on SVG assets, and `-protocol_whitelist file` plus a forced input format for FFprobe and FFmpeg |
| CPU, memory, disk | Zip bombs (by ratio and by total size), many entries, huge `document.json`, deep or wide JSON, many nodes, keyframes, scenes, audio clips or text, images whose header announces enormous sizes (also rasters embedded in SVG files and glTF textures), long or large source videos and audio files, concurrent uploads | Size and ratio checks before and while inflating, `BUNDLE_LIMITS` in core, `RenderLimits` in the render server, transcodes cut a second past the duration limit, one upload read at a time, and a wall-clock timeout |
| Process integrity | Prototype pollution through `__proto__` keys, malformed UTF-8, content that does not match its MIME type, data hidden in an accepted bundle (after a deflate stream, in a directory entry, inside the central directory) | Reserved keys are refused, UTF-8 is decoded strictly, magic bytes are checked against the declared MIME type, and the zip reader accounts for every byte of the archive |
| Server internals | Stack traces, temp paths, binary or library paths, FFmpeg stderr or engine text in error messages | Clients get a typed code and a fixed or document-derived message; untyped failures are `render_failed` "the render failed", FFmpeg failures a fixed message per step. The details go to the server log only |

## What the render server guarantees

For every request to `@canvasforge/render-server` (`renderBundle` and `createServer`):

1. A bundle is fully checked before Chrome or FFmpeg starts:
   - zip structure, names, sizes and CRC-32
   - document validity, self-containment and document limits
   - file hashes, MIME type against content, and image sizes read from headers
   - the declared size and duration of video and audio assets, and the number of audio clips

   The probe of a media asset is checked against the same limits before FFmpeg decodes it or Chrome starts; a probe without a frame size (video) or a duration (audio) is refused, and a video without a probed duration is transcoded only up to a second past the limit. Every video asset the project can load is transcoded, also one that is only heard through audio nodes or clips. The test suite asserts all of this with a fake engine and a fake FFmpeg that must never be called.
2. Every file the server reads or writes for a render lives in its own temp folder under the configured work folder. The folder is deleted on success, failure, abort and timeout. A seeded fuzz test checks that nothing is written outside it.
3. Every asset is a file inside the bundle, named by the SHA-256 of its content. The mode 1 project the engine renders and the SVG output refer only to their own files, fragments and `data:` URIs.
4. SVG assets are sanitised on the render path with core's `sanitizeSvgDetailed`, the same sanitiser exporter-svg and exporter-hyperframes use.
5. Requests are checked before any work is done:
   - the body limit applies before the body is buffered
   - the `options` field is limited to 64 KiB
   - only known form fields are accepted; job ids are compared exactly with the server's own UUIDs and never echoed
   - a second upload gets 429 before its body is read, so one body at most is buffered at a time
   - every route but `/health` needs the bearer token, compared in constant time
6. Failures are `RenderError`s with a stable `code`. Messages never carry stack traces or the text of the engine, the producer or FFmpeg (that stays in `cause` and goes to the server log), and temp, work, output and bundle paths in typed messages are replaced by placeholders.

All limits are listed in the READMEs of [`@canvasforge/core`](packages/core/README.md#bundles-and-their-limits-cf-405) and [`@canvasforge/render-server`](packages/render-server/README.md#limits).

## Known gaps

- Chrome in the render server has no network block of its own. HyperFrames 0.9.107 has no hook for a CSP or host-resolver rules, so the server relies on the checks above to keep every reference inside the project. Deployments should also run the container without internet access. The reference Cloudflare deployment (`apps/render-worker`, CF-406) starts every container with `enableInternet: false`, gives each job a random bearer token of its own, and accepts only requests signed with HMAC-SHA256 (`X-CF-Signature`, 300 s window); see `apps/render-worker/README.md`.
- The FFmpeg and FFprobe input guard (`-protocol_whitelist file` plus the forced demuxer) has run with real FFmpeg and FFprobe only for WebM (`-f matroska`: the Studio demo's video and music in the `render-server-docker` CI job). The `mov`, `mp3`, `wav` and `ogg` demuxers and the `-t` cut for a video without a probed duration have run only with a fake FFmpeg so far; `packages/render-server/test/docker/media-guard.test.ts` (CF-407) runs them with the image's real FFmpeg (synthetic MP4, MP3, WAV, Ogg Vorbis and a pipe-written WebM without a duration, generated in the container) in the `render-server-docker` CI job, and this entry is removed once that job has passed.
- Animated GIFs are checked by their canvas size, not by their frame count.
- OBJ models are loaded without their `mtllib` material files, so the references in those files are never fetched.
