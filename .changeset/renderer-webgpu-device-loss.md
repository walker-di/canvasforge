---
'@canvasforge/renderer-pixi': patch
---

A lost WebGPU device is now handled like a lost WebGL context: `contextLost` is `true` from the loss until Pixi has replaced the device, drawing is suspended and `readPixels` / `extract` reject with "context lost" meanwhile, and after the replacement the document is rebuilt and the last requested frame drawn again. A device that cannot be replaced (no adapter) keeps the renderer lost and is reported by `getErrors()` under the new `GPU_DEVICE_ERROR_ID`, instead of producing blank frames. The "context lost" Error message now starts with "GPU context lost" for both backends.
