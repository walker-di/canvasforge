# @canvasforge/video

The media pipeline of CanvasForge (CF-303): it supplies the frames of `video` nodes to a [`@canvasforge/renderer-pixi`](../renderer-pixi/README.md) renderer. Decoding uses [mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0) over WebCodecs. The editor loads this package with a dynamic `import()` only when a document has a video, so hosts without video never download it or mediabunny.

mediabunny is a **peer dependency** (`^1.61.0`): the host installs it (`bun add mediabunny`), so a host that already pins it (for example at 1.61.4) ships one copy.

```ts
import { createRenderer } from '@canvasforge/renderer-pixi';
import { createMediaPipeline } from '@canvasforge/video';

const renderer = await createRenderer({ width: 1280, height: 720, assets });
const media = createMediaPipeline({ renderer, assets, clock }); // attaches itself (renderer.setVideoProvider)
media.setMode('preview'); // while playing
media.setMode('exact'); // paused, scrubbing, exporting (the default)
await renderer.renderAt(1234); // in exact mode this waits for the decoded frames
media.destroy(); // detaches and releases every element, decoder, frame and object URL
```

## Provider contract

renderer-pixi defines `VideoFrameProvider` and never imports this package or mediabunny. On each frame the renderer lists the video nodes it draws (`VideoFrameRequest`: node, asset, scene, scene-local time and the media time from core `videoMediaTime`, which applies the clip window, `trimInMs` / `trimOutMs`, `playbackRate` and `loop`) and calls `prepare(requests, doc)`. In exact mode it awaits the promise, so `renderAt`, `renderScene`, `extract` and `whenReady` resolve with exact frames. Then `frame(nodeId)` gives a `VideoFrame` (`resource`: a `<video>` element or a canvas the provider owns, its size and a `version` that changes when the pixels do), which the renderer uploads into a sprite (crop, opacity, filters, masks and transitions as for images). Without a frame, the node draws the placeholder. Nodes left out of a request are released.

## Modes

- **Exact** (default): assets are opened with mediabunny (`Input` + `VideoSampleSink`) from a `Blob` of their bytes (the loader's `loadBlob` when it has one, so an inserted `File` is never read into memory; assets over `maxAssetBytes`, 1 GiB by default, draw the placeholder). The frame shown at a media time is the last sample whose timestamp is at or before `mediaMs + 0.5 ms` (core `VIDEO_FRAME_TOLERANCE_MS`: document times are whole ms, while an MP4 at time scale 30 puts frames at 33.333 ms; the first sample before the first timestamp; the last after the end). The sample is drawn into a canvas per node and its `VideoFrame` is closed at once, so between calls at most one look-ahead frame per decoder stays open. **Decoder strategy** (`VideoDecodeSession`): a forward `samples()` iterator plus that one look-ahead sample. A later time steps the running decoder, decoding each frame once. An earlier time, or a key frame after the look-ahead and at or before the target, restarts the iterator at the target (mediabunny seeks to the key frame before it). Out-of-order requests therefore give the same pixels as in-order ones. A time inside the frame already shown decodes nothing. **Several nodes of one asset** (a duplicate, a reflection, picture-in-picture): a node whose time falls in the frame another node already holds copies that node's canvas; nodes at different times get a decoder each (a *lane*, matched to the lane at or before the time), so each one steps forward instead of restarting from the key frame every frame. At most **2** decoders are live in the whole page, shared by every pipeline (the editor's stage and an SVG export's rasterizer together; `maxDecoders` lowers a pipeline's own share), least recently used and idle ones closed first; `setMode('preview')` closes a pipeline's decoders. Decodes of every pipeline run one at a time, and requests of one asset are decoded together. A decode error closes every frame the decoder held.
- **Preview** (playback): one muted, `playsInline` `<video>` element per drawn node (never attached to the page), from an object URL of the asset bytes. While the clock plays it plays at `playbackRate × clock.rate` and is re-seeked when it drifts more than 80 ms (`maxDriftMs`) from the clock. When the clock is paused, the node has ended or the request is `held` (the incoming scene of a transition, frozen at its start), it is paused and seeked to the exact time. The renderer draws whatever the element shows (until it has data, the last exact frame); while the element seeks after a re-seek or a loop wrap, `frame()` returns it with its previous version, so the renderer keeps the texture it uploaded last. Elements and URLs are released when their node leaves the drawn set. Audio is CF-304: elements stay muted.

Errors (missing asset, unreadable bytes, not a video, a codec this browser cannot decode, a decode failure) draw the placeholder, with one warning per asset (`onWarning`, default `console.warn` prefixed `[canvasforge/video]`) and an entry in `getErrors()`. `stats()` reports live decoders (and their assets, LRU order; `pageDecoders` for every pipeline), decoded samples, decoder seeks, open frames, preview elements, preview seeks and object URLs.

`probeVideo(file)` reads a file's display size, duration, audio track, codec, MIME type and whether this browser decodes it, without decoding (`VideoProbeError` codes `unsupported`, `no_video`, `decode`).

## Codecs

WebM with VP8 or VP9 decodes in every Chromium, including Playwright's (Linux CI has no proprietary codecs, so the tests encode VP9, or VP8). MP4 needs the browser's own H.264 / HEVC / AV1 decoder.

## Tests

`bunx vitest run --project video` (headless Chromium). Every clip is encoded in the test with WebCodecs + mediabunny (`test/media.ts`, flat-colour frames, so a frame is identified by a pixel). The tests cover exact frames on and between frame boundaries, out-of-order equals in-order, forward stepping without re-decoding (decode and seek counters), two nodes of one asset at the same and at different times, 30 fps WebM and VP9-in-MP4 clips frame by frame, the 2-decoder LRU cap within and across pipelines, closed frames (also after a decode error, `test/decoder.test.ts`), uncopied bytes and `loadBlob`, missing / junk / unsupported media (placeholder, one warning), `destroy`, preview elements (one per node, re-seek beyond 80 ms, pause and seek, held requests, the last frame kept while seeking, release), and, with a real renderer, frame colour, crop, opacity, a crossfade and the placeholder without a provider.
