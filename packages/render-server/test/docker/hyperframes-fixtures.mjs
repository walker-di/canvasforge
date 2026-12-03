// Runs INSIDE a container of the render-server image (copied in and started by hyperframes-fixtures.test.ts with
// `docker exec node`, in a container started with `--network none`): a whole `hyperframes render` of one exported
// fixture project, mode 1 or mode 2, with the image's HyperFrames producer (render-server's `hyperframesEngine`, the
// same call the server makes), its chrome-headless-shell and its real FFmpeg, to an H.264 MP4; then FFprobe counts
// the frames and FFmpeg decodes every frame to a 64 x 36 greyscale thumbnail (returned base64, for the test's
// content checks: frame-content.ts). The MP4 is deleted afterwards: nothing leaves the container but one JSON line
// on stdout.
//
// Usage: node hyperframes-fixtures.mjs <project dir> <fps>
// Mode 2 projects load GSAP from the pinned CDN URL; the test sets HYPERFRAMES_GSAP_VENDOR_DIR to a copy of the
// repository's installed gsap package, so the producer reads it from disk (the container has no network, so a
// missing copy cannot fall back to downloading it).
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';

const { hyperframesEngine } = await import('/app/packages/render-server/dist/index.js');

const [source, fpsArg] = process.argv.slice(2);
const fps = Number(fpsArg);
const name = basename(source);
const work = join('/tmp/cf-hyperframes-fixtures', name);
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
// `docker cp` leaves the files owned by root: render from a copy this user owns.
const projectDir = join(work, 'project');
cpSync(source, projectDir, { recursive: true });
const outputPath = join(work, `${name}.mp4`);
const started = Date.now();
const result = { name };
try {
	await hyperframesEngine().renderVideo({ projectDir, outputPath, format: 'mp4', fps, quality: 'draft', signal: new AbortController().signal, onProgress: () => {} });
	result.seconds = (Date.now() - started) / 1000;
	const probe = JSON.parse(
		execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,codec_name,width,height,nb_read_frames:format=duration', '-of', 'json', outputPath]).toString()
	);
	result.ok = true;
	result.streams = probe.streams.map((stream) => `${stream.codec_type}:${stream.codec_name}`);
	const video = probe.streams.find((stream) => stream.codec_type === 'video');
	result.frames = Number(video?.nb_read_frames);
	result.width = video?.width;
	result.height = video?.height;
	result.durationS = Number(probe.format.duration);
	// Every frame as a 64 x 36 luma thumbnail (THUMB_WIDTH x THUMB_HEIGHT of frame-content.ts), back to back.
	const thumbs = execFileSync('ffmpeg', ['-v', 'error', '-i', outputPath, '-vf', 'scale=64:36:flags=area,format=gray', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'], {
		maxBuffer: 64 * 1024 * 1024
	});
	result.thumbs = thumbs.toString('base64');
} catch (error) {
	result.ok = false;
	result.message = error instanceof Error ? error.message : String(error);
} finally {
	rmSync(work, { recursive: true, force: true });
}
process.stdout.write(`${JSON.stringify(result)}\n`);
