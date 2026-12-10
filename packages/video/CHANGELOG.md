# @canvasforge/video

## 0.1.1

### Patch Changes

- Updated dependencies [5a499c6]
  - @canvasforge/core@0.3.0
  - @canvasforge/renderer-pixi@0.3.0

## 0.1.0

### Minor Changes

- 2a541b4: CF-303: media pipeline. New package `@canvasforge/video` (mediabunny `^1.61.0` is a peer dependency the host installs): `createMediaPipeline` supplies video frames to a renderer-pixi renderer (`VideoFrameProvider`). Preview mode keeps one muted, inline `<video>` element per drawn node within 80 ms of the clock (released when the node leaves); exact mode decodes with mediabunny `VideoSampleSink` (frames copied to a canvas and closed at once, forward stepping reuses the running decoder, also for several nodes of one asset, at most 2 live decoders in the page shared by every pipeline, least recently used closed first; the frame shown is the last sample at or before the media time plus 0.5 ms, so 30 fps MP4 timestamps match whole-ms document times), so out-of-order requests give the same frames as in-order ones. Missing, unreadable or undecodable media draw the placeholder with one warning per asset; `destroy()` releases everything. `probeVideo` reads size, duration, tracks and codec support. Core adds `videoMediaTime` (trim, rate, loop and clip window to a media time, the scene time rounded to the nearest ms), `VIDEO_FRAME_TOLERANCE_MS` and the `addVideo` command (`add-video`). renderer-pixi draws video nodes as sprites (crop, opacity, filters, masks, transitions), adds `setVideoProvider` / `videoProvider` (requests of a transition's incoming scene are `held`), the optional `AssetLoader.loadBlob`, awaits exact frames in `renderAt`, `renderScene`, `extract` and `whenReady`, and `createNodeRasterizer` takes a `video` hook. The editor loads `@canvasforge/video` lazily (`media` option; only documents with video load it or mediabunny), switches to preview mode while playing and exact mode when paused, scrubbing or exporting, and adds `insertVideo` (WebM/MP4, 200 MB and 5 minutes by default, `videoLimits`, read back as `editor.videoLimits`; inserted files are read from disk, not copied into memory) plus the inspector's `trimInMs`, `trimOutMs`, `playbackRate`, `loop` and `muted` fields. Svelte adds a Video button to the Elements panel and a Video section to the Inspector (en, ja, pt-BR).
- 0c9a6c4: CF-304: audio graph, fades and document audio tracks. Core adds `resolveAudioSchedule(doc, assetDurations?)`, a pure list of sounding events (audio nodes, unmuted video nodes whose asset has `hasAudio`, and document track clips; hidden nodes, groups, layers and guide layers are silent; a node sounds inside its scene and every group clip window, from its own clip start; trims, `playbackRate` and looping follow `videoMediaTime`; looping sources are split into passes; fades over the sounding span, at most half of it each), `audioGainAt` and `audioGainPoints` (volume keyframes × fades, as breakpoints for Web Audio automation, within `AUDIO_GAIN_TOLERANCE` of the curve for any easing), `MAX_AUDIO_VOLUME` (4; the schema ranges are unchanged, so old documents stay valid), and the commands `addAudio` (`add-audio`), `addAudioTrack`, `removeAudioTrack`, `renameAudioTrack`, `addAudioClip`, `updateAudioClip` and `removeAudioClip`, each validated and one undo step. Audio nodes have no bounds (`nodeBounds` returns `null`), so they get no stage box or handles. `@canvasforge/video` adds `AudioDecodeCache` (mediabunny decode to an `AudioBuffer` converted to the playing rate, 48 kHz by default, with a band-limited sinc filter (`resampleChannels`); one decode at a time; a byte cap, 512 MiB by default, that evicts unretained buffers first and never the ones the player or a mix retains; one warning per undecodable asset), `renderAudioMix` (a deterministic `OfflineAudioContext` mix of a document range; an abort rejects at once, also mid-decode), `createAudioPlayer` (preview playback: lazy `AudioContext` created on play, master volume and mute, sources scheduled 10 s ahead and rescheduled on seek, rate change, a document change that changes the sound, a jump over 250 ms or a drift over 30 ms on two ticks, with 10 ms fades at every cut so nothing clicks; one warning when no context can be created; silent while paused, in exact mode and while exporting; `destroy` closes the context) and `probeAudio`; preview `<video>` elements stay muted. The editor adds the `audio` option (and `editor.audio`: `volume`, `muted`, `setVolume`, `setMuted`, `player`), loads the media module only for documents with video, or audio when sound is on, creates and resumes the `AudioContext` inside the play gesture while that module still loads, adds `insertAudio` (WAV, MP3, Ogg, WebM, M4A, also `.webm` files the browser types `video/webm`; 50 MB and 20 minutes by default, `audioLimits`; as a node or a document track; error codes `unsupported`, `too_large`, `too_long`, `decode`), the audio track commands, and inspector fields `volume`, `fadeInMs` and `fadeOutMs`. Svelte adds an Audio button to the Elements panel (limits under a minute read in seconds), an Audio section to the Inspector (an audio-only selection hides the visual sections), volume and fade fields to its Video section, and audio and video icons in Layers (en, ja, pt-BR).
- d3e5f34: CF-305: video export to MP4 and WebM with loudness normalisation. `@canvasforge/video` adds `exportVideo(doc, { renderer, assets, format, fps?, width?, height?, videoBitrate?, audioBitrate?, audio?, loudness?, signal?, onProgress?, target?, ... })`: the media pipeline is held in exact mode and the clock in manual mode (both restored afterwards, also on error and abort), frame `k` is `renderer.renderAt(frameToMs(k))` copied onto an opaque background and encoded through mediabunny with awaited back-pressure; the sound is the whole-document `renderAudioMix` at 48 kHz brought to -14 LUFS (ITU-R BS.1770-4 integrated loudness with gating, one gain capped by a -1 dBTP true-peak ceiling, silence left alone; `loudness: false` keeps the mix level), with the AAC encoder's priming delay measured and compensated so sound stays in sync. MP4 prefers H.264, then HEVC, VP9 and AV1, with AAC or Opus; WebM VP9, VP8 or AV1 with Opus. Limits: 3840 x 2160, 60 fps, 20 minutes; odd sizes are rounded down to even. `planExport` checks every option (also whole-number bitrates and loudness) without allocating anything and reports `needsTarget` for estimates over 1.5 GB, which need a `WritableStream` target (positioned writes, for example a File System Access stream); with a target the file is always streamed there and the export resolves `null`, closing the stream only after a complete file and aborting it on any rejection, so a cancelled export never commits a partial file. In-memory exports are written into pages and stop with `too_large` once their encoded bytes pass the limit. A failed encoder delay probe is not cached and is reported through `onWarning`. The K-weighting filters are the BS.1770-4 48 kHz tables, carried to other rates by inverting the bilinear transform (`analogSection`, `digitalSection`). Also `planExport`, `canExport`, `estimateExportBytes`, `renderExportAudio`, `measureAudioEncoderDelay`, `measureLoudness`, `normalizeLoudness`, `kWeightingFilters`, `VideoExportError` and the limit and codec constants. The editor adds `export.video(opts)` (a snapshot of the document drawn by a renderer of its own, playback held, `EditorState.exportingVideo`, one export at a time), `export.planVideo(opts)`, `export.canVideo(format)` and `export.videoAvailable`, loading the media module lazily; options are checked before the export renderer is created, and `destroy()` aborts a running export. Svelte adds `<ExportVideo>` and an Export video button in the Studio header: a dialog with the format choice (with the reason a format is unavailable), progress, Cancel and the download, a save-picker stream for videos too large for memory, and an abort on unmount (en, ja, pt-BR).

### Patch Changes

- aa150a8: CF-504: API reference and guides.
  
  - TSDoc for the public document types and constants of `@canvasforge/core` (`CFDocument`, `Scene`, `Layer`, every node type, `Animatable`, `Keyframe`, `Easing`, `Paint`, `Stroke`, `Filter`, `NodeTransform`, the schema limits, `ParseResult`, `ResolvedFrame`, the samplers and clock methods, …), and links in comments that pointed at symbols the packages do not export turned into code spans, so the typedoc reference builds without warnings.
  - `@canvasforge/editor` exports the `PropertyChange` type (the input of `animatableEdits`).
  - `@canvasforge/svelte` exports the `NestedKey` type (the message groups `resolveMessages` merges key by key).
  - `@canvasforge/video` exports `MAX_PIPELINE_ASSET_BYTES` (the 1 GiB default of the media pipeline's `maxAssetBytes`).
  
  No runtime behaviour changes.
- 8bdd3ef: CF-506: ready to publish. Every package ships its MIT `LICENSE`, its README, its `CHANGELOG.md`, `dist/` and the `src/` its source maps and declaration maps point to (no tests); declares `homepage`, `bugs`, `keywords`, `engines.node` (`>=22`) and `publishConfig` (`access: public`, `provenance: true`); and depends on other CanvasForge packages with a caret range of the version it was released with (it was an exact pin). `@canvasforge/exporter-hyperframes` leaves out the bare runtime bundles nothing imports and ships the licence texts of the code its runtime modules bundle as `dist/runtime/LICENSES-2d.txt` and `LICENSES-3d.txt`. `@canvasforge/svelte` no longer runs `svelte-package` on `prepack`; the release builds it first. `@canvasforge/exporter-svg`, `@canvasforge/exporter-pdf` and `@canvasforge/render-server` are no longer held back from releases.
- Updated dependencies [61ac78b]
- Updated dependencies [da75844]
- Updated dependencies [402d5a8]
- Updated dependencies [63a9c9c]
- Updated dependencies [0aeec69]
- Updated dependencies [45b2a9c]
- Updated dependencies [1a87dd8]
- Updated dependencies [83822c8]
- Updated dependencies [94e5f04]
- Updated dependencies [d3c0cb0]
- Updated dependencies [203bc1f]
- Updated dependencies [2a541b4]
- Updated dependencies [0c9a6c4]
- Updated dependencies [8ee110c]
- Updated dependencies [2d85869]
- Updated dependencies [3f4a030]
- Updated dependencies [7ea6c91]
- Updated dependencies [a687847]
- Updated dependencies [e6373c7]
- Updated dependencies [eb67077]
- Updated dependencies [d690a96]
- Updated dependencies [909cbf4]
- Updated dependencies [aa150a8]
- Updated dependencies [8bdd3ef]
- Updated dependencies [3a4fe7b]
- Updated dependencies [2a5eb08]
  - @canvasforge/core@0.2.0
  - @canvasforge/renderer-pixi@0.2.0
