# CanvasForge — implementation plan (open-source library + Storyboard upgrade)

Status: accepted, 2026-11-29. Audience: the engineering team that will build it.
Sources: the Gemini draft (prototype `CanvasForge Studio v1`, 5,048 lines; PRD v1.3; ADR-001 v1.3; implementation plan), the first host application, and current docs for every external dependency (checked 2026-11-29).

---

## 0. Context and decisions

### 0.1 What we are building

1. **CanvasForge**, an open-source design + video editor engine: canonical JSON document, PixiJS v8 renderer, Fabric-style editing, timeline, 3D nodes, SVG/PDF/MP4/HyperFrames export, server rendering. New public repo `github.com/walker-di/canvasforge`.
2. **Storyboard upgrade in place**: `ai-maker-lab.com/storyboard` gains a Design mode, animated playback, video export and cloud render, all running on CanvasForge. The library's example app links to `/storyboard`, so the open-source project also markets AI Maker Lab.

### 0.2 Owner decisions (2026-11-29)

| Decision | Value |
|---|---|
| Home of the library | New public repo under `walker-di`, open source |
| Scope | Full PRD: RF-01…RF-15, RNF-01…RNF-05 |
| Server rendering | In v1 |
| Product surface | Upgrade `/storyboard` in place (no new route) |
| Name | CanvasForge |
| Release stage | Beta at launch |

### 0.3 Engineering decisions made in this plan

| # | Topic | Decision | Reason |
|---|---|---|---|
| D1 | Licence | MIT | Simplest for adoption. Third-party notices: mediabunny is MPL-2.0, HyperFrames is Apache-2.0 |
| D2 | Tooling | Bun workspaces, TypeScript strict, ESM only, `tsc -b` project references, Vitest, Playwright, Changesets | Same toolchain as the first host application; the draft's pnpm + Turborepo adds nothing here |
| D3 | npm scope | `@canvasforge/*` (scope appears free; unscoped `canvasforge` collides with `canvas-forge`) | Verified against the registry |
| D4 | UI bindings | Framework-free `@canvasforge/editor` controller; thin `@canvasforge/svelte` (full Studio UI) and `@canvasforge/react` (stage + hooks) | the host app is Svelte 5; PRD promises React |
| D5 | Units | Time is integer **milliseconds** in the document; frame time is `t = floor(frame) * 1000 / fps` | Matches `StoryboardPanel.durationMs`; removes float drift |
| D6 | Transition timing | A transition belongs to the incoming scene (`transitionIn`) and plays over the **tail of the outgoing scene**; total duration is the plain sum of scene durations | Same rule as `animatic.ts` today, so storyboard timing does not change |
| D7 | Text | One shared layout module in `core` produces positioned lines and runs; Pixi, SVG and PDF all draw from that layout | The only way to get line-break parity across targets |
| D8 | Text editing | Visible `contenteditable` overlay mapped to style runs; the GPU node is hidden while editing | IME, selection, clipboard come from the browser |
| D9 | Client video export | `mediabunny` `Output` + `VideoSampleSource` + `AudioBufferSource`; decode with `VideoSampleSink` | Already in the host app (pinned 1.61.4); frame-exact seek without `<video>.currentTime` |
| D10 | Server render engine | The exported HyperFrames project rendered by `@hyperframes/producer` (headless Chrome `beginFrame` + FFmpeg) | Same Pixi code runs on client and server, so parity is structural |
| D11 | HyperFrames GPU mode | `window.__hyperframes.registerFrameSource(...)`, **not** a custom `FrameAdapter` | `FrameAdapter` is "experimental v0" with no registration API; frame sources are the documented hook |
| D12 | Render hosting | Separate Cloudflare Worker `canvasforge-render` (Durable Object + `ctx.container`, `scheduling_policy: "durable_object"`), deployed with `wrangler deploy` from the canvasforge repo | Keeps the container and its Durable Object out of the host application, whose staged deploys cannot carry a new Durable Object class |
| D13 | Worker-to-worker auth | HTTPS + HMAC-SHA256 header, not a service binding | A service binding would make the host app deploys fail whenever the render Worker is absent |
| D14 | SSRF | Render bundles are self-contained (`.cfz` zip: `document.json` + `assets/`); the server rejects any document that references a URL outside the bundle; the container runs with `enableInternet: false` | Removes the attack surface instead of filtering it |
| D15 | Storyboard data | `StoryboardProject` stays the persisted source of truth. `schemaVersion` becomes `1 \| 2`; v2 adds optional `panel.design`. The CanvasForge document is derived by a bridge | One store, one undo stack, existing packs and WebMCP tools keep working, non-beta users are unaffected |
| D16 | Beta gate | New feature id `storyboard-canvasforge` (stage `beta`, parent `storyboard`). `storyboard` stays `stable` | Existing users keep today's tool |
| D17 | Bundle weight | Pixi, Three and the editor load by dynamic `import()` only when Design mode or the new player opens | `/storyboard` first load must not grow |
| D18 | 3D composition | Phase 1: separate Three renderer on an `OffscreenCanvas`, copied to a Pixi `ImageSource` per frame. Upgrade to a shared GL context + `ExternalSource` only if spike S2 passes | Known-good path first |

### 0.4 Corrections to the Gemini draft

The repo docs must be written with these fixes, not copied from Google Docs as is.

| Draft says | Reality | Plan |
|---|---|---|
| Implement HyperFrames `FrameAdapter` (`init/seekFrame/destroy`) for Pixi | No way to register a custom adapter in a page | Use `registerFrameSource({ element, ready, render(sourceTime), dispose })` on a host with `data-no-timeline` |
| `data-track-index`, `class="clip"` are part of the contract | Display-only / recommended; paint order is CSS `z-index` | Emit `class="clip"`, drive order with `z-index` |
| PixiJS 8.16, Three r128 (prototype CDN) | Current: `pixi.js` 8.23.0, `three` 0.187.0 | Pixi `^8.23.0`; Three peer `>=0.185.0 <0.190.0` (the host app is on `^0.185.1`) |
| `GraphicsContext.svg()` gives editable vectors for imported SVG | Parser has no `transform`, dash, `<style>`, text, clip, mask, `gradientTransform` | Vector mode only when a preflight says the SVG uses the supported subset; otherwise texture mode. Original XML always kept |
| WebCodecs + `mp4-muxer` / `webm-muxer` | the host app already ships `mediabunny` | D9 |
| MediaRecorder WebM export (prototype) | Drops frames, not deterministic | Removed; deterministic export only |
| Playwright pool + `fluent-ffmpeg` + BullMQ render server | HyperFrames producer already does capture + encode; Cloudflare has no BullMQ | D10, D12 |
| `skia-canvas` + Pixi `CanvasRenderer` for server thumbnails | Canvas renderer is experimental and has no real filters | Dropped. Server stills go through the same Chrome path; only SVG has a no-browser fast path |
| Pool of offscreen `THREE.WebGLRenderer`s per 3D node | 16-context limit | One shared 3D renderer for all `model3d` nodes (D18) |
| `@cloudflare/containers` `Container` class | Deprecated | `DurableObject` + `this.ctx.container` |
| pnpm + Turborepo, zod + `fast-json-patch` | — | Bun; zod 4 (`z.toJSONSchema` gives the published JSON Schema); immer 11 `produceWithPatches` |
| Prototype scene has a flat `nodes[]` | PRD requires `Scene > Layer > Group > Node` | Canonical schema is hierarchical; a prototype importer is not needed |

### 0.5 Out of scope (unchanged from PRD §7)

Real-time multiplayer; 3D modelling or node compositing; a hosted asset library (hosts supply bytes or bundle-local assets).

### 0.6 Needs the owner at the time (stop and ask; never assume)

Creating the public repo · claiming the `@canvasforge` npm org and the first publish · creating the Cloudflare Container app + R2 bucket (new recurring cost) · setting production secrets · production releases of the host application.

---

## 1. Spikes (week 1, before committing to dependent work)

Each spike is a throwaway branch with a written pass/fail note in `docs/spikes/`. A failed spike triggers the listed fallback; it does not block unrelated work.

- `S1` — Pixi canvas in a HyperFrames frame source: render a 5 s Pixi scene (filters + text) with `hyperframes@0.9.107 render --docker`. Pass: 150 frames, out-of-order seek frames identical (hash). Fallback: capture frames ourselves with `@hyperframes/engine` `captureFrameToBuffer`, or Playwright + FFmpeg.
- `S2` — Three → Pixi zero-copy: shared GL context (`pixi.init({ context: three.getContext(), clearBeforeRender: false })`, `resetState()` on each switch) with Three rendering to a `WebGLRenderTarget` wrapped by Pixi `ExternalSource`. Pass: correct z-order between 2D and 3D, Pixi filters apply to the 3D sprite, no state leaks over 1,000 frames. Fallback: D18 phase 1 stays.
- `S3` — Video decode inside `chrome-headless-shell`: `mediabunny` `VideoSampleSink.getSample(t)` on H.264/AAC MP4 and VP9/Opus WebM. Pass: both decode. Expected: H.264 fails (no proprietary codecs). Fallback (already in the plan): the render container transcodes every video asset to VP9 WebM with FFmpeg before rendering.
- `S4` — Cloudflare Container end to end: new-style config, `ctx.container.start({ instance: "standard-4", enableInternet: false })`, render a 10 s 1080p30 project, write MP4 to R2. Pass: completes, wall time and cost recorded. Fallback: `@hyperframes/gcp-cloud-run` behind the same job API.
- `S5` — Text parity: lay out 20 paragraphs (Latin, Japanese, mixed runs) with the `core` layout module; draw via Pixi `Text` + `tagStyles` with wrapping disabled and via SVG `<tspan>`. Pass: line breaks identical, glyph box drift ≤ 1 px at 1080p. Fallback: Pixi draws text from the SVG rasterisation of the same layout.
- `S6` — Performance floor: 500 mixed nodes + two 1080p videos at 60 FPS on an M1 Air and a mid-range Windows laptop (RNF-01). Fallback: render-group caching per static layer, culling.

---

## 2. Part A — repository `walker-di/canvasforge`

### 2.1 Layout

```
canvasforge/
  package.json            # bun workspaces: packages/*, apps/*
  tsconfig.base.json      # strict, moduleResolution bundler, composite
  .changeset/  .github/workflows/{ci,release,pages}.yml
  LICENSE (MIT)  THIRD_PARTY_NOTICES.md  README.md  CONTRIBUTING.md  CODE_OF_CONDUCT.md  SECURITY.md
  docs/
    prd.md  adr/0001-rendering-architecture.md  implementation-plan.md
    schema/canvasforge-document-1.0.json      # generated by z.toJSONSchema
    spikes/  prototype/canvasforge-studio-v1.html   # Gemini prototype, reference only
  packages/
    core/  renderer-pixi/  renderer-3d/  interaction/  video/  editor/
    exporter-svg/  exporter-pdf/  exporter-hyperframes/  storyboard/
    render-server/  svelte/  react/
  apps/
    studio/          # example editor (SvelteKit static), GitHub Pages
    render-worker/   # Cloudflare Worker + Container
  fixtures/          # golden documents + assets + fonts (OFL)
  tests/parity/      # client vs server SSIM suite
```

Every package: `"type": "module"`, `exports` with `types` + `default` pointing at `dist/`, `sideEffects: false`, `files: ["dist"]`. `@canvasforge/svelte` is built with `@sveltejs/package` and adds the `svelte` export condition (same shape as `bits-ui`).

Dependency rules (enforced by an ESLint `no-restricted-imports` config and a CI graph check):

```
core            → zod, immer                         (no DOM, no Pixi, no Three)
renderer-pixi   → core, pixi.js(peer), pixi-filters
renderer-3d     → core, renderer-pixi, three(peer)
interaction     → core, renderer-pixi
video           → core, renderer-pixi, mediabunny(peer)
exporter-svg    → core, opentype.js, fflate
exporter-pdf    → core, exporter-svg, jspdf, svg2pdf.js
exporter-hyperframes → core
storyboard      → core
editor          → core, renderer-pixi, interaction, video, (renderer-3d optional, lazy)
svelte / react  → editor, storyboard
render-server   → core, exporter-svg, exporter-hyperframes, @hyperframes/producer   (Node only)
```

Pinned versions at start: `pixi.js ^8.23.0`, `pixi-filters ^6.1.5`, `three >=0.185.0 <0.190.0` (peer), `mediabunny ^1.61.0` (peer), `zod ^4.6`, `immer ^11.2`, `jspdf ^4.2`, `svg2pdf.js ^2.9`, `opentype.js ^1.3`, `hyperframes`/`@hyperframes/*` exactly `0.9.107` (it ships almost daily; bump on purpose only).

### 2.2 `@canvasforge/core` — the canonical document

TypeScript types are written by hand in `types.ts` (they carry the JSDoc users read) and the zod schema is declared as `z.ZodType<CFDocument>`, so the compiler rejects a schema whose output drifts from the types. `docs/schema/*.json` is generated from the zod schema in CI and must be up to date. (Decision taken in milestone 1; the original "zod first, types inferred" approach produced unreadable recursive types.)

