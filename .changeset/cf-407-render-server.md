---
'@canvasforge/render-server': patch
---

CF-407: the parity suite (`tests/parity`, `.github/workflows/parity.yml`) draws 20 golden scenes with `renderBundle` (PNG stills and one MP4) and with renderer-pixi in Chromium, and gates SSIM >= 0.99 for stills and >= 0.98 for frames that went through a video codec, plus a pixel guard (differing pixels, mean and 16 x 16 window colour shifts); one golden scene draws a VP9 video with alpha through the server's libvpx decode. No API change.

- New Docker test `test/docker/media-guard.test.ts` (run by the `render-server-docker` CI job): the FFmpeg input guard with the image's real FFmpeg on synthetic media generated in the container from lavfi sources. It covers an MP4 video with AAC sound through the forced `mov` demuxer, MP3, WAV and Ogg Vorbis audio through `mp3`, `wav` and `ogg`, and the `-t` cut of a WebM whose header has no duration, which a 1 s `maxSourceVideoDurationMs` must refuse.
- The README's "Verified where" section describes the parity suite and the new test.
