/**
 * The DOM svg2pdf.js needs. svg2pdf.js reads the globals `document`
 * (`createElementNS`, `implementation.createHTMLDocument`, `body`),
 * `DOMParser` and `Image` (for raster sizes), so in a browser nothing is
 * needed. In Node the caller passes a DOM (linkedom's `parseHTML`, tested
 * with linkedom 0.18) and {@link acquireDom} installs it as those globals
 * for the duration of one export, with the missing pieces shimmed:
 * `document.implementation.createHTMLDocument` (from `DOMParser`), an
 * `Image` that reads the pixel size from the header of a `data:` URL
 * (exporter-svg `sniffImage`, no decoding) and empty `CSSStyleSheet` /
 * `CSSStyleRule` classes (so `<style>` sheets are ignored, not fatal).
 * Exports that install globals run one at a time; the previous values are
 * restored afterwards.
 */
import { decodeDataUrl } from '@canvasforge/core';
import { sniffImage } from '@canvasforge/exporter-svg';
import { PdfExportError } from './errors.js';

/**
 * A DOM for Node (see {@link ToPdfOptions.dom}): an object with a
 * `document` and a `DOMParser` constructor, e.g. linkedom's
 * `parseHTML('<!doctype html><html><head></head><body></body></html>')`.
 */
export interface PdfDom {
	document: Document;
	DOMParser: new () => DOMParser;
}

/** What one export uses: a parser for the SVG markup and a release function. */
export interface DomLease {
	parser: DOMParser;
	/** Whether globals were installed from a {@link PdfDom} (Node). */
	shimmed: boolean;
	release(): void;
}

const GLOBAL_KEYS = ['document', 'DOMParser', 'Image', 'CSSStyleSheet', 'CSSStyleRule'] as const;

let queue: Promise<void> = Promise.resolve();
let shimmedActive = false;

/** `Image` for svg2pdf.js in Node: the size from the header of a `data:` URL, `onerror` for anything else. */
class HeaderImage {
	width = 0;
	height = 0;
	naturalWidth = 0;
	naturalHeight = 0;
	onload: (() => void) | null = null;
	onerror: ((error: unknown) => void) | null = null;
	#src = '';

	get src(): string {
		return this.#src;
	}

	set src(value: string) {
		this.#src = value;
		const decoded = decodeDataUrl(value);
		const info = decoded ? sniffImage(decoded.bytes) : null;
		queueMicrotask(() => {
			if (info) {
				this.width = this.naturalWidth = info.width;
				this.height = this.naturalHeight = info.height;
				this.onload?.();
			} else this.onerror?.(new Error('only data: URLs of PNG, JPEG, GIF or WebP images can be sized without a browser'));
		});
	}
}

function hasBrowserDom(): boolean {
	if (shimmedActive) return false;
	const g = globalThis as { document?: { createElementNS?: unknown; implementation?: unknown }; DOMParser?: unknown };
	return typeof g.DOMParser === 'function' && typeof g.document?.createElementNS === 'function' && g.document.implementation !== undefined;
}

/**
 * Get the DOM for one export: the page's own when there is one (a browser),
 * else `dom` installed as globals (one export at a time). Call `release()`
 * when the export ends.
 * @throws PdfExportError `unsupported_env` without a DOM.
 */
export async function acquireDom(dom: PdfDom | undefined): Promise<DomLease> {
	if (!dom) {
		if (!hasBrowserDom()) {
			throw new PdfExportError('unsupported_env', 'toPDF needs a DOM: run it in a browser, or pass `dom` in Node (e.g. linkedom parseHTML)');
		}
		return { parser: new DOMParser(), shimmed: false, release() {} };
	}
	if (typeof dom.DOMParser !== 'function' || typeof dom.document?.createElementNS !== 'function') {
		throw new PdfExportError('invalid', '`dom` needs a document with createElementNS and a DOMParser constructor');
	}
	// One export with installed globals at a time.
	let unlock!: () => void;
	const previous = queue;
	queue = new Promise<void>((resolve) => (unlock = resolve));
	await previous;
	const g = globalThis as Record<string, unknown>;
	const saved = new Map<string, PropertyDescriptor | undefined>();
	for (const key of GLOBAL_KEYS) saved.set(key, Object.getOwnPropertyDescriptor(g, key));
	const set = (key: string, value: unknown): void => {
		Object.defineProperty(g, key, { value, configurable: true, writable: true, enumerable: false });
	};
	try {
		const parser = new dom.DOMParser();
		const document = dom.document as Document & { implementation?: unknown };
		if (!document.implementation) {
			Object.defineProperty(document, 'implementation', {
				configurable: true,
				value: { createHTMLDocument: () => new dom.DOMParser().parseFromString('<!doctype html><html><head></head><body></body></html>', 'text/html') }
			});
		}
		set('document', document);
		set('DOMParser', dom.DOMParser);
		set('Image', HeaderImage);
		if (typeof g.CSSStyleSheet !== 'function') set('CSSStyleSheet', class CSSStyleSheet {});
		if (typeof g.CSSStyleRule !== 'function') set('CSSStyleRule', class CSSStyleRule {});
		shimmedActive = true;
		return {
			parser,
			shimmed: true,
			release() {
				shimmedActive = false;
				for (const [key, descriptor] of saved) {
					if (descriptor) Object.defineProperty(g, key, descriptor);
					else delete g[key];
				}
				unlock();
			}
		};
	} catch (error) {
		shimmedActive = false;
		for (const [key, descriptor] of saved) {
			if (descriptor) Object.defineProperty(g, key, descriptor);
			else delete g[key];
		}
		unlock();
		throw error;
	}
}
