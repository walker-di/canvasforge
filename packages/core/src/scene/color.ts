// Document colour parsing shared by the Pixi renderer and the exporters (moved from renderer-pixi in CF-207).
/** A document colour split into a 24-bit RGB number and a separate alpha. */
export interface ParsedColor {
	/** `0xrrggbb`. */
	rgb: number;
	/** `0..1`; `1` for `#rrggbb`. */
	alpha: number;
}

const HEX_COLOR = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/u;

/**
 * Parse a document colour (`#rrggbb` or `#rrggbbaa`, case-insensitive).
 *
 * The alpha byte maps to `aa / 255`. Anything else (which a valid document
 * never contains) parses as opaque black `{ rgb: 0, alpha: 1 }` so a render
 * never throws over a colour.
 */
export function parseHexColor(color: string): ParsedColor {
	const match = HEX_COLOR.exec(color);
	if (!match) return { rgb: 0, alpha: 1 };
	const rgb = Number.parseInt(match[1] as string, 16);
	const alpha = match[2] === undefined ? 1 : Number.parseInt(match[2], 16) / 255;
	return { rgb, alpha };
}