```ts
type Id = string;                 // nanoid-style, unique within the document
type Ms = number;                 // integer >= 0
type Color = string;              // #rrggbb or #rrggbbaa

interface CFDocument {
  schemaVersion: '1.0';
  id: Id;
  title: string;
  width: number; height: number;          // default canvas, px
  fps: 24 | 25 | 30 | 50 | 60;
  background: Color;
  fonts: FontRef[];                       // manifest; export fails if a used family is missing
  assets: Record<Id, AssetRef>;           // images, video, audio, svg, model3d
  variables: Record<string, VariableDef>; // RF-10 templates: {{name}}
  scenes: Scene[];
  audioTracks: AudioTrack[];              // document-level audio (BGM, VO) across scenes
  meta?: Record<string, unknown>;         // host data, never interpreted
}

interface FontRef { family: string; weight: number; style: 'normal' | 'italic'; assetId: Id }
interface AssetRef {
  id: Id; kind: 'image' | 'video' | 'audio' | 'svg' | 'model3d' | 'font';
  src: string;                 // "asset:<path>" (bundle-local) | https URL | blob/data URL (client only)
  mime: string; bytes?: number; sha256?: string;
  width?: number; height?: number; durationMs?: Ms; hasAudio?: boolean;
}
interface VariableDef { type: 'text' | 'image' | 'color'; default: string }

interface Scene {
  id: Id; name: string;
  width?: number; height?: number;        // override; else document size
  background?: Color;
  durationMs: Ms;                         // 200 … 600_000
  transitionIn?: Transition;              // D6
  camera?: { rect: Animatable<NormRect> };// virtual camera crop, 0..1
  layers: Layer[];
  storyboard?: StoryboardMeta;            // RF-15
}
type Transition =
  | { kind: 'cut' }
  | { kind: 'crossfade' | 'zoom' | 'iris' | 'glitch' | 'cube3d' | 'flip3d' | 'door3d'; durationMs: Ms; easing?: Easing }
  | { kind: 'fade_color'; color: Color; durationMs: Ms }
  | { kind: 'slide' | 'wipe'; direction: 'left' | 'right' | 'up' | 'down' | 'diagonal'; durationMs: Ms; easing?: Easing };

interface StoryboardMeta {                // superset of today's StoryboardPanel fields
  cutNumber: string; shotSize?: ShotSize; cameraAngle?: CameraAngle; cameraMove?: CameraMoveType;
  action: string; dialogue: string; sound: string; telop: string; reuse?: boolean;
  ux?: { stage?: string; emotion?: string; touchpoint?: string };
}

interface Layer { id: Id; name: string; visible: boolean; locked: boolean; opacity: number;
                  role?: 'content' | 'guide';   // guide layers never export (storyboard arrows, camera rects)
                  children: Node[] }

interface NodeBase {
  id: Id; name?: string; visible: boolean; locked: boolean;
  transform: {                      // every field animatable
    x: Animatable<number>; y: Animatable<number>;         // px, anchor position
    scaleX: Animatable<number>; scaleY: Animatable<number>;
    rotation: Animatable<number>;                          // degrees
    skewX: Animatable<number>; skewY: Animatable<number>;
    anchorX: number; anchorY: number;                      // 0..1
  };
  opacity: Animatable<number>;
  blendMode?: 'normal' | 'multiply' | 'screen' | 'add' | 'overlay';
  filters?: Filter[];
  mask?: { nodeId: Id; inverse?: boolean };                // RF-09: any shape/path node of the same scene
  clip?: { startMs: Ms; durationMs: Ms };                  // visibility window inside the scene (tracks view)
  effects?: EffectRef[];                                   // preset animations, see below
}
type Node = GroupNode | ShapeNode | PathNode | TextNode | ImageNode | SvgNode
          | VideoNode | AudioNode | Model3dNode | ProceduralNode;

interface GroupNode  extends NodeBase { type: 'group'; children: Node[] }
interface ShapeNode  extends NodeBase { type: 'shape'; shape: 'rect' | 'ellipse' | 'polygon' | 'star';
  width: number; height: number; cornerRadius?: number; points?: number; innerRatio?: number;
  fill?: Paint; stroke?: Stroke }
interface PathNode   extends NodeBase { type: 'path'; d: string; fill?: Paint; stroke?: Stroke }
interface TextNode   extends NodeBase { type: 'text'; width: number; autoHeight: boolean; height?: number;
  text: string; runs: TextRun[]; paragraph: ParagraphStyle; base: TextStyle }
interface ImageNode  extends NodeBase { type: 'image'; assetId: Id | Var; width: number; height: number;
  crop?: NormRect; fit: 'fill' | 'contain' | 'cover'; tint?: Color }
interface SvgNode    extends NodeBase { type: 'svg'; assetId: Id; mode: 'vector' | 'texture';
  width: number; height: number; recolor?: Record<Color, Color> }
interface VideoNode  extends NodeBase { type: 'video'; assetId: Id; width: number; height: number;
  crop?: NormRect; trimInMs: Ms; trimOutMs?: Ms; playbackRate: number; loop: boolean;
  volume: Animatable<number>; muted: boolean; fadeInMs?: Ms; fadeOutMs?: Ms }
interface AudioNode  extends NodeBase { type: 'audio'; assetId: Id; trimInMs: Ms; trimOutMs?: Ms;
  volume: Animatable<number>; fadeInMs?: Ms; fadeOutMs?: Ms }
interface Model3dNode extends NodeBase { type: 'model3d'; width: number; height: number;
  source: { kind: 'asset'; assetId: Id } | { kind: 'primitive'; shape: 'cube' | 'torus' | 'crystal' | 'mockup' };
  rotX: Animatable<number>; rotY: Animatable<number>; rotZ: Animatable<number>;
  autoSpin?: { axis: 'x' | 'y' | 'z'; degPerSec: number };
  camera: { fov: number; distance: number }; environment: 'room' | 'none';
  material?: { color?: Color; wireframe?: boolean; metalness?: number; roughness?: number };
  clipName?: string }                                       // glTF animation clip driven by scene time
interface ProceduralNode extends NodeBase { type: 'procedural'; width: number; height: number;
  preset: 'bar-chart' | 'particles' | 'spectrum'; seed: number; params: Record<string, number | string> }

type Animatable<T> = T | { keyframes: Keyframe<T>[] };
interface Keyframe<T> { atMs: Ms; value: T; easing?: Easing }   // atMs is scene-local
type Easing = 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out' | { cubicBezier: [number, number, number, number] };

interface EffectRef { phase: 'in' | 'loop' | 'out';
  preset: 'fade' | 'slide_up' | 'zoom' | 'spin' | 'typewriter' | 'float' | 'pulse' | 'orbit' | 'bounce';
  durationMs?: Ms; delayMs?: Ms; amount?: number }

type Filter =
  | { type: 'blur'; strength: Animatable<number> }
  | { type: 'color'; brightness?: number; contrast?: number; saturation?: number; hue?: number }
  | { type: 'color_matrix'; matrix: number[] }                  // 20 values
  | { type: 'drop_shadow'; color: Color; blur: number; offsetX: number; offsetY: number; alpha: number }
  | { type: 'chroma_key'; color: Color; similarity: number; smoothness: number; spill: number };

type Paint = Color | { type: 'linear' | 'radial'; stops: { offset: number; color: Color }[]; angle?: number };
interface Stroke { color: Color; width: number; dash?: number[]; cap?: 'butt' | 'round'; join?: 'miter' | 'round' }
interface TextStyle { fontFamily: string; fontSize: number; fontWeight: number; italic: boolean;
  fill: Color; background?: Color; underline?: boolean; strike?: boolean; letterSpacing: number }
interface TextRun { start: number; end: number; style: Partial<TextStyle> }   // UTF-16 offsets, non-overlapping, sorted
interface ParagraphStyle { align: 'left' | 'center' | 'right' | 'justify'; lineHeight: number }
interface AudioTrack { id: Id; name: string; clips: { assetId: Id; startMs: Ms; trimInMs: Ms; durationMs: Ms;
  volume: number; fadeInMs?: Ms; fadeOutMs?: Ms }[] }
type Var = { var: string };            // RF-10 placeholder; text uses {{name}} inside TextNode.text
```

Module map and public API of `core`:

| Module | Exports | Notes |
|---|---|---|
| `schema/` | zod schemas, `parseDocument(raw): Result<CFDocument>`, `migrate(raw)` | Unknown `schemaVersion` → error; migrations are pure functions keyed by version |
| `store/` | `createStore(doc, opts)` → `{ get(), subscribe(fn(doc, patches, source)), transact(label, recipe, { target }), replace(doc), undo(), redo(), canUndo, canRedo, clearHistory(), history() }`; commands such as `addNode`, `setNodeProps`, `groupNodes`, `setKeyframe` | immer `produceWithPatches`; history holds `{label, patches, inverse}`; coalesces consecutive transacts with the same `label` + target inside 500 ms; cap 200 entries; `history: 'external'` disables internal undo for hosts that own it (the host app) |
| `commands/` | `addNode, removeNodes, reorder, group, ungroup, setProps, setKeyframe, addScene, duplicateScene, moveScene, …` | Thin recipes over `transact`; the only way UI code mutates |
| `time/`, `clock` | `createTimelineClock(options)` → `{ mode, playing, timeMs, durationMs, loop, rate, setMode, setDuration, setLoop, setRate, seek(ms), play(), pause(), onTick(fn), destroy() }` with an injectable `FrameScheduler`; `resolveTimeline(doc)` → segments, `resolveFrame(doc, ms)` → `{ sceneIndex, localMs, transition?: { kind, progress, fromSceneIndex } }`, `formatTimecode` | Port of the Storyboard animatic's timing (D6). `requestAnimationFrame` appears only in the default realtime scheduler. Known differences from the animatic are listed below the table |
| `animate/` | `sample<T>(a: Animatable<T>, localMs)`, easing functions, `evalEffects(node, localMs, sceneDurationMs)` → transform/opacity deltas, `typewriterCount(...)` | Pure; cubic-bezier solved by Newton + bisection |
| `random/` | `mulberry32(seed)` | The only PRNG allowed in render paths |
| `text/` | `layoutText(node, measurer): TextLayout` (lines → runs → x, y, width, glyph advances), `TextMeasurer` interface | Line breaking: UAX #14 subset via `Intl.Segmenter` (`granularity: 'word'`, falls back to grapheme for CJK); kinsoku rule list for Japanese |
| `templates/` | `applyTemplateVariables(doc, values)`, `listTemplateVariables(doc)` | Replaces `{{name}}` in text and `{var}` asset refs |
| `bundle/` | `packBundle(doc, loadAsset): Uint8Array`, `unpackBundle(bytes)`, `assertSelfContained(doc)` | `.cfz` = stored zip, `document.json` + `assets/<sha256>.<ext>`; limits: 2,000 entries, 150 MB expanded; path traversal, zip64 and encrypted archives rejected |
| `scene/` | `resolveNodeState`, `evalEffects`, matrices (`localMatrix`, `multiplyMatrix`), bounds, SVG path parsing; snapping maths arrive with interaction | Shared by interaction and exporters |

Known timing differences from the Storyboard animatic (`packages/core/test/animatic-parity.test.ts` keeps each one as an `it.fails` row):

- **End fade.** The animatic can fade out of the last panel; in CanvasForge a transition belongs to the incoming scene, so the last scene cannot fade out. The bridge (AML-201) must turn an end fade into a closing scene or an opacity effect. **Needs an owner decision before AML-201.**
- **Non-finite time.** The animatic treats NaN and +Infinity as 0; `resolveFrame` expects a finite time (+Infinity clamps to the end). Callers pass finite times.
- **Bad durations and empty timelines.** The animatic treats a non-finite or ≤ 0 panel duration as 200 ms and allows an empty timeline; the CanvasForge schema rejects both, so the bridge must clamp durations to 200 ms and never produce zero scenes.

Tests (Vitest, node): schema accept/reject table; every command has apply → undo → redo equality; `sample` and easing against hand-computed values; `resolveFrame` table copied from `animatic.spec.ts` cases; `layoutText` snapshots; bundle round-trip and malicious-zip rejection; JSON Schema file freshness.

### 2.3 `@canvasforge/renderer-pixi`

```ts
createRenderer(opts: { canvas?: HTMLCanvasElement | OffscreenCanvas; width: number; height: number;
                       resolution?: number; preference?: 'webgl' | 'webgpu'; assets: AssetLoader;
                       fonts: FontLoader; model3d?: Model3dBridge }): Promise<Renderer>
interface Renderer {
  setDocument(doc: CFDocument): void;            // full sync
  applyPatches(doc: CFDocument, patches: CFPatch[]): void;   // incremental sync from store.subscribe
  renderAt(ms: number, o?: { hideGuides?: boolean }): Promise<void>;   // resolves when the frame is fully drawn
  renderScene(sceneId: Id, localMs: number, o?): Promise<void>;        // editor view: one scene, no transition
  extract(o?: { format: 'png' | 'jpeg' | 'webp'; quality?: number; scale?: number }): Promise<Blob>;
  nodeDisplay(id: Id): Container | undefined;    // used by interaction for bounds
  whenReady(): Promise<void>;                    // fonts + textures for the current time loaded
  destroy(): void;
}
```

Rules:

- `Application.init({ preference: 'webgl', autoStart: false, sharedTicker: false, antialias: true, preserveDrawingBuffer: false })`. The renderer never runs a ticker; every frame is an explicit `renderAt`.
- Document → display tree: one `Container({ isRenderGroup: true })` per layer; node id → display object map; patches update only touched nodes (path prefix → node id lookup).
- Node mapping: shape/path → `Graphics`; text → `Text` with `tagStyles` generated from runs, `wordWrap: false`, explicit `\n` from `layoutText`; image → `Sprite`; svg → `Graphics().svg()` in vector mode or texture (≤ 4096²) otherwise; video → `Sprite` over an `ImageSource` fed by the video package; model3d → `Sprite` over the 3D bridge texture; procedural → `Graphics` redrawn per frame from `(seed, t)`.
- Filters: `BlurFilter`, `ColorMatrixFilter` (brightness/contrast/saturation/hue composed into one matrix), `DropShadowFilter` from `pixi-filters`, own `ChromaKeyFilter` (GLSL + WGSL). Masks via `setMask({ mask, inverse })`.
- Transitions: outgoing and incoming scenes render to two `RenderTexture`s, a full-screen `TransitionQuad` composites them. 2D kinds are one fragment shader with a `kind` uniform (crossfade, fade_color, slide, wipe, zoom, iris, glitch). `cube3d`, `flip3d`, `door3d` use a perspective-projected mesh (two quads, 4×4 matrix computed in JS, no Three dependency).
- Camera: `scene.camera.rect` sampled at `localMs` → scale + translate of the scene container.
- Asset lifecycle: reference-counted cache keyed by asset id; textures of scenes more than one away from the current scene are destroyed; hard cap of 2 live video decoders.
- Context loss: on `webglcontextlost`/`restored`, rebuild from the document and re-render the last time.
- SVG preflight (`classifySvg(xml): 'vector' | 'texture'`): texture if the XML contains `transform=`, `<style`, `<text`, `<clipPath`, `<mask`, `<filter`, `<pattern`, `<image`, `gradientTransform`, `stroke-dasharray`, or more than 2,000 path commands. XML is sanitised first (strip `<script>`, `on*=`, `<foreignObject>`, external `href`).

Tests: Vitest browser project (Chromium): per-node-type golden PNGs (odiff, ≤ 0.5 % pixels), every transition at progress 0, 0.5, 1, patch-sync equals full-sync (render hash), 100 create/destroy cycles with stable `renderer.texture.managedTextures.length`.

### 2.4 `@canvasforge/renderer-3d`

- `createModel3dBridge({ three })` returns the `Model3dBridge` used by the Pixi renderer: `prepare(node, asset)`, `draw(nodeId, localMs) → ImageBitmap | WebGLTexture`, `dispose(nodeId)`.
- One `THREE.WebGLRenderer({ canvas: OffscreenCanvas, alpha: true, antialias: true })` shared by all 3D nodes; resized per node; `setPixelRatio(1)`.
- Loaders: `GLTFLoader` + `MeshoptDecoder` always; `DRACOLoader` and `KTX2Loader` only when the host passes decoder paths (`{ dracoPath, basisPath }`); `OBJLoader` for `.obj`. Environment: `PMREMGenerator.fromScene(new RoomEnvironment())`, created once.
- Determinism: `mixer.setTime(localMs / 1000)`; rotation = sampled `rotX/Y/Z` + `autoSpin.degPerSec * localMs / 1000`. No clocks.
- Limits enforced on import: file ≤ 30 MB, textures downscaled to ≤ 2048 px, ≤ 500k triangles (warn at 200k).
- Disposal: geometries, materials, textures, render targets, mixer `stopAllAction()` + `uncacheRoot()`.

Tests: golden frames for each primitive and one glTF with an animation clip at three times; seek order independence (t = 2 s after t = 0 equals t = 2 s cold); dispose leaves `renderer.info.memory` at zero.

### 2.5 `@canvasforge/interaction`

```ts
createInteraction({ store, renderer, viewport: HTMLElement, getSceneId, options }): Interaction
// Interaction: { selection: Id[]; setSelection(ids); beginTextEdit(id); setTool('select' | 'crop' | 'pan'); destroy() }
```

