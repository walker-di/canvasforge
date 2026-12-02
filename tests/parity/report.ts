/**
 * Parity report: per-frame scores as JSON (`report.json`), a Markdown summary (`report.md`, also the
 * GitHub job summary) and an HTML page with the client, server and difference pictures side by side
 * (`index.html`, relative links into the run's output folder).
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PixelGuard } from '../../fixtures/parity/scenes.js';

/** One compared frame. */
export interface ParityRow {
	scene: string;
	/**
	 * `still` (server PNG) or the encoded format of a video check (`mp4`, `webm`), `baseline-client` / `baseline-server`
	 * (drift against committed Docker baselines), or `<format>-codec-floor` (informational: the server still against the
	 * server's own encoded frame, so the codec alone).
	 */
	kind: string;
	ms: number;
	gate: number;
	/** Planes {@link ssim} and {@link ffmpegSsim} were scored on: RGB (default) or the codec's yuv420p (encoded video checks). */
	ssimDomain?: 'rgb' | 'yuv420p';
	/** `tests/parity/ssim.ts` "All", in {@link ssimDomain}: the gated score. */
	ssim?: number;
	/** FFmpeg `ssim` filter "All" (where FFmpeg runs), in {@link ssimDomain}: the gated score. */
	ffmpegSsim?: number;
	/** Informational, on rows scored in yuv420p: the RGB-plane SSIM of the same pair (`ssim.ts`, FFmpeg). Not gated. */
	rgbSsim?: number;
	ffmpegRgbSsim?: number;
	/** Share of pixels whose largest channel difference is over 16. */
	diffRatio?: number;
	/** Largest difference of a channel's mean over the frame (0..255). */
	meanShift?: number;
	/** Largest difference of a channel's mean over a 16 x 16 window (0..255). */
	tileShift?: number;
	/** Why the row misses its gate ({@link frameFailures}); absent when it passes. */
	failures?: string[];
	/** `info`: measured for the record (the codec floor), never gated. */
	status: 'pass' | 'fail' | 'known' | 'known-passes' | 'skipped' | 'info';
	/** Why: the scene's gate reason, its known difference, or why it was skipped. */
	note?: string;
	/** Paths relative to the report folder. */
	client?: string;
	server?: string;
	diff?: string;
}

/** A Chrome version (`158.0.8127.88`) out of a user agent (`HeadlessChrome/158.0.8127.88`) or a `--version` line. */
export function chromeVersion(text: string | undefined): string | undefined {
	return text ? /(?:Chrome\/|Chrome for Testing |Chromium |Chrome )(\d+\.\d+\.\d+\.\d+)/u.exec(text)?.[1] : undefined;
}

/**
 * Why the client and server browsers do not count as the same build, or undefined: when the client was pinned to the
 * producer's binary (`CF_PARITY_CHROME`), both versions must be readable and equal. Unpinned (a development machine,
 * Playwright's Chromium) nothing is required.
 */
export function browserMismatch(client: { userAgent?: string; executable?: string | null } | undefined, server: { version?: string; error?: string } | undefined): string | undefined {
	if (!client?.executable) return undefined;
	const clientVersion = chromeVersion(client.userAgent);
	const serverVersion = chromeVersion(server?.version);
	if (!clientVersion) return `the client was pinned to ${client.executable} but its Chrome version is unknown (user agent: ${client.userAgent ?? 'none'})`;
	if (!serverVersion) return `the producer's Chrome version is unknown (${server?.error ?? server?.version ?? 'no server/browser.json'})`;
	if (clientVersion !== serverVersion) return `client Chrome ${clientVersion} (${client.executable}) is not the producer's Chrome ${serverVersion}`;
	return undefined;
}

/** The score a row is gated on: the lower of the two SSIMs that ran. */
export function gatedScore(row: Pick<ParityRow, 'ssim' | 'ffmpegSsim'>): number | undefined {
	const scores = [row.ssim, row.ffmpegSsim].filter((value): value is number => value !== undefined);
	return scores.length ? Math.min(...scores) : undefined;
}

/** What {@link frameFailures} judges: the two SSIM scores and the pixel statistics of one frame pair. */
export type FrameScores = Pick<ParityRow, 'ssim' | 'ffmpegSsim'> & { diffRatio: number; meanShift: number; tileShift: number };

/**
 * Why a frame pair fails its gate: the gated SSIM (the lower of the two) under `gate`, or a pixel statistic
 * over its limit in `guard`. Empty when it passes. A pair without any SSIM score fails.
 */
export function frameFailures(scores: FrameScores, gate: number, guard: Readonly<PixelGuard>): string[] {
	const failures: string[] = [];
	const gated = gatedScore(scores);
	if (gated === undefined) failures.push('no SSIM score');
	else if (!(gated >= gate)) failures.push(`SSIM ${gated.toFixed(5)} < ${gate}`);
	if (!(scores.diffRatio <= guard.maxDiffRatio)) failures.push(`differing pixels ${(scores.diffRatio * 100).toFixed(3)} % > ${(guard.maxDiffRatio * 100).toFixed(3)} %`);
	if (!(scores.meanShift <= guard.maxMeanShift)) failures.push(`mean colour shift ${scores.meanShift.toFixed(2)} > ${guard.maxMeanShift}`);
	if (!(scores.tileShift <= guard.maxTileShift)) failures.push(`16 x 16 window shift ${scores.tileShift.toFixed(2)} > ${guard.maxTileShift}`);
	return failures;
}

