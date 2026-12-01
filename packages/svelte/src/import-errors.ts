import { CommandError, SvgSanitizeError } from '@canvasforge/editor';
import { formatMessage, type Messages } from './messages.js';

/** Message of an error (its `message`, or the value as text). */
export function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** The status line for a failed SVG import (CF-206), shared by the Studio header and the Elements panel. */
export function svgImportErrorText(error: unknown, m: Messages): string {
	if (error instanceof SvgSanitizeError) {
		switch (error.code) {
			case 'empty':
				return m.svgErrorEmpty;
			case 'too_large':
				return m.svgErrorTooLarge;
			case 'too_many_elements':
			case 'too_deep':
			case 'attribute_too_long':
				return m.svgErrorTooComplex;
			case 'malformed':
				return m.svgErrorMalformed;
			case 'not_svg':
				return m.svgErrorNotSvg;
		}
	}
	if (error instanceof CommandError && error.code === 'invalid') return m.svgErrorNoLayer;
	return formatMessage(m.importSvgFailed, { error: errorText(error) });
}

/** Placeholder values of the video limit messages: `{maxMb}` (MiB) and `{maxMinutes}`, one decimal at most. */
export function videoLimitValues(limits: { readonly maxBytes: number; readonly maxDurationMs: number }): { maxMb: number; maxMinutes: number } {
	return { maxMb: Math.round((limits.maxBytes / (1024 * 1024)) * 10) / 10, maxMinutes: Math.round((limits.maxDurationMs / 60_000) * 10) / 10 };
}

/** The status line for a failed video insert from the Elements panel (CF-303), with the editor's limits (`Editor.videoLimits`). */
export function videoInsertErrorText(error: unknown, m: Messages, limits: { readonly maxBytes: number; readonly maxDurationMs: number }): string {
	if (error instanceof CommandError) return insertErrorText(error, m);
	switch ((error as { code?: unknown } | null)?.code) {
		case 'too_large':
			return formatMessage(m.videoErrorTooLarge, videoLimitValues(limits));
		case 'too_long':
			return formatMessage(m.videoErrorTooLong, videoLimitValues(limits));
		case 'unsupported':
			return m.videoErrorUnsupported;
		case 'decode':
			return m.videoErrorDecode;
	}
	return formatMessage(m.insertFailed, { error: errorText(error) });
}

/**
 * Placeholder values of the audio limit messages: `{maxMb}`, `{maxMinutes}`
 * and `{maxSeconds}` (one decimal at most), and whether the limit reads in
 * seconds (under a minute, where minutes would round to 0).
 */
export function audioLimitValues(limits: { readonly maxBytes: number; readonly maxDurationMs: number }): { maxMb: number; maxMinutes: number; maxSeconds: number; seconds: boolean } {
	return { ...videoLimitValues(limits), maxSeconds: Math.round(limits.maxDurationMs / 100) / 10, seconds: limits.maxDurationMs < 60_000 };
}

/** The audio button description (`audioLimits`, or `audioLimitsSeconds` for a limit under a minute) with the editor's limits. */
export function audioLimitsText(m: Messages, limits: { readonly maxBytes: number; readonly maxDurationMs: number }): string {
	const { seconds, ...values } = audioLimitValues(limits);
	return formatMessage(seconds ? m.audioLimitsSeconds : m.audioLimits, values);
}

/** The status line for a failed audio insert from the Elements panel (CF-304), with the editor's limits (`Editor.audioLimits`). */
export function audioInsertErrorText(error: unknown, m: Messages, limits: { readonly maxBytes: number; readonly maxDurationMs: number }): string {
	if (error instanceof CommandError) return insertErrorText(error, m);
	switch ((error as { code?: unknown } | null)?.code) {
		case 'too_large':
			return formatMessage(m.audioErrorTooLarge, videoLimitValues(limits));
		case 'too_long': {
			const { seconds, ...values } = audioLimitValues(limits);
			return formatMessage(seconds ? m.audioErrorTooLongSeconds : m.audioErrorTooLong, values);
		}
		case 'unsupported':
			return m.audioErrorUnsupported;
		case 'decode':
			return m.audioErrorDecode;
	}
	return formatMessage(m.insertFailed, { error: errorText(error) });
}

/** The status line for a failed insert from the Elements panel (CF-208). */
export function insertErrorText(error: unknown, m: Messages): string {
	const code = (error as { code?: unknown } | null)?.code;
	if (error instanceof CommandError) return error.code === 'invalid' ? m.insertNoLayer : formatMessage(m.insertFailed, { error: errorText(error) });
	if (code === 'too_large') return m.imageErrorTooLarge;
	if (code === 'unsupported') return m.imageErrorUnsupported;
	if (code === 'decode') return m.imageErrorDecode;
	return formatMessage(m.insertFailed, { error: errorText(error) });
}