- Overlay is DOM/SVG positioned over the canvas (not in the Pixi tree), so it is never exported and stays crisp at any zoom.
- Handles: 8 resize (Shift = keep ratio, Alt = from centre), rotate (snap 15°, Shift = 45°), skew on edge handles with Ctrl/Cmd, crop mode for image/video (edits `crop`, node box unchanged).
- Selection: click, Shift-click, marquee, Ctrl/Cmd-click to drill into groups; group/ungroup; nudge with arrows (Shift = 10 px).
- Smart guides: candidate lines from canvas edges/centre and other nodes' edges/centres; snap threshold 6 screen px; equal-spacing hints.
- Every drag is one store transaction (`label: 'transform'`), committed on pointer up.
- Inline text: `contenteditable` div with the node's matrix as CSS `transform`, fonts and metrics from the layout module; maps DOM ranges ↔ run offsets; toolbar commands (bold, italic, underline, strike, size, colour, background) edit runs; commit on blur or Esc; IME composition events never commit mid-composition.
- Keyboard: delete, duplicate (Ctrl/Cmd-D), copy/paste (JSON on the clipboard under `application/x-canvasforge+json`), z-order (Ctrl/Cmd-[ and ]).

Tests: Playwright against `apps/studio`: drag-resize-rotate maths, snapping, marquee, text edit with Japanese IME simulation, undo granularity (one drag = one undo).

### 2.6 `@canvasforge/video`

- `createMediaPipeline({ renderer, clock })`:
  - Preview: `<video>` element per visible video node, kept within 80 ms of the clock (re-seek beyond that), feeding Pixi `VideoSource`; Web Audio graph with one `GainNode` per clip for volume/fades.
  - Exact mode (export, scrubbing while paused): `mediabunny` `Input` + `VideoSampleSink.getSample(tSec)` → `VideoFrame` → Pixi `ImageSource.resource = frame; source.update()`; frame closed after upload.
- `exportVideo(doc, { renderer, format: 'mp4' | 'webm', fps?, width?, height?, videoBitrate?, signal, onProgress }): Promise<Blob>`
  1. `await renderer.whenReady()`; clock to manual.
  2. For frame `k`: `await renderer.renderAt(k * 1000 / fps)` → draw the GL canvas onto a 2D `OffscreenCanvas` pre-filled with the document background (premultiplied-alpha fix, same trick as Seat Time `copyStageFrame`) → `new VideoSample(canvas, { timestamp, duration })` → `await videoSource.add(sample)` (awaiting gives back-pressure).
  3. Audio: `OfflineAudioContext(2, ceil(durSec * 48000), 48000)`; schedule every audio clip and video-node audio with gain envelopes; normalise to −14 LUFS (BS.1770; port the generic `integratedLoudness`/`normalizeLoudness` from the host app with attribution to our own code) → `AudioBufferSource.add(buffer)`.
  4. `output.finalize()` → Blob.
  - Codec choice: MP4 = `avc` then `hevc`; audio `aac`, else `opus`; WebM = `vp9` + `opus`. `canExport()` reports capability; if false, hosts offer server render.
  - Limits (defaults, overridable): ≤ 3840×2160, ≤ 60 fps, ≤ 20 min, estimated size ≤ 1.5 GB → switch to `StreamTarget` + File System Access when available.
- `exportImage(doc, sceneId, { format, scale })` is a thin wrapper over `renderer.extract`.

Tests: export a 3 s fixture, demux with mediabunny, assert frame count, duration, and that frame `n` equals `renderAt(n)` (SSIM ≥ 0.98 after codec loss); audio RMS envelope matches fades; abort mid-export releases encoders.

### 2.7 `@canvasforge/exporter-svg`

- `toSVG(doc, sceneId, { localMs?: number, measurer, textAsPaths?: boolean, rasterize?: (nodeId) => Promise<string> }): Promise<string>`
- Pure function of the document; no Pixi. Shapes/paths → SVG primitives; gradients → `<linearGradient>/<radialGradient>`; image → `<image href="data:…">` with crop via `<clipPath>`; svg node → original XML embedded as nested `<svg>`; text → `<text>` with one `<tspan>` per run positioned from `layoutText`, or outlines via opentype.js when `textAsPaths`; masks → `<mask>`; blur and colour filters → SVG filter primitives; drop shadow → `feDropShadow`.
- Not expressible (video, model3d, procedural, chroma key): call `rasterize(nodeId)` and embed the PNG; without a callback, emit a labelled placeholder rect and return a warning list.
- `importSVG(xml): { asset, node }` sanitises, measures the viewBox, classifies vector/texture.
- Node measurer: `createOpenTypeMeasurer(fontFiles)` for server use.

Tests: XML snapshot per node type; rsvg/Chromium rasterisation of the SVG vs Pixi golden (SSIM ≥ 0.97 for vector-only scenes); output validates as XML and contains no `<script>`.

### 2.8 `@canvasforge/exporter-pdf`

- `toPDF(doc, { sceneIds?, measurer, rasterize, dpi = 300 }): Promise<Uint8Array>`: per scene `toSVG(…, { textAsPaths: true, rasterize })` → `svg2pdf(svgElement, pdf, { x, y, width, height })` on a `jsPDF` page sized to the scene.
- Nodes with filters that svg2pdf cannot draw are rasterised at `dpi`.
- Node usage needs a DOM (`linkedom`); verify in the first task, otherwise PDF export is browser-only in v1 and the server produces PDFs via Chrome `page.pdf` of the SVGs.

Tests: page count and page sizes; text is vector (no image XObject for a text-only scene); file opens in pdf.js.

### 2.9 `@canvasforge/exporter-hyperframes`

Two outputs, both a `Map<path, string | Uint8Array>` (a project folder) plus `toZip()`.

**Mode 1 — GPU fidelity (`exportFrameSourceProject`)**

```html
<div id="cf-root" data-composition-id="cf-<docId>" data-start="0" data-duration="<sec>"
     data-width="<w>" data-height="<h>" data-fps="<fps>" data-no-timeline>
  <canvas id="cf-canvas" class="clip" data-start="0" data-duration="<sec>"></canvas>
  <!-- one element per audio clip and per unmuted video node, for FFmpeg mixing -->
  <audio class="clip" src="assets/…" data-start="…" data-duration="…" data-media-start="…"
         data-volume="…" data-fade-in="…" data-fade-out="…"></audio>
</div>
<script type="module">
  import { createRenderer, createMediaPipeline } from './runtime/canvasforge-runtime.js';
  const doc = await (await fetch('./document.json')).json();
  const ready = (async () => { /* create renderer on #cf-canvas, load fonts + assets, exact media mode */ })();
  window.__hyperframes.registerFrameSource({
    element: document.getElementById('cf-canvas'),
    ready,
    render: async (sourceTime) => { await renderer.renderAt(Math.round(sourceTime * 1000)); },
    dispose: () => renderer.destroy(),
  });
</script>
```

- `runtime/canvasforge-runtime.js` is a prebuilt single-file ESM bundle of core + renderer-pixi + video (+ renderer-3d when the document has 3D nodes), shipped inside the exporter package. Assets are files under `assets/`, never inlined (16 MB HTML cap).
- The runtime build is compiled with a determinism guard: in render mode `requestAnimationFrame`, `Date.now`, `performance.now` and `Math.random` throw if called from library code.

**Mode 2 — editable (`exportGsapProject`)**

- Supported subset → DOM: shape → `<div>`/inline `<svg>`, text → positioned `<span>`s from the layout, image → `<img>`, svg → inline SVG, video/audio → media elements with HyperFrames attributes (`muted` or `data-has-audio="true"` on every video).
- One paused GSAP timeline registered as `window.__timelines["cf-<docId>"]`; keyframes → `tl.to/fromTo` with matching eases; effects → the same maths expressed as tweens; scenes are sibling `.clip` elements with `data-start`/`data-duration`; 2D transitions → opacity/transform/clip-path tweens; 3D transitions → CSS `perspective` + `rotateY`.
- Unsupported in this mode (model3d, procedural, chroma key, masks other than rect/ellipse): replaced by a pre-rendered PNG/WebM clip when the caller supplies `rasterize`, otherwise export fails with a list of offending node ids.
- GSAP is referenced from the pinned CDN URL HyperFrames compositions already use (`gsap@3.15.0`).

Tests: `npx hyperframes@0.9.107 lint` returns zero errors on every fixture export; `validateHyperframeHtmlContract` passes; mode 1 frames at 0, 37, 90 rendered in order and in reverse are byte-identical; mode 2 vs Pixi golden SSIM ≥ 0.95 for supported-subset fixtures.

### 2.10 `@canvasforge/storyboard`

Headless helpers (no UI): `listCuts(doc)`, `formatTimecode(ms, fps, mode: 'seconds' | 'sec_frames')`, `parseDurationInput`, `renumberCuts(doc, { locked })`, `toShotListMarkdown(doc)`, `toBeatSheet(doc)`, `ekonteRows(doc)` (CUT, PICTURE, ACTION/CAMERA, DIALOGUE/SE/BGM, TIME), `animaticCaptions(doc, ms)`. These are ports of the host app's `presets.ts`, `animatic.ts` and `pack-io.ts` text exporters, generalised to `CFDocument`.

The Board, Ekonte and Animatic **components** live in `@canvasforge/svelte` and consume these helpers.

### 2.11 `@canvasforge/editor`, `@canvasforge/svelte`, `@canvasforge/react`