const fixed = (value: number | undefined, digits = 5): string => (value === undefined ? '—' : value.toFixed(digits));

function markdown(rows: readonly ParityRow[], meta: Record<string, string>): string {
	const count = (status: ParityRow['status']): number => rows.filter((row) => row.status === status).length;
	const lines = [
		'# CanvasForge parity report',
		'',
		...Object.entries(meta).map(([key, value]) => `- ${key}: ${value}`),
		`- rows: ${rows.length} (pass ${count('pass')}, fail ${count('fail')}, known difference ${count('known')}, known difference now passing ${count('known-passes')}, skipped ${count('skipped')}, informational ${count('info')})`,
		'',
		'SSIM is scored on RGB planes, except the encoded video checks (domain `yuv420p`: the codec\'s own planes; their RGB SSIM is shown for information). The pixel guard is always measured on RGB.',
		'',
		'| Scene | Frame | Kind | Gate | Domain | SSIM (TS) | SSIM (FFmpeg) | RGB SSIM (info) | Diff px | Mean shift | Tile shift | Status | Note |',
		'|---|---:|---|---:|---|---:|---:|---:|---:|---:|---:|---|---|'
	];
	for (const row of rows) {
		lines.push(
			`| ${row.scene} | ${row.ms} | ${row.kind} | ${row.gate} | ${row.ssimDomain ?? 'rgb'} | ${fixed(row.ssim)} | ${fixed(row.ffmpegSsim)} | ${row.rgbSsim === undefined ? '—' : `${fixed(row.rgbSsim)} / ${fixed(row.ffmpegRgbSsim)}`} | ${row.diffRatio === undefined ? '—' : `${(row.diffRatio * 100).toFixed(2)} %`} | ${fixed(row.meanShift, 2)} | ${fixed(row.tileShift, 2)} | ${row.status} | ${[...(row.failures ?? []), ...(row.note ? [row.note] : [])].join('; ').replaceAll('|', '/')} |`
		);
	}
	return `${lines.join('\n')}\n`;
}

const escapeHtml = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function html(rows: readonly ParityRow[], meta: Record<string, string>): string {
	const body = rows
		.map((row) => {
			const img = (src: string | undefined, label: string): string => (src ? `<figure><img src="${escapeHtml(src)}" alt="${escapeHtml(label)}" loading="lazy"><figcaption>${label}</figcaption></figure>` : '');
			return `<section class="${row.status}"><h2>${escapeHtml(row.scene)} @ ${row.ms} ms <small>${escapeHtml(row.kind)}</small></h2><p><b>${row.status}</b> · gate ${row.gate} · SSIM (${row.ssimDomain ?? 'rgb'}) ${fixed(row.ssim)} (TS) / ${fixed(row.ffmpegSsim)} (FFmpeg)${row.rgbSsim === undefined ? '' : ` · RGB SSIM ${fixed(row.rgbSsim)} / ${fixed(row.ffmpegRgbSsim)} (info)`} · mean shift ${fixed(row.meanShift, 2)} · tile shift ${fixed(row.tileShift, 2)}${row.failures?.length ? ` · <b>${escapeHtml(row.failures.join('; '))}</b>` : ''}${row.note ? ` · ${escapeHtml(row.note)}` : ''}</p><div class="row">${img(row.client, 'client')}${img(row.server, 'server')}${img(row.diff, 'difference')}</div></section>`;
		})
		.join('\n');
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CanvasForge parity report</title><style>
:root{color-scheme:light dark;--bg:#fff;--fg:#1a1a1a;--fail:#c62828;--known:#b26a00;--pass:#2e7d32}
@media (prefers-color-scheme:dark){:root{--bg:#121212;--fg:#eee}}
body{background:var(--bg);color:var(--fg);font:14px/1.4 system-ui,sans-serif;margin:16px}
section{border-left:4px solid var(--pass);padding:0 12px;margin:16px 0}section.fail{border-color:var(--fail)}section.known,section.known-passes{border-color:var(--known)}section.info{border-color:#8888}section.skipped{opacity:.6}
.row{display:flex;gap:8px;flex-wrap:wrap}figure{margin:0}img{max-width:100%;width:480px;image-rendering:pixelated;border:1px solid #8884}h2{font-size:16px;margin:8px 0 4px}
</style></head><body><h1>CanvasForge parity report</h1><ul>${Object.entries(meta)
		.map(([key, value]) => `<li>${escapeHtml(key)}: ${escapeHtml(value)}</li>`)
		.join('')}</ul>${body}</body></html>\n`;
}

/** Write `report.json`, `report.md` and `index.html` into `dir`. */
export async function writeReport(dir: string, rows: readonly ParityRow[], meta: Record<string, string>): Promise<void> {
	await writeFile(join(dir, 'report.json'), `${JSON.stringify({ meta, rows }, null, '\t')}\n`);
	await writeFile(join(dir, 'report.md'), markdown(rows, meta));
	await writeFile(join(dir, 'index.html'), html(rows, meta));
}
