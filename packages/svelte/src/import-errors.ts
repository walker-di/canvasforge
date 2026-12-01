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

/** The status line for a failed insert from the Elements panel (CF-208). */
export function insertErrorText(error: unknown, m: Messages): string {
	const code = (error as { code?: unknown } | null)?.code;
	if (error instanceof CommandError) return error.code === 'invalid' ? m.insertNoLayer : formatMessage(m.insertFailed, { error: errorText(error) });
	if (code === 'too_large') return m.imageErrorTooLarge;
	if (code === 'unsupported') return m.imageErrorUnsupported;
	if (code === 'decode') return m.imageErrorDecode;
	return formatMessage(m.insertFailed, { error: errorText(error) });
}
