/**
 * A minimal `multipart/form-data` reader over a body that is already in
 * memory. Every part's data is a `subarray` view of that body, so an inline
 * bundle exists once in the Worker (the body read for the signature), not
 * again as a `File`, its `ArrayBuffer` and a copy in a re-parsed `Request`.
 */

/** One part of the form. `filename` is set for file parts (what `FormData` turns into a `File`). */
export interface MultipartPart {
	name: string;
	filename?: string;
	/** A view into the body (no copy). */
	data: Uint8Array;
}

/** Largest header block of one part. */
const MAX_PART_HEADER_BYTES = 16 * 1024;

const CRLF = [13, 10] as const;

/** The `boundary` parameter of a `multipart/form-data` content type, or `null`. */
export function multipartBoundaryOf(contentType: string): string | null {
	const match = /;\s*boundary=(?:"([^"]{1,70})"|([^\s;"]{1,70}))/iu.exec(contentType);
	return match ? (match[1] ?? match[2] ?? null) : null;
}

function indexOf(haystack: Uint8Array, needle: Uint8Array, from: number): number {
	const first = needle[0]!;
	const last = haystack.length - needle.length;
	for (let i = haystack.indexOf(first, from); i !== -1 && i <= last; i = haystack.indexOf(first, i + 1)) {
		let j = 1;
		while (j < needle.length && haystack[i + j] === needle[j]) j++;
		if (j === needle.length) return i;
	}
	return -1;
}

function parameter(header: string, name: string): string | undefined {
	const match = new RegExp(`(?:^|;)\\s*${name}="([^"]*)"`, 'iu').exec(header);
	return match ? match[1] : undefined;
}

/**
 * Split `body` into its parts. Returns `null` for anything that is not a
 * well-formed form: no boundary, a missing closing delimiter, a part without
 * `Content-Disposition: form-data; name="…"`, or a header block over 16 KiB.
 */
export function parseMultipart(body: Uint8Array, contentType: string): MultipartPart[] | null {
	const boundary = multipartBoundaryOf(contentType);
	if (boundary === null) return null;
	const encoder = new TextEncoder();
	const delimiter = encoder.encode(`--${boundary}`);
	const next = encoder.encode(`\r\n--${boundary}`);
	const headerEnd = encoder.encode('\r\n\r\n');
	const decoder = new TextDecoder();
	// The first delimiter starts the body or follows a preamble line.
	let at = body.length >= delimiter.length && indexOf(body.subarray(0, delimiter.length), delimiter, 0) === 0 ? 0 : indexOf(body, next, 0);
	if (at === -1) return null;
	if (at !== 0) at += 2;
	const parts: MultipartPart[] = [];
	for (;;) {
		at += delimiter.length;
		if (body[at] === 45 && body[at + 1] === 45) return parts; // "--": the closing delimiter
		if (body[at] !== CRLF[0] || body[at + 1] !== CRLF[1]) return null;
		const headersStart = at + 2;
		const headersEnd = indexOf(body, headerEnd, headersStart);
		if (headersEnd === -1 || headersEnd - headersStart > MAX_PART_HEADER_BYTES) return null;
		const headers = decoder.decode(body.subarray(headersStart, headersEnd)).split('\r\n');
		const disposition = headers.find((line) => /^content-disposition\s*:/iu.test(line));
		if (!disposition || !/:\s*form-data\s*(?:;|$)/iu.test(disposition)) return null;
		const name = parameter(disposition, 'name');
		if (name === undefined) return null;
		const filename = parameter(disposition, 'filename');
		const dataStart = headersEnd + headerEnd.length;
		const dataEnd = indexOf(body, next, dataStart);
		if (dataEnd === -1) return null;
		parts.push({ name, ...(filename !== undefined ? { filename } : {}), data: body.subarray(dataStart, dataEnd) });
		at = dataEnd + 2;
	}
}
