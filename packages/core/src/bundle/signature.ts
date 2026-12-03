/**
 * Request signatures for the render API (plan section 2.12, D13, CF-406).
 *
 * A host application calls the render Worker (`apps/render-worker`) over
 * HTTPS and proves it holds the shared secret with one header:
 *
 * ```
 * X-CF-Signature: t=<unix seconds>,v1=<hex>
 * v1 = HMAC-SHA256(secret, "<t>.<METHOD>.<path>.<sha256 hex of the body>")
 * ```
 *
 * - `METHOD` is upper case (`POST`, `GET`, `DELETE`).
 * - `path` is the URL path plus its query string exactly as sent
 *   (`/jobs/abc/output`, `/jobs?x=1`), never the origin.
 * - The body hash is the lowercase hex SHA-256 of the raw body bytes; a
 *   request without a body hashes the empty string
 *   (`e3b0c442…b855`).
 * - The verifier rejects a timestamp more than {@link RENDER_SIGNATURE_TOLERANCE_S}
 *   (300 s) away from its clock and compares with `crypto.subtle.verify`
 *   (constant time). Several `v1=` entries may be sent (key rotation);
 *   one valid entry is enough.
 *
 * Only Web Crypto (`globalThis.crypto.subtle`) is used, so the same module
 * signs in a Worker, a browser-free server (Node 20+, Bun, Deno) and verifies
 * in the render Worker. Not render code: the default clock below never
 * reaches a document or an output byte.
 */

/** The header name (HTTP headers are case-insensitive). */
export const RENDER_SIGNATURE_HEADER = 'X-CF-Signature';

/** Largest accepted distance between the signature time and the verifier's clock, seconds. */
export const RENDER_SIGNATURE_TOLERANCE_S = 300;

/** Lowercase hex SHA-256 of an empty body. */
export const EMPTY_BODY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

/** A body as the signer and verifier accept it: raw bytes, a UTF-8 string, or nothing. */
export type SignatureBody = Uint8Array | ArrayBuffer | string | null | undefined;

/** What the request is: method, path (with query) and body, or the body's SHA-256 when it was hashed while streaming. */
export interface SignatureRequest {
	method: string;
	/** URL path plus query string, e.g. `/jobs/abc` (no origin). */
	path: string;
	/** The raw body. Ignored when {@link bodySha256} is given. */
	body?: SignatureBody;
	/** Lowercase hex SHA-256 of the body, when the caller hashed it already. */
	bodySha256?: string;
}

/** Options of {@link signRenderRequest}. */
export interface SignOptions extends SignatureRequest {
	/** The shared secret (`RENDER_SHARED_SECRET`). Must not be empty. */
	secret: string;
	/** Unix time in seconds. Default: the current time. */
	now?: number;
}

/** Options of {@link verifyRenderSignature}. */
export interface VerifyOptions extends SignatureRequest {
	/** The shared secret, or several during a rotation (any one may match). */
	secret: string | readonly string[];
	/** The `X-CF-Signature` header value (`null` when absent). */
	header: string | null | undefined;
	/** Unix time in seconds. Default: the current time. */
	now?: number;
	/** Accepted clock distance, seconds. Default {@link RENDER_SIGNATURE_TOLERANCE_S}. */
	toleranceSeconds?: number;
}

/** Why a signature was refused. */
export type SignatureFailure = 'missing' | 'malformed' | 'expired' | 'mismatch';

/** Result of {@link verifyRenderSignature}. */
export type SignatureVerdict = { ok: true; timestamp: number } | { ok: false; reason: SignatureFailure };

interface HmacSubtle {
	digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
	importKey(format: 'raw', keyData: Uint8Array, algorithm: { name: 'HMAC'; hash: string }, extractable: boolean, usages: string[]): Promise<unknown>;
	sign(algorithm: 'HMAC', key: unknown, data: Uint8Array): Promise<ArrayBuffer>;
	verify(algorithm: 'HMAC', key: unknown, signature: Uint8Array, data: Uint8Array): Promise<boolean>;
}

function subtle(): HmacSubtle {
	const value = (globalThis as { crypto?: { subtle?: HmacSubtle } }).crypto?.subtle;
	if (!value) throw new Error('render signature: globalThis.crypto.subtle is not available');
	return value;
}

/** The platform's UTF-8 encoder (core's lib has no DOM types). */
const encoder = new (globalThis as unknown as { TextEncoder: new () => { encode(text: string): Uint8Array } }).TextEncoder();

function toBytes(body: SignatureBody): Uint8Array {
	if (body === null || body === undefined) return new Uint8Array(0);
	if (typeof body === 'string') return encoder.encode(body);
	return body instanceof Uint8Array ? body : new Uint8Array(body);
}

function hex(bytes: Uint8Array): string {
	let out = '';
	for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
	return out;
}

