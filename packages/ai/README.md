# @canvasforge/ai

Provider-agnostic AI image generation interface, native Google **Nano Banana 3** (`gemini-nano-banana-3`) adapter, pricing & dimension tables, structured prompt builders, RGBA alpha utilities, serializable session helpers and `@canvasforge/core` document applicators.

## Install

```sh
npm install @canvasforge/ai@next
```

ESM only, with TypeScript declarations; zero external runtime dependencies beyond `@canvasforge/core`. Uses standard Web APIs (`fetch`, `Uint8Array`, `AbortSignal`, `TextEncoder`, `TextDecoder`) so it runs identically in browsers, Node 22+, Bun and Cloudflare Workers.

## Quick start

```ts
import { createNanoBanana3Provider, applyGeneratedImage } from '@canvasforge/ai';

const provider = createNanoBanana3Provider({
	transport: 'direct',
	apiKey: process.env.GEMINI_API_KEY!
});

const result = await provider.generate({
	prompt: 'Isometric cozy studio desk with warm sunset lighting',
	aspectRatio: '16:9',
	resolution: '2K'
});
```

Browser apps can point the exact same provider at a server proxy endpoint without exposing API keys:

```ts
const provider = createNanoBanana3Provider({
	transport: 'proxy',
	endpoint: '/api/imagelab/generate'
});
```

## Capabilities

- **Direct & Proxy transports**: Gemini Developer API `v1beta/interactions` (with `Api-Revision: 2026-05-20`, SSE streaming, automatic Gemini Files API upload above 15 MB, and optional `generateContent` fallback preserving `thoughtSignature`), plus SSE + asset-URL proxy transport for browser apps.
- **Full Nano Banana 3 feature set**: text-to-image, multi-turn editing, native RGBA transparency & object cutouts, prompt-driven 3–6 layer raster decomposition, native layered SVG (`task: 'svg_layering'`), hard binary PNG & soft doodle mask editing, direct upsampling (`2K` / `4K` / `8K` with automatic 2-hop `1K → 2K → 8K`), promptable dense visual perception (segmentation / metric depth / 3D surface normals), and parallel variants.
- **Pure RGBA alpha utilities**: tight alpha bounding-box detection (`alpha < 16` empty threshold), dilated foreground mask blending for Layer 0 edits, and binary mask dimension validation.
- **Pure `@canvasforge/core` document applicators**: atomic undoable store commands for generated images, multi-layer parallax decompositions, decomposed SVGs, upscales, per-layer edits and dense perception maps.

## Tests

```sh
bunx vitest run --project ai
```
