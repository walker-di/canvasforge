// The CF-405 FFmpeg input guard with the image's real FFmpeg (CF-407 follow-up): until now only the forced `matroska`
// demuxer had run for real (the Studio demo); the `mov`, `mp3`, `wav` and `ogg` demuxers and the `-t` cut of a video
// without a probed duration had run with a fake FFmpeg only. media-guard.mjs runs inside the container (renderBundle
// from the image's dist/, synthetic media from FFmpeg's lavfi sources) and reports what happened.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const run = promisify(execFile);
const CONTAINER = process.env.CF_RENDER_CONTAINER ?? '';
const SCRIPT = fileURLToPath(new URL('./media-guard.mjs', import.meta.url));

interface GuardResult {
	formats: { ok: boolean; mime?: string; streams?: string[]; durationS?: number; code?: string; message?: string; detail?: string };
	liveProbe: { duration?: string };
	liveDefault: { ok: boolean; code?: string; message?: string };
	liveLimited: { ok: boolean; code?: string; limit?: string; message?: string };
}

describe('FFmpeg input guard in the image (real FFmpeg)', () => {
	it('demuxes MP4 (mov), MP3, WAV and Ogg through the forced formats, and cuts a video without a probed duration at the limit', async () => {
		if (!CONTAINER) throw new Error('set CF_RENDER_CONTAINER (see vitest.docker.config.ts)');
		await run('docker', ['cp', SCRIPT, `${CONTAINER}:/tmp/cf-media-guard.mjs`]);
		const { stdout } = await run('docker', ['exec', CONTAINER, 'node', '/tmp/cf-media-guard.mjs'], { maxBuffer: 16 * 1024 * 1024 });
		const result = JSON.parse(stdout) as GuardResult;
		console.info(`media guard: ${JSON.stringify(result)}`);
		// MP4 video with AAC sound, MP3 and WAV audio nodes and an Ogg Vorbis track clip, all probed and mixed.
		expect(result.formats, JSON.stringify(result.formats)).toMatchObject({ ok: true, mime: 'video/mp4' });
		expect(result.formats.streams).toEqual(expect.arrayContaining(['video:h264', 'audio:aac']));
		expect(Math.abs(result.formats.durationS! - 1)).toBeLessThanOrEqual(1 / 30 + 0.05);
		// The live WebM really has no duration in its header, so the probe cannot report one.
		expect(result.liveProbe.duration ?? 'N/A').toBe('N/A');
		// Within the default limit it renders; with a 1 s limit the transcode stops at 2 s and the longer output is refused.
		expect(result.liveDefault, JSON.stringify(result.liveDefault)).toMatchObject({ ok: true, mime: 'image/png' });
		expect(result.liveLimited).toMatchObject({ ok: false, code: 'limit_exceeded', limit: 'maxSourceVideoDurationMs' });
	});
});