- `createEditor({ document, mount: HTMLElement, assets, fonts, enable3d?, history?, messages? })` wires store + renderer + interaction + media pipeline + clock and exposes one object: `{ store, clock, selection, activeSceneId, zoom, commands, export: { png, svg, pdf, video, hyperframes, bundle, json }, on(event, fn), destroy() }`. 3D loads with `await import('@canvasforge/renderer-3d')` on first use.
- `@canvasforge/svelte` (Svelte 5 runes):
  - Low level: `<Stage editor />`, `useEditor()`.
  - Panels: `ElementsPanel`, `MediaPanel`, `LayersPanel`, `TemplatesPanel`, `Inspector` (scene, node, text, video, 3D, animation sections), `Timeline` (slides strip + tracks view with clip windows and keyframe diamonds), `ExportDialog`.
  - Views: `BoardView`, `EkonteView`, `AnimaticPlayer`.
  - `<Studio document onchange messages theme />` composes everything (the Gemini prototype's layout).
  - Theming by CSS custom properties (`--cf-bg`, `--cf-panel`, `--cf-ink`, `--cf-accent`, …) with light and dark defaults; no Tailwind dependency. All strings come from a `messages` dictionary (`en` default exported; `pt-BR`, `ja` shipped).
  - Accessibility: every control keyboard-reachable, visible focus, `aria-label`s from messages, contrast AA in both themes.
- `@canvasforge/react`: `<CanvasForgeStage document onChange />`, `useEditor`, `useSelection`, `useTimeline`, `useExport`. KPI check: a working editor with selection, text, image and PNG/MP4 export in under 80 lines (kept as `examples/react-minimal`).

### 2.12 `@canvasforge/render-server` and `apps/render-worker`

**Library (Node 22, runs anywhere)**

```ts
renderBundle(input: { bundle: Uint8Array | string /* path */; output:
    | { kind: 'video'; format: 'mp4' | 'webm'; fps?: number; quality?: 'draft' | 'standard' | 'high' }
    | { kind: 'image'; format: 'png' | 'jpeg'; sceneId?: Id; atMs?: number; scale?: number }
    | { kind: 'svg'; sceneId?: Id } | { kind: 'pdf' };
  variables?: Record<string, string>; limits?: Limits; workDir: string; signal?: AbortSignal;
  onProgress?: (p: { stage: string; fraction: number }) => void }): Promise<{ path: string; mime: string; bytes: number }>
```

Pipeline:

1. `unpackBundle` into a fresh temp dir; `parseDocument`; `assertSelfContained`; apply `variables`; enforce limits (defaults: ≤ 1920×1080 video, ≤ 3840×2160 image, ≤ 30 fps on CPU, ≤ 180 s, ≤ 150 MB bundle, 15 min wall clock).
2. SVG → `toSVG` with the OpenType measurer, no browser (target < 50 ms/page).
3. Video assets → FFmpeg transcode to VP9/Opus WebM, constant frame rate at the document fps, GOP 1 s (covers S3); probe duration.
4. `exportFrameSourceProject` → project dir.
5. Video: `createRenderJob({ fps, quality, format })` + `executeRenderJob(job, projectDir, outPath, onProgress, signal)`. Image: `@hyperframes/engine` `captureFrameToBuffer` at the frame for `atMs`. PDF: SVG per scene → Chrome print.
6. Always delete the temp dir (`finally`), kill child processes on abort.

Also ships `createServer({ token })`: a small Hono app with `POST /render` (multipart: bundle + JSON options → 202 `{ id }`), `GET /render/:id` (status + progress), `GET /render/:id/output` (stream), `DELETE /render/:id`, `GET /health`. Bearer token on everything but `/health`. One job at a time per process; a second request gets 429.

`Dockerfile`: `node:22-bookworm-slim`, Chromium runtime libs, `ffmpeg`, `npx hyperframes browser ensure`, the OFL font pack from `fixtures/fonts`, non-root user, `CMD node dist/server.js`. `linux/amd64` only.

**`apps/render-worker` (reference deployment on Cloudflare)**

```jsonc
// wrangler.jsonc
{ "name": "canvasforge-render", "main": "src/index.ts", "compatibility_date": "2026-11-01",
  "containers": [{ "class_name": "RenderJob", "scheduling_policy": "durable_object",
                   "images": { "base": { "dockerfile": "../../packages/render-server/Dockerfile" } } }],
  "durable_objects": { "bindings": [{ "name": "RENDER_JOB", "class_name": "RenderJob" }] },
  "exports": { "RenderJob": { "type": "durable-object", "storage": "sqlite" } },
  "r2_buckets": [{ "binding": "RENDERS", "bucket_name": "<bucket>" }] }
```

HTTP API (all requests signed, see below):

| Route | Body | Result |
|---|---|---|
| `POST /jobs` | `{ jobId, inputKey, outputKey, output, variables? }` | 202 `{ jobId, status: 'queued' }`; idempotent on `jobId` |
| `GET /jobs/:jobId` | — | `{ status: 'queued' \| 'running' \| 'succeeded' \| 'failed' \| 'cancelled', progress, error?, bytes?, mime?, seconds? }` |
| `DELETE /jobs/:jobId` | — | cancels and destroys the container |

`RenderJob` Durable Object (one instance per `jobId`, `idFromName(jobId)`):

1. On `POST`: store the job in DO SQLite, `ctx.container.start({ image: ctx.container.images.base, instance: 'standard-4', enableInternet: false, env: { TOKEN } })`, set an alarm in 2 s.
2. Alarm loop (every 3 s): wait for `/health`; stream the bundle from `RENDERS.get(inputKey)` to the container `POST /render`; poll `GET /render/:id`; on success stream `/render/:id/output` into `RENDERS.put(outputKey)` (multipart upload above 90 MiB); record result; `ctx.container.destroy()`.
3. Guards: wall-clock timeout 15 min → `failed: timeout`; container exit → one retry, then `failed: container_exit`; `setInactivityTimeout` re-armed in the constructor.

Signature: header `X-CF-Signature: t=<unix>,v1=<hex>` where `v1 = HMAC-SHA256(secret, "<t>.<METHOD>.<path>.<sha256(body)>")`; reject if `|now − t| > 300 s` or on mismatch (constant-time compare). Secret via `wrangler secret put RENDER_SHARED_SECRET`.

Tests: library integration tests run in Docker in CI (render the 6-cut showcase to MP4, assert duration ±1 frame, audio present, SSIM vs client goldens); malicious bundle tests (remote URL in document, zip bomb, path traversal, oversize) all rejected before Chrome starts; Worker unit tests with `@cloudflare/vitest-pool-workers` for signature and state machine; one manual staging deploy with `wrangler deploy` (never `versions upload`).

### 2.13 `apps/studio` — example and marketing surface

- SvelteKit static build, deployed by `pages.yml` to GitHub Pages (`walker-di.github.io/canvasforge`).
- Opens the **6-cut showcase** (ported from the prototype: C1 cover + vectors, C2 video + filters, C3 data-viz + procedural, C4 3D, C5 kinetic type + tracks, C6 storyboard + HyperFrames), each cut with a different transition and full storyboard metadata. Copy in English.
- Header: "Used in production: **AI Maker Lab Storyboard**" → `https://ai-maker-lab.com/storyboard?utm_source=canvasforge&utm_medium=studio`. Same link and a screenshot in the README's first screen and in the docs footer.
- Local-only persistence (IndexedDB), import/export `.cfz`, all client exports enabled, server render disabled with a "self-host the render server" note.

### 2.14 CI, quality gates, release

- `ci.yml` on every PR: typecheck, lint (incl. dependency-graph rule), unit tests, browser tests (Chromium), schema freshness, `hyperframes lint` on exported fixtures, bundle-size report per package (fail on > 10 % growth without a label).
- `parity.yml` nightly and on labelled PRs: Docker render of the 20 golden scenes vs client goldens. **Baselines are generated in Docker only** (local GPU output differs). Gate: SSIM ≥ 0.99 (FFmpeg `ssim` filter) for image scenes; ≥ 0.98 for encoded video frames.
- Stress jobs (weekly): 100 mount/destroy cycles (heap + texture count flat); 50 sequential server jobs in one container (no zombie Chrome/FFmpeg, RSS flat ±10 %).
- KPI benches recorded in CI artefacts: server 1080p still < 500 ms warm (PRD KPI; if Chrome warm start cannot meet it, report the measured number and keep SVG fast-path < 50 ms as the hard gate), video render factor on `standard-4`, editor FPS from S6.
- `release.yml`: Changesets version PR → `npm publish --provenance` for all public packages on merge. Pre-1.0 tags `0.x` under the `next` dist-tag; `1.0.0` when the checklist in §5 is green.

---

## 3. Part B — first production integration

The first production user of the engine is the AI Maker Lab Storyboard (https://ai-maker-lab.com/storyboard). Its integration plan lives in that product's own repository. In short: the storyboard project stays that product's saved format, a bridge derives a CanvasForge document from it, and the editor, player and exporters load on demand.

---

## 4. Work breakdown

Sizes: S ≤ 2 days, M ≤ 1 week, L ≤ 2 weeks, for one engineer. Lanes can run in parallel: **K** core/exporters, **R** rendering, **E** editor/UI, **V** video, **I** infra.

**Progress** (updated as items land): ✅ done · 🟡 in progress · ⬜ not started. 21 of 41 items done, 3 in progress.

### Milestone 0 — set-up and spikes (week 1) — 1/3 done, 2 in progress

- ✅ `CF-001` — Create repo and scaffold (S, I): workspaces, tsconfig, lint graph rule, CI skeleton, licence files; owner creates the GitHub repo and npm org.
- 🟡 `CF-002` — Import the draft (S, K): prototype HTML into `docs/prototype/` (download from the Gemini canvas "コード" tab), PRD/ADR/plan rewritten in English with the §0.4 corrections. Progress: PRD, ADR and plan are in `docs/`; the prototype HTML is not imported yet.
- 🟡 `CF-003…008` — Spikes S1–S6 (S each; R, V, I): notes in `docs/spikes/`, decisions recorded in the ADR. Progress: S5 done (`docs/spikes/s5-text-parity.md`); S1–S4 and S6 not run yet.

### Milestone 1 — foundation (weeks 2–4) → `0.1.0` — 7/7 done

- ✅ `CF-101` — Schema + parse + JSON Schema generation (M, K). Accept: §2.2 types, reject table, generated file in CI.
- ✅ `CF-102` — Store, commands, undo/redo (M, K). Accept: apply/undo/redo equality for every command; coalescing rule.
- ✅ `CF-103` — Timeline, clock, keyframe sampling, effects (M, K). Accept: animatic parity table.
- ✅ `CF-104` — Text layout module + browser and OpenType measurers (L, K). Accept: S5 fixtures snapshot.
- ✅ `CF-105` — Pixi renderer: shapes, paths, images, text, groups, layers, patch sync (L, R). Accept: goldens, patch-sync = full-sync.
- ✅ `CF-106` — Image export (S, R). Accept: PNG/JPEG/WebP at 1×, 2×.
- ✅ `CF-107` — Editor controller + Svelte `Stage` + minimal Studio shell with scene strip (M, E). Status: done. Shipped `@canvasforge/editor` (`createEditor`: store, realtime clock, renderer, coalesced rendering, scene commands with undo/redo, PNG/JSON export, Svelte-store `subscribe`), `@canvasforge/svelte` (`Studio`, `Stage`, `SceneStrip`, `PlaybackBar`, `EditorProvider`, `useEditor`/`setEditorContext`/`editorState`, `en`/`ja`/`pt-BR` messages, CSS-variable theming) and a minimal `apps/studio` (SvelteKit static, three-scene demo; CI builds it, the Pages deploy stays with CF-503). `svelte-check` is part of `bun run check`; ESLint and `check:deps` read `.svelte` scripts. `Studio` is embeddable: no page landmarks, heading level via `headingLevel` (default 2), page-level shortcuts only after the user engages it unless `pageShortcuts` is set, and undo shortcuts pass through with `history: 'external'`. Deferred: scene thumbnails in the strip; selection, panels, media and the 6-cut showcase stay with their own tasks.

### Milestone 2 — editing (weeks 5–7) → `0.2.0` — 9/9 done

- ✅ `CF-201` — Selection, handles, rotate/skew, marquee, grouping (L, E). Status: done. Shipped core store gestures (`beginGesture`: live updates with patch source `gesture`, exactly one history entry on commit as a minimal diff, exact cancel, never coalesced; `transact`/`undo`/`redo`/`clearHistory` throw `StoreError` `gesture_active` during a gesture, `replace` ends it) and `@canvasforge/interaction` (depends on core only): pure hit testing (exact ellipses, oriented boxes, clip windows, hidden/locked layers, outermost-group / entered-group / Ctrl-deep levels), marquee, selection boxes, move/resize/rotate/skew maths (Shift axis lock and ratio, Alt from centre, flips for path/group/audio, 1 px clamp for sized nodes, magnetic 15° and Shift 45° rotation, ±80° skew, keyframe upsert at the stage time for animated transform fields, `snap` hook for CF-202), selection commands and the shortcut table, and `createInteraction` (SVG overlay outside the canvas, so exports never contain it; one gesture per drag; Escape, `pointercancel` and lost capture cancel; aria-live announcements; focusable viewport). `@canvasforge/editor` owns an interaction over an overlay it lays exactly over the canvas (`interactive`, `interaction`, `handleKeydown`, `EditorState.selection`/`enteredGroupId`/`tool`, a `commit` event; undo, redo and scene commands cancel a drag first). `@canvasforge/svelte`: the Studio routes keys to the editor first, has Group / Ungroup / Delete selected buttons and announces the selection in its status line (`en`/`ja`/`pt-BR`); the Stage is `role="group"`. The Studio demo has a group, a rotated node and an ellipse in scenes 1 and 2. Drags round what they write (0.01 px, 0.001°, 1e-4 scale). Deferred: smart guides and snapping (CF-202), crop (CF-203), inline text (CF-204), clipboard copy/paste, Studio tool switcher for `pan`, Playwright tests against `apps/studio` itself (the browser tests drive `<Studio>` in Vitest).
- ✅ `CF-202` — Smart guides and snapping (M, E). Status: done. Shipped the pure `smart-guides` module in `@canvasforge/interaction` (`collectSnapTargets` once per gesture: the canvas edges and centre plus the axis-aligned bounds of every other drawn node at the stage time, excluding the selected nodes that move, their descendants and their ancestor groups; locked nodes (selected ones included) and `guide`-role layers count, since the editor shows guide layers while editing; `snapMove`, `snapResize`, `smartSnap`, `createSnapHook`) plugged into the CF-201 `snap` hook: per-axis snapping within 6 screen px (scene threshold = 6 / display scale), ties to the smaller distance, then edge-to-edge over centres, then the lower line; the Shift axis lock keeps the locked axis at exactly 0; resize snaps only the edges the handle moves (both with Alt) and only for axis-aligned boxes (multi-selection, or one node at a multiple of 90° without skew), with Shift on a corner matching the edges where the ratio puts them, snapping the closer axis and letting the ratio drive the other; an `autoHeight` text node snaps only its width edges (`SnapProposal.lockHeight`); the snap uses the box of the members that move, so a locked member of the selection never drives it (and a selection with a locked member does not snap on resize); equal spacing for moves (between two neighbours, or continuing the gap of a neighbour pair on either side; neighbours must overlap the box on the other axis; an alignment at least as close wins, and the hint is still reported when that alignment lands the box exactly at equal spacing); Ctrl/Cmd during a move or corner resize disables it; keyboard nudges never snap. `createInteraction` snaps by default (`smartGuides`, `setSnapping`, `InteractionState.snapping`; a host `snap` hook replaces the built-in guides and also follows `setSnapping`), collects targets when the drag starts and draws guide lines and equal-spacing markers in `GUIDE_STROKE` over the halo while dragging (cleared on commit and cancel, never announced, never in the canvas). At a fractional stage time an animated field's keyframe (written at the whole ms) gets the value that makes the field equal the edit at the stage time, so a snapped edge is drawn on its guide. `@canvasforge/editor`: `snapping` option, `setSnapping`, `EditorState.snapping`. `@canvasforge/svelte`: a "Snap to guides" toggle (`aria-pressed`, from the options until the editor is ready, disabled while playing, `en`/`ja`/`pt-BR`). Deferred: snapping of rotated (non-90°) boxes on resize, rotation and skew handles; equal-size hints; spacing hints for resize; guides from scene-level ruler guides (no such model yet); resize snapping of a selection that contains a locked member; the 1 px size clamp can stop an edge short of its target.
- ✅ `CF-203` — Non-destructive crop (S, E). Status: done. Shipped `placeImage` moved into `@canvasforge/core` (renderer-pixi re-exports it; goldens unchanged) so `@canvasforge/interaction` still depends on core only; the pure `crop` module in `@canvasforge/interaction` (node-local window and source extent consistent with `placeImage` for `fill`, `contain` letterboxing and `cover` centring; `cropFromExtent` inverse that round-trips; `panCrop` clamped so the frame never leaves the source; `scaleCrop` from a corner about the opposite corner or, with Alt, the centre, uniform so the extent keeps its aspect, never larger than the source and never below 1 source px; `cropBlocker`: image or video, unlocked (node, ancestors, layer), positive box, asset with declared `width`/`height`; video crops as `fill`; for `cover` the written crop is the visible region so the renderer's centring is a no-op; `resetCrop`, `nudgeCrop` (a press against the clamp records nothing), crop values rounded to 6 decimals or more per axis at deep zoom so rounding never moves the picture by more than 0.001 node px); crop mode in `createInteraction` (tool `crop`, `beginCrop`/`endCrop`, `InteractionState.cropTarget`, gestures `crop-pan`/`crop-scale`; entered by double-click on a selected image/video, Enter with one croppable node, `beginCrop` or `setTool('crop')`; left by Enter, Escape outside a drag, a press outside the node, another selection, a scene change, playing, `setTool('select')` or an edit that removes or locks the node, returning to the tool active before; undo/redo keep it otherwise; overlay draws the dashed source extent with its hidden part (extent minus the window, so `contain` letterboxes are handled) hatched in `OVERLAY_HALO`/`OVERLAY_STROKE` stripes at `CROP_SHADE_OPACITY` (≥ 2.5:1 between stripes over any colour; no image pixels), the frame outline and four corner handles (a corner outside the visible, clipped stage gets its handle on the extent's diagonal at the edge of the visible area, and dragging it keeps the grabbed point under the pointer), no resize/rotate handles; each drag is one `crop` gesture (a no-op drag records nothing), arrows move the image 1/10 scene px through the node's world matrix as one `crop` transaction per press (coalescing like nudges), smart guides never apply; `cropStart`/`cropEnd` announcements, `cropEnd` said together with the selection change that ended crop mode; Enter is a new key command). `@canvasforge/editor`: `beginCrop`, `endCrop`, `resetCrop` (also without an interaction), `EditorState.cropTarget`, `tool: 'crop'`, re-exported `cropBlocker`. `@canvasforge/svelte`: "Crop" toggle (`aria-pressed`; disabled unless one unlocked croppable node, and while playing; an asset without size is explained in the description, tooltip and selection status line; entering from it moves focus to the stage) and "Reset crop" (focus moves to the stage when it disables itself), status-line announcements, `en`/`ja`/`pt-BR`. The Studio demo has a cropped `cover` picture in scene 2, drawn and PNG-encoded at start-up (`apps/studio/src/lib/demo-photo.ts`). Deferred: drawing video frames (the renderer still draws a video placeholder, so a video crop shows only in the overlay), crop handles on the frame edges (crop by moving frame edges, which would change the node box), rotating the image inside the frame, snapping crop drags, keyboard scaling of the crop, animated crop, and a crop entry in the Studio's keyboard help.
- ✅ `CF-204` — Inline rich text editing with runs and IME (L, E). Status: done. Shipped the pure `rich-edit` module in `@canvasforge/core` (so `@canvasforge/interaction` still depends on core only): `normalizeRuns` (offsets clamped and snapped to grapheme cluster starts, overlaps resolved like `resolveSpans`, unknown keys and base-equal values dropped, equal neighbours merged), `replaceTextRange` (ranges widened to grapheme clusters; text typed over a selection takes the style of its first replaced character, text typed at a caret the style of the character before it, or the one after it at the start of the text or a line; runs before kept, inside removed, crossing cut, after shifted), `applyTextStyle` (a `null` key removes an override; `background: null` over a base highlight writes the transparent `NO_BACKGROUND`, reported as no highlight), `sanitizeTextStylePatch` (every style command writes schema-valid values: size clamped to 1-2000 px, weight to 100-900, invalid colours and types ignored), `toggleTextStyle`/`togglePatch` (bold = `fontWeight` 700/400, threshold 600; off only when the whole range has it), `styleAt`, `textStyleState` with `MIXED`, `normalizeNewlines`, `MAX_TEXT_LENGTH` (the schema's 20000). `@canvasforge/renderer-pixi`: `setHiddenNodes`/`hiddenNodes` (the edited node is not drawn on the stage; a hidden mask source still masks). `@canvasforge/interaction` (plan D8): `createTextEditor`, a `contenteditable` box (`role="textbox"`, `aria-multiline`) laid over the node with the same CSS transform as its world matrix at the display scale, rendering one span per run with `white-space: pre-wrap`, `beforeinput` mapped onto the run maths (typing, line breaks as `\n`, plain-text paste and drop, grapheme-aware Backspace/Delete, word and line deletes through `getTargetRanges`, `formatBold`/`formatItalic`/`formatUnderline`), an IME guard (nothing re-rendered and the model selection and typing style kept while composing; on `compositionend` the DOM text is diffed back into the runs, anchored on the selection the composition started on and widened to whole graphemes, within `MAX_TEXT_LENGTH`), its own session undo stack (typing coalesces), a typing style kept at a collapsed caret, Ctrl/Cmd+B/I/U and Ctrl/Cmd+Z, Escape and Ctrl/Cmd+Enter to finish, Alt+F10 to the toolbar's first enabled control and Escape back to the box (session and selection kept), presses on a toolbar's label text or gaps never moving focus; text commands (`commitTextEdit`: one `text` entry per session through a single-update store gesture, so sessions never coalesce, nothing when unchanged, text cut at `MAX_TEXT_LENGTH`; `styleTextNodes`/`toggleTextNodes`: whole-node style to `base` with the key stripped from runs, one `text-style` entry); text editing in `createInteraction` (`beginTextEdit`/`endTextEdit`/`setTextStyle`/`toggleTextStyle`, `InteractionState.textEditing`/`textStyle`; entered by double-click on a selected text node (caret at the pointer), Enter or the API (all text selected); left committing by Escape, a press outside, another selection, a tool change, a scene change, playing, locking the node, or focus leaving except to a toolbar marked `data-cf-text-toolbar` or accepted by `options.keepsTextSession`; `textStyle` leaves out locked nodes, which style commands skip; a window blur keeps it; removing the node discards it; `textEditStart`/`textEditEnd` announcements). `@canvasforge/editor`: `beginTextEdit`, `endTextEdit`, `setTextStyle`, `toggleTextStyle`, `EditorState.textEditing`/`textStyle`, hidden node kept in sync with the renderer, undo/redo/scene commands/play commit the session first, exports draw the edited node (also when editing starts or ends while an export waits; the stage then gets the current hidden set). `@canvasforge/svelte`: a text formatting group in the Studio header (Bold, Italic, Underline, Strikethrough and Highlight toggles with `aria-pressed` `true`/`false`/`mixed`, Size (always showing the size in effect), Text colour, Highlight colour (named "not applied" when the text has none); whole node when selected, the text selection while editing without losing focus or the selection, also from the keyboard through Alt+F10; disabled while playing and for locked text; it sits in a header row kept while empty, so showing it never moves the stage between the presses of a double-click), status-line announcements, Undo/Redo usable while editing, `en`/`ja`/`pt-BR`. The Studio demo cover subtitle has a bold white run and an underlined run. Deferred: font family picker and letter-spacing control in the toolbar (the API accepts them), a Strikethrough shortcut (reachable through Alt+F10), exact line-break parity between the browser box and `layoutText` (the committed node is laid out by core; the box may wrap slightly differently while typing), rich HTML paste, lists and paragraph styles per paragraph, a text tool that creates new text nodes by clicking, spell checking (off in the box, since the browser's markers would not match the drawn text), and Playwright tests against `apps/studio` itself.
- ✅ `CF-205` — Filters, chroma key, masks (M, R). Status: done. Shipped in `@canvasforge/core`: `filterSchema` with ranges (at most `MAX_FILTERS` = 8 per node; blur 0..`MAX_FILTER_BLUR` px; brightness 0..10, contrast and saturation -1..10, hue -360..360; drop shadow alpha 0..1, bounded offsets; chroma key similarity, smoothness and spill 0..1; regenerated JSON Schema), the `Filter` and `NodeMask` docs (units, composition order, mask rules), the shared filter maths (`colorAdjustmentMatrix` = one matrix `B·C·S·H`, Pixi-identical `multiplyColorMatrix`, `applyColorMatrix`, `isNeutralFilter`, and `chromaKeyPixel`: BT.709 CbCr distance, `smoothstep(similarity, similarity + smoothness, d)` alpha, spill desaturation towards luma; an achromatic key cannot tell light from dark, documented), and the commands `setFilters`, `addFilter`, `updateFilter`, `removeFilter`, `setMask`, `clearMask` (one undo entry each, only `updateFilter` and `setFilters` coalesce; `maskBlocker`: same scene, shape or path target, not self, ancestor or descendant, no chains), `nodesMaskedBy`, `sceneMasks` (the masks that take effect, as the renderer resolves them); `setNodeProps` validates `filters` and `mask` like the dedicated commands, and `moveNode` clears a group's mask when its target moves inside that group. `@canvasforge/renderer-pixi`: its own `ChromaKeyFilter` (GLSL and WGSL computing `chromaKeyPixel`, unpremultiplied before keying and premultiplied after, no neighbourhood, so deterministic) replaces the warn-and-ignore path; filter lengths are node-local px through the world matrix (blur strength per axis, drop shadow offset turned and scaled, shadow blur by the area scale), filters follow the render resolution, a blur-0 drop shadow is hard-edged, the shadow colour's alpha multiplies `alpha`, neutral filters are skipped, nested pixi-filters passes are disposed; masks: the target is never drawn, its own and its groups' visibility and clip window count while its opacity, filters, blend mode and own mask do not, its layer's visibility and `setHiddenNodes` do not, shared targets, chains and invalid targets drawn unmasked with one warning, the masked node's filters run inside the mask. `@canvasforge/interaction`: `planUseAsMask`/`useSelectionAsMask` (the top-most selected shape or path masks the other unlocked top-level selected nodes; label `use-as-mask`), `releasableMasks`/`releaseSelectionMask` (from the masked node or its target; label `release-mask`), key commands `use-as-mask`, `release-mask`, `toggle-mask` and Ctrl+Alt+M / Cmd+Option+M (Use as mask when it applies, else Release mask, so it matches the enabled button; AltGr+M never matches); hit testing, marquee and smart guides follow masks (a mask target is never picked or snapped to, a masked node is picked only where its mask lets it through; Select all still takes targets). `@canvasforge/editor`: `EditorCommands` forwarding all of them, re-exports for bindings. `@canvasforge/svelte`: Use as mask / Release mask buttons with disabled states (`en`/`ja`/`pt-BR`), Ctrl/Cmd+Alt shortcuts reach the stage. The Studio demo gains an Effects scene: a generated green-screen PNG keyed with a chroma key, a badge with blur, colour and drop shadow, and the landscape masked by a star. Tests: chroma key pixels against the reference maths (hard and soft edges, spill on and off, premultiplied semi-transparent pixels), the WGSL compiled by a WebGPU device (renderer tests launch Chromium with Dawn's SwiftShader adapter; skipped on a Linux runner without one) and keyed through Pixi's WebGPU renderer, every filter pass at the render resolution and destroyed with its inner passes, colour order, blur and drop shadow under scale, rotation, camera, resolution and export scale, every mask rule, patch sync, 100 add/remove cycles with flat managed textures; existing goldens unchanged. Deferred: soft (alpha) masks and masks by images or text, a filter and mask inspector panel (CF-208), an inverse toggle in the Studio (the API takes `inverse`), chroma key extras such as a box-filtered edge, a luma threshold or a luma key, exact mask-shape picking for stars, polygons and paths (picking uses their boxes), and selecting a mask target alone by clicking on the stage (Select all includes it; after Release mask it is drawn and clickable again).
- ✅ `CF-206` — SVG import (sanitise, classify, vector/texture) + recolour (M, R). Status: done. Shipped in `@canvasforge/core` (DOM-free, so the renderer, the editor and the exporters share it): a strict XML reader (`parseXml`: DOCTYPE skipped and its entities never expanded, only the five predefined entities and character references, CDATA as text, comments and processing instructions dropped) with limits (`SVG_LIMITS`: 5 MiB, 50 000 elements, depth 64, 1 MiB per attribute, and 250 000 drawn elements once references are expanded, `maxExpandedElements`: each `<use>`, paint-server, marker, clip-path, mask or filter reference counts its target again, so a few KB of nested `<use>` is refused instead of hanging the rasteriser; cycles add nothing, reference chains deeper than 16 × the depth limit are `too_deep`) and `SvgSanitizeError` codes (`empty`, `too_large`, `too_many_elements`, `too_deep`, `attribute_too_long`, `malformed`, `not_svg`); the allow-list sanitiser `sanitizeSvg`/`sanitizeSvgDetailed` (SVG-namespace elements and attributes only; scripts, `foreignObject`, animation elements, `feImage`, event handlers and `javascript:`/`vbscript:`/`data:text/html`/`expression(` values removed; `href`/`xlink:href` written as `href` and kept only as `#fragment` links, or raster `data:image/(png|jpeg|gif|webp);base64` on `<image>`; non-fragment `url()`, CSS resource functions (`image()`, `image-set()`, `-webkit-image-set()`, `cross-fade()`, `element()`, `paint()`, `src()`) and backslash escapes in attribute values dropped; `style` attributes and `<style>` sheets reduced to known properties, and sheets to selectors of SVG element types (not `svg`), classes, ids and attribute selectors (no `*`, `html`, `body`, pseudo-classes), at-rules dropped, read in linear time; `<title>`/`<desc>` keep text only; `<a>` kept as `<g>`; output always has `xmlns` and a `viewBox`, deterministic and idempotent); `classifySvg`/`explainSvgClassification` on the sanitised XML (implicit path commands counted, more than `SVG_VECTOR_MAX_PATH_COMMANDS` = 2000 is texture; texture for the plan's list plus what PixiJS's parser ignores or gets wrong, read from its source: `use`/`symbol`/`marker`/`tspan`/`textPath`/nested `svg`, `transform-origin`, dash offset, non-default caps/joins/miter, `stop-opacity`, `display`/`visibility`, `paint-order`, `vector-effect`, blend modes, `currentColor`/`inherit`, gradients outside `<defs>`, with `href` or a non-`pad` `spreadMethod`, geometry, `stroke-width` or opacities that are not plain numbers (Pixi reads them with `Number()`, so `2px` is `NaN`), `!important` in `style`, translucent paints, which Pixi draws opaque, and the paint-inheritance cases Pixi draws differently: `fill`/`stroke="none"` under a painted parent, a stroke without any fill (SVG fills black), group `opacity`, `opacity` combined with `fill-opacity`/`stroke-opacity`, inherited paint or both paints, and inherited paint opacities); viewport maths (`svgIntrinsicSize`: `width`/`height` in absolute units, else the `viewBox`, else 300×150; `%` sizes ignored with a warning); colours (`normalizeSvgColor` reads hex 3/4/6/8, `rgb[a]`, `hsl[a]` and named colours to lower-case `#rrggbb[aa]`; `listSvgColors` counts paints in attributes, `style` and `<style>`, most used first; `recolorSvg` replaces in one pass by exact normalised key, keeping `!important`; alpha rule `recolorTarget`: a target with alpha is used as is, one without keeps the original's alpha); `importSvg(input, opts)` → `{ asset, node, xml, warnings }` (async; content-addressed `svg-<sha256>` asset as a base64 data URL with its intrinsic size; node fitted into `maxWidth`×`maxHeight` (never enlarged), centred, named from `<title>`; mode `auto` follows the classification and a `vector` request that classifies as texture falls back with one `vector_unsupported` warning), re-exported by `@canvasforge/exporter-svg` as `importSVG`; commands `addImportedSvg` (asset + node, one `import-svg` entry; an asset with the same content is reused), `setSvgRecolor` (`set-svg-recolor`) and `setSvgColor` (`svg-recolor`, coalescing per node and colour, so a colour-field drag is one entry), maps normalised and capped at `MAX_SVG_RECOLOR_ENTRIES` (256). `@canvasforge/renderer-pixi` uses core's sanitiser and classifier: a vector node whose markup after its recolour classifies as texture is drawn as a texture with one warning per asset naming the reasons; textures are rasterised at node size × resolution, capped at 4096 px per side with the aspect kept; vector markup reaches Pixi with hex paints, without `<title>`/`<desc>` and with SVG's default `stop-color` on stops that omit it (Pixi threw on those); vector content that reaches past the node box (`preserveAspectRatio` slice, paths beyond the `viewBox`) is clipped to it, as the browser clips texture mode; rasters of an earlier recolour or size of a kept asset are released, so a colour-field drag keeps one raster alive. `@canvasforge/editor`: `importSvg(source)` from a string, `File` or `Blob` (a `Blob` over the limit is refused before it is read) into the top visible, unlocked content layer, fitted into 80 % of the scene, centred in the visible part of the view, selected, one undo entry; `svgPalette(nodeId)`; `commands.setSvgRecolor`/`setSvgColor`; `data:` assets load through `withDataUrlAssets` around the host loader. `@canvasforge/svelte`: an Import SVG button (file input accepting `.svg,image/svg+xml`), drop on the stage and paste outside text fields (an SVG file or SVG markup), success and per-error messages in the document status line (also for a pasted non-SVG file and for a drop or paste while an import is still running; a drop into the open text editor is left to it), and an SVG colour group for one selected SVG element (one labelled colour field per colour, up to 16, and Reset colours), `en`/`ja`/`pt-BR`. The Studio demo gains an SVG scene with inline assets: a vector rocket icon, the same icon recoloured, and a badge with SVG text and a drop-shadow filter drawn as a texture. Tests: XSS and benign corpora (sanitised output rasterises identically to the original in Chromium; `<use>`, pattern, marker and style-sheet expansion bombs; CSS image functions; page-wide selectors; linear-time at-rule sheets), classification table, vector-mode pixels matching the browser raster for vector-classified markup and texture fallback for the cases Pixi draws wrongly, clipping to the node box, one live raster across 20 recolour steps, path command counts, units, colour normalisation and recolour in both modes as pixels, fallback warning once, crisp half-pixel stripes at resolution 2, the 4096 cap, 100 import/delete cycles with flat managed textures, Studio file input, drop, paste, errors (empty, too large, too complex, malformed, not SVG, busy, no layer), a drop into the text editor, and the colour group; goldens unchanged. Deferred: `currentColor` and `color` inheritance in recolour (`currentColor` paints are never listed or recoloured), recolouring gradients as a whole (each stop colour is its own swatch), percentage sizes (an SVG sized in `%` uses its `viewBox`), SVGZ, garbage collection of assets no node references after a delete, an import at the drop point instead of the view centre, and an SVG import in the Elements panel (CF-208). Done in CF-207: the `toSVG` re-export, and prefixed ids and scoped `<style>` rules per node when several SVGs are inlined into one document.
- ✅ `CF-207` — `toSVG` exporter (L, K). Status: done. Shipped `toSVG`/`toSVGDetailed(doc, sceneId, opts)` in `@canvasforge/exporter-svg`: pure and deterministic (byte-identical for the same input, ids from node ids, fixed decimals without exponents, fixed attribute order), no DOM, Pixi or clock. Warnings `{ nodeId, type, reason, message }` (`not_expressible`, `rasterize_failed`, `asset_missing`, `asset_unavailable`, `asset_invalid`, `asset_style_dropped`, `path_invalid`, `glyph_missing`); `SvgExportError` codes `unknown_scene`, `measurer_required`, `outlines_required`, `invalid_option`. Options: `localMs`, `measurer` (required with text), `textAsPaths` (OpenType measurer `outline`), `rasterize(nodeId, { sceneId, localMs, box })`, `loadAsset` (nothing is fetched; `data:` sources decode directly), `includeGuides`, `camera`, `variables`, `width`/`height`, `background`, `fontFaces` (`data:` fonts; `documentFontFaces` builds them from `doc.fonts`, skipping faces `toSVG` would reject). Coverage drawn with the renderer's maths, moved to core for it (`shapeVertices`, `clampCornerRadius`, `linearGradientLine`, `cameraTransform`, `parseHexColor`, `sanitizeFontFamily`; renderer-pixi re-exports them, goldens unchanged): background and size, layer visibility, opacity and guide role, full transform composition, shapes and sanitised path data, linear and radial gradients at the renderer's angle and extent, strokes (cap, join, dash, miter limit 10), effective opacity per primitive as PixiJS multiplies it, blend modes on compositing units (leaves, filtered or masked groups; a group's blend otherwise passes to its children, `add` = `plus-lighter`), clip windows, keyframes and effects (typewriter included), the camera (opt-in, like `renderAt`), text from `layoutText` (tabs and other ASCII whitespace drawn as spaces like the canvas, a `<text>` per run, decorations as the renderer's rectangles, run backgrounds, alignment and justify, or glyph outlines with the browser's synthetic italic and bold for faces without them, and `glyph_missing` for characters no font has), images (fit, crop, tint, `data:` assets, size read from the PNG/JPEG/GIF/WebP header), SVG nodes (sanitised, recoloured, nested `<svg>`, ids and references prefixed and never colliding with ids already written, `<style>` rules scoped under the node and attribute selectors on `id` rewritten or dropped with `asset_style_dropped`, classes kept, node opacity per shape in vector mode as PixiJS multiplies it, embedded depth checked against the sanitiser's limit), masks (inverse too; a masked group with a blend mode inside pushes its mask down to the drawn units, as the renderer's stencil does), blur, colour, colour matrix and drop shadow filters in sRGB with a padded user-space region (a blur under a skewing or non-uniform transform drawn in scene space, per output axis as the renderer does); a rasterised node's box padded by what its blur and drop shadow draw outside it; video, 3D, procedural and chroma-keyed nodes rasterised through `rasterize` or drawn as the renderer's placeholder (`data-canvasforge-placeholder`, `<title>`, warning); audio skipped. Blur sigma measured against the renderer in Chromium: `BLUR_SIGMA_PER_STRENGTH` 1.39 (PixiJS `BlurFilter`), `DROP_SHADOW_SIGMA_PER_BLUR` 1.33 + `DROP_SHADOW_SIGMA_BASE_PX` 1 output px (pixi-filters Kawase), within 6 %. Output safety: every value escaped; no script, handlers, `foreignObject` or external references; parses with `parseXml`; `sanitizeSvg` removes nothing drawn (only `data-*` annotations and embedded `@font-face` rules); unique ids; `xmlns` only; `viewBox`, `width`, `height`. `@canvasforge/renderer-pixi`: `createNodeRasterizer` (one reused transparent renderer, no textures kept between calls, `destroy`), and `Renderer.destroy` no longer releases PixiJS's global pools, which broke other live renderers; a filtered node with a blend mode (its own or inherited) now blends its filter output with the scene instead of blending inside the filter texture (which drew `multiply` and `overlay` black). `@canvasforge/editor`: `svgExporter` option (structural, so the editor does not depend on the exporter, plan section 2.1), `export.svg()` with the stage's measurer (now one measurer shared by the renderer, interaction and export), asset loader and a per-export node rasterizer, and `export.svgAvailable`. `@canvasforge/svelte`: Export SVG button only when an exporter is passed, `<title>-scene-<n>.svg` and the warned element names taken from the scene and document at the click, elements drawn differently from the stage and failures in the status line (malformed paths, which the stage does not draw either, not named), `en`/`ja`/`pt-BR`. `apps/studio` passes `toSVGDetailed` with the scene's fonts embedded. Parity in Chromium (mean SSIM, 8×8 windows): vector fixtures 0.9793–1.0 (bar 0.97, ≤ 1.14 % pixels off by > 48 levels), text 0.962–0.999 with embedded Inter and Noto Sans JP, `textAsPaths` 0.971–0.995 (bar 0.93), rasterised chroma key and video 0.990 and with blur and drop shadow 0.9998 (bar 0.97). Also fixed while checking it live: the canvas measurer kept widths measured with a fallback face before the document fonts loaded (shared by the stage interaction since this item), so styled runs sat too close together; its cache now clears when faces are added to `document.fonts` and skips faces still loading. Deferred: dashed strokes in the renderer (it draws them solid; the export writes `stroke-dasharray`), video frames, 3D and procedural content as vectors (rasters or placeholders until their pipelines exist), embedded fonts surviving `sanitizeSvg` (its CSS allow-list has no at-rules), WOFF2 in the OpenType measurer, Export SVG options in the Studio (scene choice, text as paths, size), a server-side rasterizer, and an inverse mask nested inside a masked group (the renderer's nested inverse stencil ignores the outer mask; the export intersects both).
- ✅ `CF-208` — Panels: Elements, Layers, Inspector (L, E). Status: done. Shipped in `@canvasforge/core`: `setNodesProps` (several nodes in one transaction, every result validated by `nodeIssues`, coalescing with a target), `updateDocument` (`documentFieldIssues`), `addImage` (asset + node in one step, asset reused by sha256/src), and schema validation in `updateScene` / `updateLayer` (`sceneFieldIssues`, `layerFieldIssues`; `updateLayer` label/target options). In `@canvasforge/editor`: framework-free panel models (`layerTreeRows` front to back with row reuse, `planTreeDrop` / `planTreeNudge` mapping panel positions to core `moveNode` / `moveLayer` indices, `treeAncestors`, `insertionLayer`; `createElement` / `createImageElement` with themed defaults (`inkFor`); the inspector model `NUMBER_FIELDS`, `clampField`, `numberField` / `valueField` (value or `MIXED`, keyframed, locked), `numberFieldEdits` / `valueFieldEdits`, `parseDash`, `gradientFrom`), `insertElement`, `insertImage` (PNG/JPEG/GIF/WebP up to 25 MiB as a content-addressed `data:` asset; SVG via `importSvg`), `select`, and commands `setNodesProps`, `updateDocument`, `updateScene`, `updateLayer`, `addLayer`, `removeLayer` (refuses a locked layer or one holding locked nodes), `removeNodes`, `moveInTree`; `lockedNodeIds` and `maskActionState` cached per document, `keyframeAtPlayhead` (a keyframe solved between whole milliseconds is clamped into the field's range). In `@canvasforge/interaction`: `lockedNodeIds`, and `topLevelSelection`, `planUseAsMask`, `releasableMasks` in one document walk (core `maskBlockers`). In `@canvasforge/svelte`: `<ElementsPanel>` (rect, ellipse, polygon, star, line and arrow as paths, text that starts editing, image file, SVG file; one undo step each, selected), `<LayersPanel>` (ARIA tree with roving tabindex, front to back; visibility and lock for layers and nodes; two-way selection sync with expand and scroll; F2 rename, Enter/Escape, empty back to the type name; drag-and-drop and Alt+arrows into and out of groups; delete (never a locked layer or one holding locked elements), group, ungroup, Add layer; toolbar buttons described by their target row; guide layers and masks marked; only the tree scrolls to follow the stage selection), `<Inspector>` (scene and document; transform, opacity, blend mode, shown, lock, name; shape, fill with alpha and gradient stops and angle (read-only when a selection's gradients differ), stroke, text style through the CF-204 styling, image fit, tint and CF-203 crop, SVG mode and recolour, filters with every parameter in range, mask use, release and inverse; mixed values and ONE transaction for a multi-selection; keyframed fields keyed at the playhead; number fields commit on Enter or blur, Escape reverts, arrows step ×10 with Shift (inert on a mixed field), clamped or `aria-invalid` with a linked error outside the label (dash pattern and colour matrix too), drafts dropped on a new selection; per-field label + target coalescing; focus kept after Remove filter, mask or crop; mask buttons from the CF-205 rules), `<NumberField>`, `<ColorField>`, `<SvgColors>`; `<Studio>` lays out Elements + Layers, stage and Inspector (container queries for narrow widths: panels at least 280 px tall under the stage, the body scrolls; `panels={false}` opt-out with the header's SVG colours from the same `<SvgColors>`; `--cf-danger` token), all strings in en, ja and pt-BR (`elementKinds`, `blendModes`, `filterNames` records). Measured: 300 nodes, 60 transform transactions, median 2.5 ms and p95 3.8 ms per panel update (budget 16 ms median, 50 ms p95); with all 300 selected the panels add about 2 ms to a transaction (12 → 14 ms) and 0.3 ms to a playback frame (budget 16 ms and 4 ms added). Deferred: Inspector sections for video, 3D and animation (keyframe list, effects), adding or removing gradient stops, editing filters over several elements at once, font and letter-spacing in the header text group.
- ✅ `CF-209` — Templates and variables (S, K). Status: done. Shipped in `@canvasforge/core`: colour variables as a node-level binding next to the colour (`colorVars: { fill?, stroke? }` on shapes and paths, `{ fill? }` on text; the literal colour stays in its slot and the commands keep it equal to the default, so readers that do not know about variables still see a colour, and a binding wins over a stale literal), with the design documented on `ColorVars`; schema checks (a colour binding names a declared `color` variable with a valid default, a stroke binding needs a stroke, an image `{ var }` names a declared `image` variable, text placeholders may stay undeclared; `VARIABLE_NAME_PATTERN`, `MAX_VARIABLE_NAME_LENGTH`, `isColor`; regenerated JSON Schema); `applyTemplateVariables` substitutes colours and validates each value by type (`TemplateError` `bad_value`; placeholders are replaced only for text variables or undeclared names); with values, applied colours become plain literals and their bindings are dropped, so a document that already has values applied draws the same when a renderer, `toSVG` or the editor's SVG fallback rasterizer resolves it again; one resolution core shared by the strict path and the lenient `resolveTemplate(doc, values | null)` / memoised `createTemplateResolver` (`null` = template view: raw text, default images and colours; unchanged objects shared); `templateVariableUses`, `variableValueIssue`; commands `defineVariable`, `updateVariable` (a colour default rewrites every bound literal; coalesces per variable; type changes refused while uses conflict), `renameVariable` (every placeholder, image reference and binding in all scenes), `removeVariable` (refused with the new `CommandError` code `in_use` while used; `inline` writes the default into every use), `setVariableImage`, `bindImageVariable`, `bindColorVariable` (unbinding writes the default back as a literal), `insertPlaceholder`, one undo entry each; an image variable in use cannot go back to the `""` default; `setNodeProps` / `setNodesProps` validate `colorVars` like `parseDocument` and drop a stroke binding when the bound stroke is removed, so node edits never leave an unparseable document. `@canvasforge/renderer-pixi`: resolves variables to their defaults and re-renders when one changes; `setTemplateValues` / `templateValues` for previews; patch sync resolves through the same memoised resolver, so it equals a full sync (tested). `@canvasforge/exporter-svg`: `toSVG` honours colour variables with and without `options.variables`. `@canvasforge/interaction`: `insertText` at the caret. `@canvasforge/editor`: `setTemplatePreview(values | null)` as editor state only (never in the document or the history; the stage draws the values, a text edited inline shows its raw placeholders; renaming copies a preview value to the new name and removing keeps it, so undo and redo find the values again), `insertTemplatePlaceholder`, `setImageVariableFile`, the variable commands, `export.png` / `export.svg` `variables` (default the preview, `null` the template view, explicit values checked strictly), `export.json(variables?)` that never includes the preview, and panel models (`templateVariableRows`, `defaultVariableValue`, `variablesOfType`, `colorBinding`, `imageBinding`). `@canvasforge/svelte`: exported `<TemplatesPanel>` (standalone under `<EditorProvider>`; variables with type-specific editors: text field, `<ColorField>`, image picker with upload; undeclared names with one-click Declare; Add, Rename and Remove validated with `aria-invalid` and a linked error, Remove keeping the default when the variable is in use; Preview with values per variable; `{{name}}` inserted at the caret of the open text session, or at the end of the one selected text; colour values get an opacity field and keep their alpha when the picker changes the colour; "No image" is offered as a default only while no element uses the image variable), `<Inspector>` bindings for one selected element (Fill, Stroke and Text colour variable, Image variable, "None" option per locale; the controls that write a bound slot's literal, including fill opacity and the Stroke checkbox, are disabled with a "Bound to" note, and with a note for a selection in which any element binds the slot), `<Studio>` text toolbar with a Placeholder select and an Insert placeholder button, so placeholders are inserted at the caret from the keyboard (Alt+F10 from the text box), and its Text colour disabled outside inline editing while a selected text's fill is bound, `<Studio>` places the panel under Layers (CF-208 layout tests unchanged; the keyboard tab order now passes through it), all strings in en, ja and pt-BR (`variableTypes` record). The Studio demo's Cover scene is a template: `{{headline}}` title, the sun bound to the `accent` colour variable and a picture from the `photo` image variable. Tests: schema rejections, strict and lenient resolution, memoisation, every command with undo/redo equality, renderer pixels for defaults and previews and patch-versus-full sync, `toSVG` colour variables, editor preview state and exports, the stage drawing preview values and inline editing with raw placeholders, and the panel in a browser (editors per type, Declare, validation, rename, remove, preview, insert at the caret by pointer and by keyboard, colour alpha, Inspector bindings and locked bound controls for single and mixed selections); review follow-ups add tests for re-resolving applied colours (core, real `toSVG`, renderer pixels), node edits keeping bindings valid, and preview values across undo and redo. Deferred: colour variables on styled text runs (only the base text fill binds), binding several selected elements at once (the Inspector binds one element), uploading an image as a preview value (preview picks existing assets; upload sets the default), unbinding a slot when an API call (`setNodeProps`, `setNodesProps`, `styleTextNodes`) writes a literal into it (the write is kept but the binding wins; the Studio and Inspector controls for bound slots are disabled), and checking the names of variables in older documents against `VARIABLE_NAME_PATTERN` at parse time.

### Milestone 3 — time, video, 3D (weeks 8–11) → `0.3.0` — 4/9 done

- ✅ `CF-301` — Scene transitions, 2D shader set (M, R). Status: done. Shipped in `@canvasforge/core` (`src/transition.ts`, DOM-free): the reference maths of the seven 2D kinds as `transitionUniforms(transition, progress, widthPx, heightPx, out?)` (per-frame values: kind and direction codes, clamped progress, output size, soft edge, premultiplied fade colour, quantised glitch step and triangle intensity; no allocation with `out`, a fade colour parsed only when it changes, the 3D kinds given a crossfade's values) and `transitionPixel(uniforms, u, v, out?)` (sample positions in the outgoing frame A and incoming frame B, weights of A, B and the colour, RGB split, horizontal wrap), `mixTransitionPixel` (premultiplied `wa·A + wb·B + wc·colour`, samples outside `[0, 1)` transparent, split alpha = max of the channel samples' alphas), `transitionRamp`, `glitchRandom` (core `mulberry32` seeded from `GLITCH_SEED`, step, slice and salt, cut to 24 bits so a 32-bit shader gets the same value), `isTransition2d`, `TRANSITION_2D_KINDS`, `TRANSITION_DIRECTION_CODES` and the look constants. Looks: crossfade linear; fade_color A → colour over the first half, colour → B over the second; slide: B pushes in from the named side (`up` = top, `down` = bottom) while A moves out, `diagonal` slides B in from the top-left corner over a still A; wipe: an edge from the named side with a 3 output px smoothstep edge, `diagonal` a 45° edge from the top-left corner; zoom: A 1 → 1.5× fading out, B 1.5× → 1 fading in; iris: centred circle, round in px at any aspect, to the corners, 3 px soft edge; glitch: 12 px slices re-rolled at 12 steps (shift up to 12 % of the width with wrap, 6 px RGB split, per-slice switch at 0.5 ± 0.15), intensity 0 at both ends. Progress 0 is A and 1 is B exactly for every kind. Easing in core: `transitionEasing` (own `easing`, else `linear` for crossfade, fade_color and glitch, `ease_in_out` for slide, wipe, zoom, iris and the 3D kinds), applied by `resolveFrame` (D6 timing and totals unchanged; the animatic parity rows still pass); `EASING_PRESETS` (the schema's enum). `@canvasforge/renderer-pixi`: `TransitionQuad` (a full-frame Pixi `Mesh` with its own shader: GLSL ES 3.0 with its own `#version 300 es`, since the glitch hash needs unsigned integers, and WGSL with explicit-level sampling), one pass with a `kind` uniform over the two scene render targets drawn straight into the frame target (no filter, so no pooled input texture at any export scale), replacing the crossfade fallback; lengths in output px (CSS size), so resolution 1, 2 and a 2× extract match; premultiplied throughout; cameras unchanged; uniforms, texture references and the quad's scale are the only per-frame work; render targets are unbound from the quad before every destroy (resize, scaled extract, context restore, destroy), and the quad's geometry and shader are destroyed with the renderer; a WebGL 1 context (Pixi's fallback, which cannot compile GLSL ES 3.0) composites with additive sprites: exact crossfade and fade_color, the other 2D kinds as a crossfade; `cube3d`, `flip3d`, `door3d` stayed crossfades with a `TODO(CF-302)` until CF-302 replaced that with a perspective-projected mesh (WebGL 1 still crossfades them). `@canvasforge/editor`: re-exports `EASING_PRESETS`, `transitionEasing`, `Easing`. `@canvasforge/svelte`: Inspector scene section Easing select (kind default named, the four presets, a cubic bezier shown as a disabled "Custom curve"; an explicit easing carries over between kinds that have one), direction labels as the side B comes in from, fade colour opacity field (picking a colour keeps the alpha), scene strip shows a slide's or wipe's side as an arrow (`transitionWithArrow`) with the full name (`transitionWithDirection`) as tooltip and accessible name, en/ja/pt-BR. Studio demo: seven scenes joined by slide (right), iris, diagonal wipe (onto a mid-blue SVG scene, so the edge shows), glitch, zoom and a fade through black. `toSVG` still exports one scene and ignores transitions. Tests: core table for every kind at progress 0, 0.25, 0.5, 0.75, 1 (hand-computed, ends exact for every kind and direction, iris aspect, wipe edge width in output px, glitch seed values, steps and order independence); renderer (WebGL) every kind and direction at progress 0, 0.5 and the incoming scene against the core reference, quarter points with default easings, resolution 1 vs 2 vs 2× extract for wipe, iris and glitch (soft edge about 3 device px at 1× and 6 at 2×), transparent outgoing background, out-of-order and cold-renderer pixel hashes, D6 timing, 3D crossfade fallback (removed in CF-302), 100 transition frames with a stable managed texture count, no pooled texture after 2× and 3× extracts, no "still bound" warnings across resizes and scaled extracts, the WebGL 1 fallback; WebGPU crossfade, diagonal wipe and glitch against the reference plus a WGSL compile (skipped on a Linux runner without an adapter); Svelte easing select, every kind reachable, colour, opacity and direction fields, custom curve, strip labels (arrow, tooltip, not clipped); core test of the Studio demo's kinds and background contrast across slide, wipe and iris. Deferred: the 3D kinds (done in CF-302); per-transition parameters beyond the schema (soft edge width, zoom scale, glitch seed are constants); no goldens for the new kinds (reference comparisons instead); the shader's look on WebGL 1 (no WebGL 2) contexts, which crossfade.
- ✅ `CF-302` — 3D transitions (cube, flip, door) (M, R). Status: done. Shipped in `@canvasforge/core` (`src/transition3d.ts`, DOM-free): `transition3dGeometry(kind, progress, widthPx, heightPx, out?)` gives each face (a flat card showing a rectangle of A or B) its four camera-space corners in output px, its projected corners as output UV plus the perspective divisor `w` (the equivalent of a per-face 4×4 MVP: a renderer draws a corner at `clip * w` with `w`), back-face and edge-on culling, a shade and the draw order (back to front; faces are opaque cards that replace what is behind them, so progress 0 is A exactly even where A is transparent); no allocation with `out`. `transition3dPixel(geometry, u, v, out?)` is the inverse mapping (the camera ray through an output pixel onto each visible face, front face first: face index, frame, frame UV, shade, or `-1` = transparent) and `mixTransition3dPixel` gives the premultiplied colour; `isTransition3d`, `TRANSITION_3D_KINDS`, `TRANSITION_3D_CAMERA_DISTANCE`, `TRANSITION_3D_SHADE`, `TRANSITION_3D_MAX_FACES`. Camera: a pinhole `1.5 × max(width, height)` output px in front of the frame plane (the larger side spans about 36.9°), so the look depends only on the aspect ratio, never on resolution or export scale; a point projects with `w = (D + z) / D`, so the frame plane is undistorted and progress 0 and 1 are A and B exactly, full frame. Shade: premultiplied RGB × `1 − 0.3 · (1 − cos tilt)`, 1 for a face facing the viewer. Where no face covers the frame the output is transparent (premultiplied 0). Looks (default easing `ease_in_out`, no direction field in the schema, so each is fixed): cube3d, A and B are adjacent faces of a box as wide and as deep as the frame turning 90° about its vertical centre axis half a frame width behind the frame, A swinging away to the left and B coming in from the right (the shared edge comes towards the viewer, transparent wedges at the outer edges); flip3d, one card with A on the front and B on the back turning 180° about the frame's vertical centre line, its right edge coming towards the viewer, A before 0.5, B (not mirrored) after it, nothing at exactly 0.5 (edge-on); door3d, B still behind A, A splitting into two doors hinged on the left and right frame edges that swing open towards the viewer by 90° and leave the frame at the end. `@canvasforge/renderer-pixi`: `TransitionMesh3d` (exported with `TRANSITION_3D_GLSL`, `TRANSITION_3D_VERTEX_GLSL`, `TRANSITION_3D_WGSL`), a Pixi `Mesh` with its own shader (GLSL ES 3.0 and WGSL in the CF-301 style, explicit-level sampling), up to three textured quads (three for door, two for cube and flip; projected corners and `w` computed in JS rather than a 4×4 matrix) over the two scene render targets, drawn straight into the frame target over a transparent clear with blending off; the vertex program outputs `(clip * w, 0, w)`, so the frame UV is interpolated with true perspective (no subdivision) and matches the core inverse mapping; the fragment multiplies premultiplied RGB by the shade; hidden faces get four identical vertices. Geometry buffers are created once (12 vertices, 18 indices) with `COPY_DST` (a plain typed array gets a vertex buffer WebGPU cannot rewrite) and only rewritten and `update()`d per frame; the geometry is computed for the CSS size, so resolution 1, 2 and a 2× extract match; the mesh is unbound from the render targets before every destroy and destroyed with the renderer; after a context restore Pixi re-uploads its buffers from the same arrays; a WebGL 1 context still crossfades the 3D kinds with the CF-301 sprites (documented). The `TODO(CF-302)` crossfade on WebGL 2 and WebGPU is gone (`transitionUniforms` still gives the 3D kinds a crossfade's values, used only by that fallback). Inspector and scene strip already listed the three kinds with duration and easing and en/ja/pt-BR labels (unchanged). Studio demo: eight scenes (24 s), slide, iris, diagonal wipe and glitch, then cube3d into Transitions (was zoom), flip3d into a new Depth scene and door3d into End (was the fade through black). Tests: core per kind at progress 0, 0.25, 0.5, 0.75, 1 at 16:9 and 1:1 (exact ends, hand-computed corners for the cube at 0.25 and 0.5, the flip at 0.25 and 0.75 and the door at 0.5, inverse mapping round trip against an independent projection, culling, flip's face switch at 0.5, door halves and hinges, 1× vs 2× size invariance, no allocation with `out`); renderer (WebGL) each kind at progress 0, 0.25, 0.5, 0.75, 1 against `transition3dPixel` (pixels away from face and pattern edges, within 3/255), resolution 1 vs 2 vs a real 2× `extract`, transparent background behind the faces and a fully transparent edge-on flip, a door over a transparent outgoing scene, out-of-order and cold-renderer hashes, 100 frames with a stable texture count and no "still bound" warnings across resizes and scaled extracts, the same frame after a WebGL context loss and restore, the WebGL 1 crossfade; WebGPU each kind against the reference plus a WGSL compile (skipped on a Linux runner without an adapter). The CF-301 renderer tests' "2× extract" checks called `readPixels({ scale: 2 })`, which ignores its argument; they now decode a real `extract({ scale: 2 })` and still pass. Deferred: a direction for the 3D kinds (the schema has none); camera distance and shade strength are constants; no goldens (reference comparisons instead); the 3D look on WebGL 1 contexts, which crossfade; `toSVG` still ignores transitions.
- ✅ `CF-303` — Media pipeline: preview sync + exact decode (L, V). Status: done. Shipped in `@canvasforge/core` (`src/video.ts`, pure): `videoMediaTime(node, sceneLocalMs, assetDurationMs?, sceneDurationMs?)` maps a scene time to `{ visible, mediaMs, ended, elapsedMs, endMs }` (clip window via `isInsideClipWindow`, `trimInMs`, `trimOutMs` capped at the asset duration, `playbackRate` 0.1..10 with an invalid rate counted as 1, `loop` wrapping inside the trim span, the last frame held with `ended` after it, whole ms with the clip-local time rounded to the nearest ms like `frameToMs`, never past `duration - 1`; the frame shown is the last sample with timestamp `<= mediaMs + VIDEO_FRAME_TOLERANCE_MS` (0.5 ms), so a 30 fps WebM (whole-ms timestamps) and a 30 fps MP4 (time scale 30, fractional ms) both show source frame k at project frame k), `MIN_VIDEO_PLAYBACK_RATE` / `MAX_VIDEO_PLAYBACK_RATE`, and the `addVideo` command (asset + node in one step, `add-video`, shared with `addImage`); schema unchanged, so old documents load as before. `@canvasforge/renderer-pixi`: the `VideoFrameProvider` contract (`mode`, `prepare(requests, doc)`, `frame(nodeId)`, `whenReady`; `VideoFrameRequest` carries node, asset, scene, scene time, media time and `held` (the incoming scene of a transition, a still frame); `VideoFrame` a provider-owned `<video>`, canvas or `ImageBitmap` with a `version`), `setVideoProvider` / `videoProvider`; video nodes draw as a sprite (Pixi `ImageSource`, re-uploaded only when the version or size changes; crop like an image with fit `fill`, opacity, filters, masks, transitions with the incoming scene at time 0) over the placeholder, which stays when there is no provider or frame; exact mode is awaited by `renderAt`, `renderScene`, `extract` and `whenReady`; textures of nodes no longer drawn are released before `prepare` (`stats().videoTextures`); `createNodeRasterizer({ video })` attaches a pipeline to its internal renderer; `AssetLoader.loadBlob?` lets a loader hand over a `Blob` instead of bytes. The renderer never imports the video package or mediabunny. New package `@canvasforge/video` (mediabunny, MPL-2.0, a peer dependency `^1.61.0` that accepts the host's 1.61.4, plus a dev dependency for tests; the graph row's `peers` makes `check:deps` reject it in `dependencies`): `createMediaPipeline({ renderer, assets, clock?, mode?, maxDecoders?, maxDriftMs?, maxAssetBytes?, onWarning? })` (attaches itself; `setMode`, `getErrors`, `stats`, `previewElement`, `destroy`), `probeVideo` (size, duration, audio, codec, MIME, `canDecode`; `VideoProbeError`), `VideoDecodeSession`. Exact mode: decode lanes of a mediabunny `Input` + `VideoSampleSink` each; the sample of the frame rule is drawn into a canvas per node and its `VideoFrame` closed at once (at most one open look-ahead per decoder between calls, also when a decode fails mid-step); forward requests step the running `samples()` iterator (each frame decoded once), a backward request or a key frame between the look-ahead and the target restarts it at the target, so out-of-order requests give the in-order pixels; a time inside the shown frame decodes nothing. Several nodes of one asset: a node whose time falls in the frame another node holds copies that canvas, and nodes at different times each get their own lane (matched to the lane at or before their time), so duplicates and picture-in-picture step forward instead of restarting from the key frame every frame. At most 2 live decoders in the whole page, shared by every pipeline (the stage and an SVG export's rasterizer together), LRU, idle lanes evicted first; switching to preview closes a pipeline's decoders; decodes of all pipelines serialised on one chain and grouped by asset. Asset bytes reach mediabunny as a `Blob` without extra copies (`loadBlob` when the loader has it; assets over `maxAssetBytes`, 1 GiB by default, draw the placeholder with a warning). Preview mode: one muted, `playsInline` `<video>` per drawn node from an object URL (released with the URL when the node leaves), playing at node rate × clock rate and re-seeked beyond 80 ms of drift, paused and seeked exactly when the clock is paused, the node ended or the request is `held`; while an element seeks, `frame` returns it with its previous version, so the renderer keeps the last uploaded texture (no placeholder flash, no texture rebuild). Missing, unreadable, non-video and undecodable assets draw the placeholder with one warning per asset; `destroy` releases elements, decoders, frames and URLs. Nothing reads the wall clock (`packages/video/src` is in the determinism scope). `@canvasforge/editor`: `media` option (default `() => import('@canvasforge/video')`, loaded only when the document has a video asset or on `insertVideo`; `false` turns video off) and `videoLimits` (read back as `editor.videoLimits`); mediabunny is an optional peer of the editor; `editor.media`; preview mode while playing, exact mode when paused, scrubbing and in `export.png`; `export.svg` rasterises video nodes through the rasterizer's `video` hook; `insertVideo(file)` (WebM/MP4, `MAX_VIDEO_BYTES` 200 MiB, `MAX_VIDEO_DURATION_MS` 5 min, both overridable; probed with mediabunny; asset `vid-<sha256>` with a session `blob:` src whose `File` the pipeline reads directly (`loadBlob`, never copied into memory); node from `createVideoElement`; one undo step; error codes `unsupported`, `too_large`, `too_long`, `decode`); inspector fields `trimInMs`, `trimOutMs` (0 = to the end), `playbackRate`, `loop`, `muted`. `@canvasforge/svelte`: Elements panel Video button (`accept="video/webm,video/mp4"`, status messages per error code; the limits shown and reported come from `editor.videoLimits` through `{maxMb}` / `{maxMinutes}` placeholders) and a minimal Inspector Video section (trim in/out, speed, loop, muted; one undo step per edit; the "0 plays to the end" note is the Trim out field's `aria-describedby`), en/ja/pt-BR. Studio demo: the Timeline scene plays `demo-video.webm`, a synthetic 3 s, 480×270 VP9 clip (moving shapes, a seven-segment frame counter, about 147 KB) generated by `scripts/gen-demo-video.ts` (Playwright Chromium + WebCodecs + mediabunny, no third-party footage); the Studio build puts `@canvasforge/video` and mediabunny in a lazily loaded chunk. Tests: core `videoMediaTime` table (including every project frame of a 30 fps document against WebM and MP4 timestamps) and `addVideo`; video (headless Chromium, clips encoded in the test as VP9 or VP8 WebM with flat-colour frames, the codec asserted, not skipped) exact frames on and between boundaries and past the end, out-of-order equals in-order, forward stepping with one seek and each frame decoded once, two nodes of one asset at the same time and 500 ms apart (at most one seek per node), 30 fps WebM and VP9-in-MP4 clips frame by frame, the 2-decoder LRU and the page-wide cap across two pipelines, decoders closed in preview, frames closed (also on a decode error while stepping, with a fake sink), loader bytes not copied, `loadBlob` preferred and `maxAssetBytes`, missing / junk / image / unsupported-codec assets as placeholder with one warning, destroy; preview elements (one per node, muted and inline, rate, re-seek only beyond 80 ms, paused seek, held requests stay paused, the last frame kept while seeking, released when leaving), and with a real renderer (including `held` set for the incoming scene of a transition only) frame colour on both halves, crop, opacity, a crossfade, a `<video>` frame in preview mode and the placeholder without a provider; editor (lazy loading, `insertVideo` as one undo step, limits and error codes, exact frames while scrubbing and in a PNG export, inspector edits); Svelte (Video button, Inspector Video section, host limits in the hint and errors, the Trim out description); `check:deps` peer-only rule; the demo clip's size and codec. Deferred: audio (shipped in CF-304: preview `<video>` elements stay muted and the Web Audio graph plays `volume`, fades and unmuted video sound); browser video export (CF-305); preview drift is corrected when the renderer draws (no timer of its own); `blob:` sources of inserted videos last only for the session (hosts upload and replace `src`); MP4 with H.264 / HEVC depends on the browser's proprietary decoders (CI decodes WebM and VP9-in-MP4 only); the SVG export's video rasterisation has no test of its own; no goldens (colour checks instead).
- ✅ `CF-304` — Audio graph, fades, document audio tracks (M, V). Status: done. Shipped in `@canvasforge/core` (`src/audio.ts`, pure): `resolveAudioSchedule(doc, assetDurations?)` lists `AudioEvent`s (`id`, `source` node or track clip, `assetId`, document `startMs` / `endMs`, `mediaStartMs`, `playbackRate`, `gain`) sorted by start then document order, from audio nodes, video nodes that are not `muted` and whose asset has `hasAudio: true`, and `doc.audioTracks` clips; hidden nodes, hidden groups, hidden layers and guide layers are silent; a node sounds inside its scene and its own and every ancestor group's clip window, starting at its own clip start; media time follows `videoMediaTime` (`trimInMs + floor(elapsed × rate)`, `trimOutMs` capped at the asset end); a non-looping source is silent after its trimmed span, a looping one is split into passes (`id`, `id#1`, …) that wrap at a whole ms; track clips are cut at the asset end and the document end; transitions (D6): the outgoing scene's audio plays to that scene's end over the transition, the incoming scene's audio starts at its own scene start; `audioGainAt` (volume, keyframable, clamped to 0..`MAX_AUDIO_VOLUME` 4, × linear fades over the whole sounding span, each at most half of it) and `audioGainPoints` (breakpoints for Web Audio ramps: edges, fade ends, keyframes, and where the curve is not linear `AUDIO_GAIN_STEP_MS` 20 ms steps halved until the lines are within `AUDIO_GAIN_TOLERANCE` (0.002) × the event's largest volume, for any keyframe spacing and easing), `audioAssetIds`, `assetHasAudio`; audio nodes have no bounds (`nodeBounds` returns `null`, and the interaction layer gives them no box), so they get no stage outline, handles, snap target or hit area and never stretch a selection or group box; commands `addAudio` (`add-audio`, shared with `addImage` / `addVideo`), `addAudioTrack`, `removeAudioTrack`, `renameAudioTrack` (coalescing), `addAudioClip`, `updateAudioClip` (coalescing per clip), `removeAudioClip`, each validated (schema, the asset exists and sounds, the clip fits inside the asset) and one undo step; `audioClipIssues`, `audioTrackFieldIssues`; schema unchanged (volume 0..4), so old documents stay valid. `@canvasforge/video`: `AudioDecodeCache` (mediabunny `AudioBufferSink` into an `AudioBuffer` converted once to the rate that plays it, `DEFAULT_AUDIO_SAMPLE_RATE` 48 kHz by default, by a Kaiser-windowed sinc filter (`resampleChannels`: within 0.1 dB to 15 kHz and 0.5 dB at 18 kHz for 44.1 kHz → 48 kHz, no aliasing when downsampling) instead of Web Audio's linear interpolation; buffers keyed by asset and rate, shared in-flight decodes, one decode at a time; a cap of `DEFAULT_AUDIO_CACHE_BYTES` 512 MiB of decoded samples that evicts unretained buffers least recently used first and never the ones an owner retains (`retain`: the player retains the document's audio, a mix the audio it mixes), a buffer that does not fit beside them silent with a warning until the retained set changes, encoded assets over `MAX_AUDIO_ASSET_BYTES` 200 MiB refused, missing / undecodable / over-cap assets silent with one warning per asset, `stats`, `clear`, `destroy`); `renderAudioMix(doc, { startMs, durationMs, sampleRate 48000, channels 2, cache?, assets?, assetDurations?, signal?, onWarning? })` schedules the events into an `OfflineAudioContext` (same samples every run; an abort rejects at once with an `AbortError`, also during a decode or the render); `createAudioPlayer({ assets, cache?, createContext?, sampleRate?, volume?, muted?, maxDriftMs?, horizonMs?, onWarning? })`: no `AudioContext` until something is audible while playing (then created at 48 kHz and resumed inside the play call; a failed creation warns once and is retried only on the next play), sources through per-event gain automation and a master gain (`setVolume` 0..4, `setMuted` with a 15 ms ramp), scheduled `AUDIO_HORIZON_MS` (10 s) ahead and topped up, rescheduled at once on a jump over `AUDIO_JUMP_MS` (250 ms), a rate change, a document change that changes what is heard (edits elsewhere keep the sources playing) or the context leaving `suspended`, and after a drift over `AUDIO_MAX_DRIFT_MS` (30 ms) on two ticks; every cut fades over `AUDIO_DECLICK_S` (10 ms: stopped sources ramp to silence before they stop, sources started inside an event ramp up), so pause, seek and reschedule do not click; assets preloaded only when the document's set of assets changes; silent while paused, in exact mode and while exporting; late decodes join at the current time; `destroy` stops every source and closes the context; `probeAudio` (`AudioProbeError` `unsupported`, `no_audio`, `decode`); preview `<video>` elements stay muted; no `Date.now` / `performance.now`. `@canvasforge/editor`: `audio` option (default `true`) and `editor.audio` (`enabled`, `volume`, `muted`, `setVolume`, `setMuted`, `player`); the media module now loads for documents with an audio asset or track clip as well as video (audio only when `audio` is on); `play()` creates and resumes the `AudioContext` inside its gesture while the media module is still loading and the player adopts it; the player is updated on tick, store change, seek, play (inside the gesture) and pause; `insertAudio(file, { as: 'node' | 'track', startMs?, maxBytes?, maxDurationMs?, name? })` (WAV, MP3, Ogg, WebM, M4A by MIME type or extension, also `.webm` / `.ogg` / `.m4a` files the browser types `video/*`, `AUDIO_ACCEPT`; `MAX_AUDIO_BYTES` 50 MiB and `MAX_AUDIO_DURATION_MS` 20 min, `audioLimits`, read back as `editor.audioLimits`; asset `aud-<sha256 prefix>` with a session `blob:` src; one undo step, `add-audio` or `add-audio-track`; error codes `unsupported`, `too_large`, `too_long`, `decode`); `insertVideo` now leaves a video with an audio track unmuted; the six audio track / clip commands on `editor.commands`; inspector fields `volume` (keyframable), `fadeInMs`, `fadeOutMs`, and trims on audio nodes; `resolveAudioSchedule`, `audioGainAt` and the audio types re-exported. `@canvasforge/svelte`: Elements panel Audio button (limits in the description and errors through `{maxMb}` / `{maxMinutes}`, or `{maxSeconds}` for a limit under a minute, per-code status messages), Inspector Audio section (an audio-only selection shows only name, shown, lock and this section) (trim in / out with the "0 plays to the end" description, volume in %, fade in, fade out; one undo step per edit) and volume / fade fields in the Video section, audio and video icons in Layers; en, ja, pt-BR. Studio demo: `demo-audio.webm`, a quiet 24 s synthetic pad (four soft chords, slow raised-cosine attacks and releases, peak about -15 dBFS, Opus in WebM, about 155 KB) generated by `scripts/gen-demo-audio.ts` (Playwright Chromium + WebCodecs + mediabunny; the script re-decodes and checks size, peak, clicks and silent ends), plays across the whole demo as the document track `Music` (volume 0.8, 2 s fade-in, 3 s fade-out); the demo video stays silent. Tests: core schedule rules (sources, hidden and guide layers, clip and group windows, trims, rate, loop passes, transitions against `resolveFrame`, track clip cuts, fades and keyframed gain, gain points) and every command with undo; video (headless Chromium, PCM WAV written in the test and Opus WebM encoded in it, codec asserted) decode and probe, offline mix envelopes, trims, windows, rate 2, overlap sums, ranges, determinism, muted vs unmuted video, undecodable silence with one warning, abort (also mid-decode), cache LRU cap, one decode at a time and retained buffers, rate conversion (44.1 kHz treble in a 48 kHz mix, 96 kHz without aliasing); the player with a fake context (scheduling, drift and jump thresholds, seek, pause, rate, horizon, document change, edits that keep playing, fades at every cut, a capped cache without re-decodes, one warning without a context, the context rate, autoplay suspension, late decode, volume, destroy) and a real `AudioContext` smoke test; editor (node: lazy loading (none for audio with `audio: false`), the gesture context, accepted files and commands; browser: `insertAudio` as node and track, limits, error codes, a real context on play closed by `destroy`); Svelte (Audio button, limits incl. seconds, Inspector Audio section and the hidden visual sections, Video volume and fades); interaction (no box or hit for audio nodes); core `nodeBounds` of audio; the demo's track, fades, silent video and the file's size and codec. Deferred: audio in exported video (CF-305 uses `renderAudioMix`); a timeline UI for document tracks and a Studio volume / mute control (CF-306; the editor API exists); waveform drawing; sample-rate conversion runs on the main thread in slices (about 0.5 to 1 s per minute of stereo; a worker is a later improvement); `blob:` sources of inserted audio last only for the session; M4A (AAC) depends on the browser's own decoder (CI uses WAV and Opus only); no audio goldens (envelope and RMS checks instead).
- ⬜ `CF-305` — `exportVideo` MP4/WebM with loudness normalisation (L, V).
- ⬜ `CF-306` — Timeline UI: tracks, clip windows, keyframe editing, easing editor (L, E).
- ⬜ `CF-307` — Effects presets + procedural nodes (M, R).
- ⬜ `CF-308` — 3D bridge: primitives, glTF/OBJ, environment, deterministic animation, disposal (L, R).
- ⬜ `CF-309` — Camera rect + virtual camera UI (S, E).

### Milestone 4 — output and server (weeks 12–14) → `0.4.0` — 0/7 done

- ⬜ `CF-401` — HyperFrames mode 1 exporter + runtime bundle + determinism guard (L, K).
- ⬜ `CF-402` — HyperFrames mode 2 exporter (L, K).
- ⬜ `CF-403` — PDF exporter (M, K).
- ⬜ `CF-404` — `renderBundle` pipeline + HTTP server + Dockerfile (L, I).
- ⬜ `CF-405` — Bundle security tests and limits (M, I).
- ⬜ `CF-406` — `apps/render-worker`: DO state machine, signature, R2 streaming (L, I).
- ⬜ `CF-407` — Parity suite: 20 golden scenes, Docker baselines, SSIM gate (L, I).

### Milestone 5 — product and release (weeks 15–16) → `1.0.0` — 0/6 done, 1 in progress

- ⬜ `CF-501` — Storyboard helpers + Board/Ekonte/Animatic components (M, E).
- ⬜ `CF-502` — React bindings + minimal example (M, E).
- 🟡 `CF-503` — `apps/studio` showcase project, Pages deploy, the host app links (M, E). Progress: `apps/studio` demo with the AI Maker Lab link exists; showcase project and Pages deploy pending.
- ⬜ `CF-504` — Docs: API reference (typedoc), guides, Konva/Fabric migration notes, self-hosting the render server (M, K).
- ⬜ `CF-505` — Stress and KPI benches, fixes (M, R/I).
- ⬜ `CF-506` — 1.0 release via Changesets (S, I; owner approves publish).

Critical path: `CF-101 → 105 → 303 → 305 → 401 → 404 → 406`.

---

## 5. Definition of done

Library `1.0.0`:

- [ ] All packages build strict, ESM, typed; dependency-graph rule passes; tree-shaking verified (`core` import does not pull Pixi).
- [ ] RF-01…RF-15 each have at least one automated test named after the requirement id.
- [ ] RNF-01 measured on two reference machines and recorded; RNF-02 parity suite ≥ 0.99; RNF-03 determinism guard + out-of-order seek test; RNF-04 graph rule; RNF-05 malicious-bundle tests + `enableInternet: false`.
- [ ] `hyperframes lint` clean and `hyperframes render` succeeds on every exported fixture (both modes).
- [ ] 3D: glTF/GLB/OBJ render with 2D and video, clean disposal, deterministic export.
- [ ] React minimal example ≤ 80 lines; Studio example live on Pages with the AI Maker Lab link.
- [ ] README, docs, `THIRD_PARTY_NOTICES.md`, `SECURITY.md` complete; packages published with provenance.

---

## 6. Verification recipes

Library, local:

```sh
bun install && bun run build && bun run test           # unit + browser
bun run --filter @canvasforge/studio dev               # exercise the showcase by hand
bun run test:parity                                    # Docker: server render vs goldens
npx hyperframes@0.9.107 lint fixtures/exports/showcase-mode1
docker build -t cf-render packages/render-server && docker run --rm -p 8080:8080 -e TOKEN=dev cf-render
```

---

## 7. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Software WebGL in the container is slow (filters, PBR) | Long renders, cost | S4 measures it; limits at 1080p30 / 180 s; per-second budget in quota; GCP Cloud Run with GPU as the documented fallback behind the same job API |
| HyperFrames 0.9.x changes often | Export or server breaks | Exact pin; exporter isolates the contract; lint + render in CI on every bump |
| Chrome headless shell lacks H.264 decode | Video nodes blank on server | Transcode step is in the pipeline from day one (S3 only tells us whether it can be skipped) |
| Text metrics differ between targets (S5: Linux headless Chromium rounds advances to whole pixels, macOS does not, so line breaks differ at 24-36 px) | Line breaks move between a Mac preview and a Linux server render | Single layout module (D7); server uses the same font files from the bundle; system-font fallback is an error in export; before CF-404, carry the client layout in the bundle or measure with the OpenType measurer on every target (see docs/spikes/s5-text-parity.md) |
| mediabunny version skew with the host app's pin | Two copies or type clashes | Peer range includes 1.61.x; bump the host app in a dedicated PR with Seat Time export specs |
| IndexedDB quota with video assets | Silent save failure | Size caps, visible quota error, `navigator.storage.estimate()` warning at 80 % |
| New DO class or `versions upload` breakage | Blocks the host app production deploys | Render Worker is a separate Worker; the host app only gains an R2 binding and env vars |
| Scope (full PRD) vs. time | Slip | Milestones each ship a usable pre-release; the host app value (Design mode, browser MP4) lands at milestone 3–4 before server work finishes |
| Name collision noise (`canvas-forge` on npm) | Discoverability | Scoped packages only; repo description and README state the scope |
