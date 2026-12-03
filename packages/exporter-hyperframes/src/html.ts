import type { CFDocument } from '@canvasforge/core';
import type { AudioElementSpec } from './audio.js';

/** Project path of the runtime bundle. */
export const RUNTIME_PATH = 'runtime/canvasforge-runtime.js';
/** Project path of the licences of the runtime bundle's contents. */
export const RUNTIME_LICENSES_PATH = 'runtime/LICENSES.txt';
/** Project path of the exported document. */
export const DOCUMENT_PATH = 'document.json';
/** Project path of the composition root. */
export const INDEX_PATH = 'index.html';

/** Escape text for an HTML attribute value or text node. */
export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] as string);
}

/** A number as attribute text: finite, no exponent, no trailing zeros. */
function num(value: number): string {
	if (!Number.isFinite(value)) throw new RangeError(`not a finite number: ${value}`);
	const text = Number(value.toFixed(6)).toString();
	return text.includes('e') ? value.toFixed(6).replace(/\.?0+$/u, '') : text;
}

/** Composition id of a document: `cf-<docId>`, reduced to letters, digits, `-` and `_`. */
export function compositionId(doc: Pick<CFDocument, 'id'>): string {
	const cleaned = doc.id.replace(/[^A-Za-z0-9_-]/gu, '-');
	return `cf-${cleaned || 'document'}`;
}

function audioTag(spec: AudioElementSpec): string {
	const attrs: string[] = [
		`id="${spec.id}"`,
		`src="${escapeHtml(spec.src)}"`,
		`data-start="${num(spec.start)}"`,
		`data-duration="${num(spec.duration)}"`,
		`data-media-start="${num(spec.mediaStart)}"`
	];
	if (spec.playbackRate !== 1) attrs.push(`data-playback-rate="${num(spec.playbackRate)}"`);
	if (spec.lane) {
		const automation = JSON.stringify({ version: 1, lanes: [{ target: 'volume', points: spec.lane }] });
		attrs.push(`data-automation="${escapeHtml(automation)}"`);
	} else {
		attrs.push(`data-volume="${num(spec.volume ?? 1)}"`);
		if (spec.fadeIn > 0) attrs.push(`data-fade-in="${num(spec.fadeIn)}"`);
		if (spec.fadeOut > 0) attrs.push(`data-fade-out="${num(spec.fadeOut)}"`);
	}
	attrs.push(`data-cf-event="${escapeHtml(spec.eventId)}"`, 'preload="auto"');
	return `      <audio ${attrs.join(' ')}></audio>`;
}

/** Inputs of {@link buildIndexHtml}. */
export interface IndexHtmlInput {
	doc: CFDocument;
	/** Whole document duration in ms (transitions included, D6). */
	durationMs: number;
	fps: number;
	audio: readonly AudioElementSpec[];
}

/**
 * The composition root (plan section 2.9, mode 1): `#cf-root` with
 * `data-composition-id`, `data-start`, `data-duration`, `data-width`,
 * `data-height`, `data-fps` and `data-no-timeline` (no `window.__timelines` timeline: the
 * frames come from a frame source), the `#cf-canvas` clip over the whole
 * duration, one `<audio>` per audio event, and the module script that
 * registers the canvas as a HyperFrames frame source
 * (`window.__hyperframes.registerFrameSource`, D11).
 */
export function buildIndexHtml(input: IndexHtmlInput): string {
	const { doc, fps, audio } = input;
	const seconds = num(input.durationMs / 1000);
	const id = compositionId(doc);
	const width = num(doc.width);
	const height = num(doc.height);
	const background = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/u.test(doc.background) ? doc.background.slice(0, 7) : '#000000';
	return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=${width}, height=${height}" />
    <meta name="generator" content="CanvasForge exporter-hyperframes (mode 1, frame source)" />
    <title>${escapeHtml(doc.title)}</title>
    <style>
      html,
      body {
        margin: 0;
        background: ${background};
      }
      #cf-root {
        position: relative;
        width: ${width}px;
        height: ${height}px;
        overflow: hidden;
      }
      #cf-canvas {
        position: absolute;
        inset: 0;
        display: block;
        width: ${width}px;
        height: ${height}px;
      }
    </style>
  </head>
  <body>
    <div id="cf-root" data-composition-id="${escapeHtml(id)}" data-start="0" data-duration="${seconds}" data-width="${width}" data-height="${height}" data-fps="${num(fps)}" data-no-timeline>
      <canvas id="cf-canvas" class="clip" width="${width}" height="${height}" data-start="0" data-duration="${seconds}"></canvas>
${audio.map(audioTag).join('\n')}
    </div>
    <script type="module">
      // Mode 1 (GPU fidelity): the CanvasForge renderer draws every frame into #cf-canvas.
      import { installDeterminismGuard, loadProject } from './${RUNTIME_PATH}';

      // Render mode: wall clocks, frame callbacks and unseeded randomness throw when CanvasForge code calls them.
      installDeterminismGuard();
      const element = document.getElementById('cf-canvas');
      let project;
      let disposed = false;
      // Renderer on #cf-canvas, fonts and assets loaded, media pipeline in exact mode, clock in manual mode.
      const ready = loadProject({ canvas: element, documentUrl: new URL('./${DOCUMENT_PATH}', import.meta.url), fps: ${num(fps)} }).then((loaded) => {
        // HyperFrames may dispose the source before it is ready (element removed, adapter reverted): release it at once.
        if (disposed) loaded.destroy();
        else project = loaded;
      });
      const register = () => {
        if (!window.__hyperframes?.registerFrameSource) return;
        window.__hyperframes.registerFrameSource({
          element,
          ready,
          render: async (sourceTime) => {
            await ready;
            if (disposed) throw new Error('CanvasForge frame source: render() after dispose()');
            await project.renderAt(Math.round(sourceTime * 1000));
          },
          dispose: () => {
            disposed = true;
            project?.destroy();
            project = undefined;
          }
        });
      };
      if (window.__hyperframes?.registerFrameSource) register();
      else window.addEventListener('load', register, { once: true });
    </script>
  </body>
</html>
`;
}