function fromHex(text: string): Uint8Array {
	const out = new Uint8Array(text.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(text.slice(i * 2, i * 2 + 2), 16);
	return out;
}

function currentUnixSeconds(): number {
	return Math.floor(Date.now() / 1000);
}

/** Lowercase hex SHA-256 of a body (`EMPTY_BODY_SHA256` for none). */
export async function bodySha256Hex(body: SignatureBody): Promise<string> {
	return hex(new Uint8Array(await subtle().digest('SHA-256', toBytes(body))));
}

async function bodyHashOf(request: SignatureRequest): Promise<string> {
	if (request.bodySha256 !== undefined) {
		if (!/^[0-9a-f]{64}$/u.test(request.bodySha256)) throw new TypeError('render signature: bodySha256 must be 64 lowercase hex characters');
		return request.bodySha256;
	}
	return bodySha256Hex(request.body);
}

function checkRequest(request: SignatureRequest): void {
	if (typeof request.method !== 'string' || !/^[A-Za-z]+$/u.test(request.method)) throw new TypeError('render signature: method must be an HTTP method name');
	if (typeof request.path !== 'string' || !request.path.startsWith('/')) throw new TypeError('render signature: path must start with "/" (path and query, no origin)');
}

/** The signed text: `"<t>.<METHOD>.<path>.<body sha256>"`. */
export function renderSignaturePayload(timestamp: number, method: string, path: string, bodySha256: string): string {
	return `${timestamp}.${method.toUpperCase()}.${path}.${bodySha256}`;
}

async function hmacKey(secret: string, usage: 'sign' | 'verify'): Promise<unknown> {
	return subtle().importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

/**
 * The `X-CF-Signature` value for a request: `t=<now>,v1=<hex HMAC>`.
 *
 * ```ts
 * const body = JSON.stringify({ jobId, inputKey, output: { kind: 'video', format: 'mp4' } });
 * const signature = await signRenderRequest({ secret, method: 'POST', path: '/jobs', body });
 * await fetch(`${RENDER_URL}/jobs`, { method: 'POST', body, headers: { 'content-type': 'application/json', [RENDER_SIGNATURE_HEADER]: signature } });
 * ```
 */
export async function signRenderRequest(options: SignOptions): Promise<string> {
	if (typeof options.secret !== 'string' || options.secret.length === 0) throw new TypeError('render signature: secret must be a non-empty string');
	checkRequest(options);
	const timestamp = options.now ?? currentUnixSeconds();
	if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new TypeError('render signature: now must be a whole number of seconds');
	const payload = renderSignaturePayload(timestamp, options.method, options.path, await bodyHashOf(options));
	const mac = await subtle().sign('HMAC', await hmacKey(options.secret, 'sign'), encoder.encode(payload));
	return `t=${timestamp},v1=${hex(new Uint8Array(mac))}`;
}

/** Parse `t=<digits>,v1=<64 hex>[,v1=…]`; `null` when malformed. Unknown keys (future versions) are ignored. */
export function parseRenderSignature(header: string): { timestamp: number; signatures: string[] } | null {
	if (header.length > 1024) return null;
	let timestamp: number | undefined;
	const signatures: string[] = [];
	for (const part of header.split(',')) {
		const index = part.indexOf('=');
		if (index <= 0) return null;
		const key = part.slice(0, index).trim();
		const value = part.slice(index + 1).trim();
		if (key === 't') {
			if (timestamp !== undefined || !/^\d{1,12}$/u.test(value)) return null;
			timestamp = Number(value);
		} else if (key === 'v1') {
			if (!/^[0-9a-fA-F]{64}$/u.test(value)) return null;
			signatures.push(value.toLowerCase());
		}
	}
	if (timestamp === undefined || signatures.length === 0 || signatures.length > 4) return null;
	return { timestamp, signatures };
}

/**
 * Check a request's `X-CF-Signature`. Refuses (`ok: false`) a missing or
 * malformed header, a timestamp more than `toleranceSeconds` from `now`
 * (`expired`, before any HMAC work) and a signature that matches no secret
 * (`mismatch`; compared by `crypto.subtle.verify`, constant time).
 * Inside the window a captured request can be replayed as is: the render API
 * makes that harmless (`POST /jobs` is idempotent on `jobId`, `GET` reads,
 * `DELETE` cancels once), see `apps/render-worker/README.md`.
 */
export async function verifyRenderSignature(options: VerifyOptions): Promise<SignatureVerdict> {
	const secrets = (typeof options.secret === 'string' ? [options.secret] : [...options.secret]).filter((s) => typeof s === 'string' && s.length > 0);
	if (secrets.length === 0) throw new TypeError('render signature: at least one non-empty secret is required');
	checkRequest(options);
	const now = options.now ?? currentUnixSeconds();
	if (typeof now !== 'number' || !Number.isInteger(now) || now < 0) {
		throw new TypeError('render signature: now must be a finite integer >= 0');
	}
	const tolerance = options.toleranceSeconds ?? RENDER_SIGNATURE_TOLERANCE_S;
	if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0) {
		throw new TypeError('render signature: toleranceSeconds must be a finite number >= 0');
	}
	if (options.header === null || options.header === undefined || options.header === '') return { ok: false, reason: 'missing' };
	const parsed = parseRenderSignature(options.header);
	if (!parsed) return { ok: false, reason: 'malformed' };
	if (Math.abs(now - parsed.timestamp) > tolerance) return { ok: false, reason: 'expired' };
	const payload = encoder.encode(renderSignaturePayload(parsed.timestamp, options.method, options.path, await bodyHashOf(options)));
	let ok = false;
	for (const secret of secrets) {
		const key = await hmacKey(secret, 'verify');
		// Every candidate is checked (no early exit), so timing does not tell which secret or entry matched.
		for (const signature of parsed.signatures) {
			if (await subtle().verify('HMAC', key, fromHex(signature), payload)) ok = true;
		}
	}
	return ok ? { ok: true, timestamp: parsed.timestamp } : { ok: false, reason: 'mismatch' };
}
