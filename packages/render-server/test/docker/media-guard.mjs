// Runs INSIDE the render-server container (copied in and started by media-guard.test.ts with `docker exec node`):
// the FFprobe / FFmpeg input guard of CF-405 with the image's real FFmpeg. Synthetic media is generated here with
// FFmpeg's lavfi sources (nothing is downloaded): an MP4 (forced `mov` demuxer), MP3 (`mp3`), WAV (`wav`) and Ogg
// Vorbis (`ogg`) drawn and heard through renderBundle, and a WebM written to a pipe (no duration in its header) for
// the `-t` cut. Prints one JSON object on stdout.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';

const core = await import('/app/packages/core/dist/index.js');
const { renderBundle } = await import('/app/packages/render-server/dist/index.js');

const dir = '/tmp/cf-media-guard';
rmSync(dir, { recursive: true, force: true });
mkdirSync(`${dir}/work`, { recursive: true });
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const probe = (path, entries) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', entries, '-of', 'json', path]).toString());

ffmpeg('-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=30:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'mpeg4', '-c:a', 'aac', '-shortest', `${dir}/clip.mp4`);
ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=330:duration=2', '-c:a', 'libmp3lame', `${dir}/tone.mp3`);
ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=550:duration=2', '-c:a', 'pcm_s16le', `${dir}/tone.wav`);
ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=660:duration=2', '-c:a', 'libvorbis', `${dir}/tone.ogg`);
// A live WebM: written to a pipe, so the muxer cannot seek back to write the segment duration.
execFileSync('sh', ['-c', `ffmpeg -hide_banner -loglevel error -f lavfi -i testsrc=size=160x90:rate=30:duration=3 -c:v libvpx -deadline realtime -f webm pipe:1 > ${dir}/live.webm`]);

const files = { 'clip.mp4': 'clip.mp4', 'tone.mp3': 'tone.mp3', 'tone.wav': 'tone.wav', 'tone.ogg': 'tone.ogg', 'live.webm': 'live.webm' };
const load = async (asset) => new Uint8Array(readFileSync(`${dir}/${files[asset.src.slice('asset:'.length)]}`));
const T = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };
const node = (id, extra) => ({ id, visible: true, locked: false, transform: T, opacity: 1, ...extra });
const doc = (assets, children, audioTracks = []) => ({
	schemaVersion: '1.0',
	id: 'media-guard',
	title: 'Media guard',
	width: 160,
	height: 90,
	fps: 30,
	background: '#000000',
	fonts: [],
	assets,
	variables: {},
	audioTracks,
	scenes: [{ id: 's', name: 's', durationMs: 1000, layers: [{ id: 'l', name: 'l', visible: true, locked: false, opacity: 1, children }] }]
});

const result = {};

// 1. MP4 video with sound (mov), MP3 and WAV audio nodes, an Ogg Vorbis document track clip.
const formats = doc(
	{
		clip: { id: 'clip', kind: 'video', src: 'asset:clip.mp4', mime: 'video/mp4', width: 160, height: 90, durationMs: 2000, hasAudio: true },
		mp3: { id: 'mp3', kind: 'audio', src: 'asset:tone.mp3', mime: 'audio/mpeg', durationMs: 2000 },
		wav: { id: 'wav', kind: 'audio', src: 'asset:tone.wav', mime: 'audio/wav', durationMs: 2000 },
		ogg: { id: 'ogg', kind: 'audio', src: 'asset:tone.ogg', mime: 'audio/ogg', durationMs: 2000 }
	},
	[
		node('v', { type: 'video', assetId: 'clip', width: 160, height: 90, trimInMs: 0, playbackRate: 1, loop: false, volume: 1, muted: false }),
		node('a-mp3', { type: 'audio', assetId: 'mp3', trimInMs: 0, volume: 0.5 }),
		node('a-wav', { type: 'audio', assetId: 'wav', trimInMs: 0, volume: 0.5 })
	],
	[{ id: 'bed', name: 'Bed', clips: [{ assetId: 'ogg', startMs: 0, trimInMs: 0, durationMs: 1000, volume: 0.5 }] }]
);
try {
	const out = await renderBundle({ bundle: await core.packBundle(formats, load), output: { kind: 'video', format: 'mp4', quality: 'draft' }, workDir: `${dir}/work` });
	const probed = probe(out.path, 'stream=codec_type,codec_name:format=duration');
	result.formats = { ok: true, mime: out.mime, streams: probed.streams.map((stream) => `${stream.codec_type}:${stream.codec_name}`), durationS: Number(probed.format.duration) };
	rmSync(out.path, { force: true });
} catch (error) {
	result.formats = { ok: false, code: error?.code, message: String(error?.message), detail: String(error?.cause?.message ?? '') };
}

// 2. The `-t` cut: a video whose probe reports no duration is transcoded only up to the limit plus 1 s, and a longer output is refused.
result.liveProbe = probe(`${dir}/live.webm`, 'format=duration').format;
const live = doc({ live: { id: 'live', kind: 'video', src: 'asset:live.webm', mime: 'video/webm', width: 160, height: 90, hasAudio: false } }, [
	node('v', { type: 'video', assetId: 'live', width: 160, height: 90, trimInMs: 0, playbackRate: 1, loop: false, volume: 1, muted: true })
]);
const liveBundle = await core.packBundle(live, load);
try {
	const out = await renderBundle({ bundle: liveBundle, output: { kind: 'image', format: 'png', atMs: 500 }, workDir: `${dir}/work` });
	result.liveDefault = { ok: true, mime: out.mime };
	rmSync(out.path, { force: true });
} catch (error) {
	result.liveDefault = { ok: false, code: error?.code, message: String(error?.message) };
}
try {
	await renderBundle({ bundle: liveBundle, output: { kind: 'image', format: 'png', atMs: 500 }, workDir: `${dir}/work`, limits: { maxSourceVideoDurationMs: 1000 } });
	result.liveLimited = { ok: true };
} catch (error) {
	result.liveLimited = { ok: false, code: error?.code, limit: error?.limit, message: String(error?.message) };
}

rmSync(dir, { recursive: true, force: true });
process.stdout.write(JSON.stringify(result));
