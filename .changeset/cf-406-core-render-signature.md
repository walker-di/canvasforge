---
'@canvasforge/core': minor
---

CF-406: request signatures for the render API (D13), Web Crypto only, so they run in Workers, Node 20+, Bun and Deno.

- `signRenderRequest({ secret, method, path, body | bodySha256, now? })` returns the `X-CF-Signature` value `t=<unix seconds>,v1=<hex>`, where `v1 = HMAC-SHA256(secret, "<t>.<METHOD>.<path>.<sha256 hex of the body>")`.
- `verifyRenderSignature({ secret | secrets, header, method, path, body | bodySha256, now?, toleranceSeconds? })` returns `{ ok: true, timestamp }` or `{ ok: false, reason }` (`missing`, `malformed`, `expired` beyond `RENDER_SIGNATURE_TOLERANCE_S` = 300 s, `mismatch`). It compares with `crypto.subtle.verify` (constant time) and accepts several secrets and up to four `v1=` entries for key rotation.
- Also exported: `RENDER_SIGNATURE_HEADER`, `EMPTY_BODY_SHA256`, `bodySha256Hex`, `parseRenderSignature` and `renderSignaturePayload`.

The reference Cloudflare deployment `apps/render-worker` verifies these signatures.
