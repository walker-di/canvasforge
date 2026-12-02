---
'@canvasforge/core': minor
---

CF-405: hardened bundles and document limits.

- `unpackBundle` now uses its own strict zip reader instead of a general unzip:
  - Local headers must match the central directory, data descriptors too.
  - The layout must be contiguous: no prepended, trailing or gap data, no overlapping entries, no comments.
  - It refuses zip64, multi-disk archives, encryption, symbolic links and other special files (for any host system), unknown flags and compression methods other than stored and deflate.
  - Inflation stops as soon as the output passes the declared size, a deflate stream must end exactly where its entry ends, and the CRC-32 of every entry is verified.
  - The `assets/` directory entry must carry no data, and the central directory nothing after its last record.
- Entry names: duplicates by case or Unicode (NFKC) normalisation, C1 control characters and anything outside `document.json`, an empty `assets/` directory and `assets/<sha256>.<ext>` are refused.
- Files and assets:
  - Every file name must be the SHA-256 of its content.
  - Files that no asset refers to are refused (`unexpected_entry`).
  - Asset content must match its MIME type by magic bytes.
  - Image sizes are read from headers and checked, also for rasters embedded in SVG files and glTF textures (`data:` URIs, GLB binary chunk, KTX2 headers).
  - glTF files may not reference external URIs.
  - SVG assets must pass `sanitizeSvgDetailed`.
- `document.json` must be valid UTF-8 and may not use the key `__proto__`.
- New limits in `BUNDLE_LIMITS`: `maxEntryBytes`, `maxDocumentBytes`, `maxCompressionRatio`, `maxNodes`, `maxKeyframes`, `maxTextLength`, `maxAssets`, `maxScenes`, `maxAudioClips` (5000 clips over all audio tracks), `maxAssetSide`, `maxAssetPixels`, `maxFontBytes`.
- New `BundleError` codes `too_complex` and `invalid_asset`, and a `limit` field naming the limit that failed.
- New exports:
  - `assertDocumentLimits`, `documentLimitIssues`, `documentCounts`
  - `assetContentIssues`, `sniffFormat`, `imageDimensions`, `gltfExternalUris`, `gltfEmbeddedImages`, `decodeUtf8Strict`
  - `BUNDLE_MIME_TYPES`
- `packBundle` runs the same document limits, size limits and content checks before it writes, and takes `{ limits }` to pack for an unpacker with lower limits. It corrects a mislabelled raster, video, audio, WOFF or GLB MIME type from the file's magic bytes.
- `assetPathFromSrc` accepts only `assets/` names made of letters, digits, `.`, `_` and `-`.
