// Model file formats, import limits and typed errors of the 3D bridge (CF-308, plan section 2.4).

/** Model file formats the bridge reads: binary glTF, single-file glTF (JSON with embedded `data:` buffers and images), Wavefront OBJ. */
export type Model3dFormat = 'glb' | 'gltf' | 'obj';

/** MIME type the editor gives each format's asset. */
export const MODEL3D_MIME_TYPES: Readonly<Record<Model3dFormat, string>> = Object.freeze({ glb: 'model/gltf-binary', gltf: 'model/gltf+json', obj: 'model/obj' });

/** File extensions of each format (lower case, with the dot). */
export const MODEL3D_EXTENSIONS: Readonly<Record<Model3dFormat, string>> = Object.freeze({ glb: '.glb', gltf: '.gltf', obj: '.obj' });

/** `accept` attribute for a 3D model file input. */
export const MODEL3D_ACCEPT = '.glb,.gltf,.obj,model/gltf-binary,model/gltf+json,model/obj';

/** Limits applied when a model file is imported or loaded (plan section 2.4). */
export interface Model3dLimits {
	/** Largest file, bytes. Default {@link MAX_MODEL3D_BYTES} (30 MiB). */
	maxBytes: number;
	/** Most triangles a model may have. Default {@link MAX_MODEL3D_TRIANGLES} (500k). */
	maxTriangles: number;
	/** Triangle count above which a warning is reported. Default {@link WARN_MODEL3D_TRIANGLES} (200k). */
	warnTriangles: number;
	/** Largest texture side, px: bigger textures are downscaled (aspect kept). Default {@link MAX_MODEL3D_TEXTURE_SIDE} (2048). */
	maxTextureSide: number;
}

/** Largest model file: 30 MiB. */
export const MAX_MODEL3D_BYTES = 30 * 1024 * 1024;
/** Most triangles per model: 500,000. */
export const MAX_MODEL3D_TRIANGLES = 500_000;
/** Triangle count above which the bridge warns: 200,000. */
export const WARN_MODEL3D_TRIANGLES = 200_000;
/** Largest texture side after import: 2048 px. */
export const MAX_MODEL3D_TEXTURE_SIDE = 2048;

/** The default {@link Model3dLimits}. */
export const DEFAULT_MODEL3D_LIMITS: Readonly<Model3dLimits> = Object.freeze({
	maxBytes: MAX_MODEL3D_BYTES,
	maxTriangles: MAX_MODEL3D_TRIANGLES,
	warnTriangles: WARN_MODEL3D_TRIANGLES,
	maxTextureSide: MAX_MODEL3D_TEXTURE_SIDE
});

/**
 * Why a model cannot be used:
 * - `too_large`: the file is over `maxBytes`;
 * - `too_complex`: more than `maxTriangles` triangles;
 * - `unsupported`: not a GLB, single-file glTF or OBJ file;
 * - `external_resource`: a glTF that refers to files outside itself (only `data:` URIs and the GLB binary chunk are read; never the network);
 * - `decoder_missing`: a Draco or KTX2 (Basis) compressed glTF without the decoder path the bridge needs;
 * - `parse`: the file is damaged (including vertex positions that are not numbers, e.g. an OBJ face naming a vertex the file does not have);
 * - `missing_asset`: the node's asset is not in the document or not a model3d asset;
 * - `load`: the asset bytes could not be read.
 */
export type Model3dErrorCode = 'too_large' | 'too_complex' | 'unsupported' | 'external_resource' | 'decoder_missing' | 'parse' | 'missing_asset' | 'load';

/** A model that cannot be imported or drawn (see {@link Model3dErrorCode}). */
export class Model3dError extends Error {
	override readonly name = 'Model3dError';
	constructor(
		readonly code: Model3dErrorCode,
		message: string
	) {
		super(message);
	}
}

/** Something about a model worth telling the user, which does not stop it from drawing. */
export interface Model3dWarning {
	/**
	 * - `many_triangles`: over `warnTriangles` (drawing may be slow);
	 * - `texture_downscaled`: a texture was bigger than `maxTextureSide` and was scaled down;
	 * - `clip_missing`: the node's `clipName` is not a clip of the model (it is drawn in its rest pose);
	 * - `compressed_texture`: a compressed (KTX2) texture is bigger than `maxTextureSide` and cannot be scaled down here.
	 */
	readonly code: 'many_triangles' | 'texture_downscaled' | 'clip_missing' | 'compressed_texture';
	readonly message: string;
}

const GLB_MAGIC = 0x46546c67; // "glTF", little endian

/** Lower-case extension of `name` with its dot, or `''`. */
function extensionOf(name: string | undefined): string {
	const match = /\.[a-z0-9]+$/iu.exec(name ?? '');
	return match ? match[0].toLowerCase() : '';
}

/**
 * The format of a model file from its first bytes (GLB magic, a JSON object,
 * OBJ statements), then its MIME type or file name; `null` when it is none of
 * them. Pure.
 */
export function detectModel3dFormat(bytes: Uint8Array, hint: { mime?: string | undefined; name?: string | undefined } = {}): Model3dFormat | null {
	if (bytes.length >= 12 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) === GLB_MAGIC) return 'glb';
	let start = 0;
	if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) start = 3;
	while (start < bytes.length && (bytes[start] === 0x20 || bytes[start] === 0x09 || bytes[start] === 0x0a || bytes[start] === 0x0d)) start++;
	if (bytes[start] === 0x7b) return 'gltf';
	const mime = (hint.mime ?? '').toLowerCase();
	const extension = extensionOf(hint.name);
	if (mime === MODEL3D_MIME_TYPES.obj || mime === 'text/plain' || mime === '' || mime === 'application/octet-stream' || extension === '.obj') {
		const head = new TextDecoder().decode(bytes.subarray(start, Math.min(bytes.length, start + 4096)));
		if (/^(?:#[^\n]*|v|vn|vt|f|o|g|s|mtllib|usemtl)(?:\s|$)/mu.test(head) && /^v\s+[-+.\d]/mu.test(head)) return 'obj';
		if (extension === '.obj' || mime === MODEL3D_MIME_TYPES.obj) return /^\s*$/u.test(head) ? null : 'obj';
	}
	return null;
}

/** The glTF JSON of a `.gltf` file or of a GLB's JSON chunk. @throws Model3dError `parse` */
export function readGltfJson(bytes: Uint8Array, format: 'glb' | 'gltf'): Record<string, unknown> {
	let text: string;
	if (format === 'glb') {
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		if (bytes.length < 20) throw new Model3dError('parse', 'the GLB file is truncated');
		const length = view.getUint32(12, true);
		const type = view.getUint32(16, true);
		if (type !== 0x4e4f534a || 20 + length > bytes.length) throw new Model3dError('parse', 'the GLB file has no JSON chunk');
		text = new TextDecoder().decode(bytes.subarray(20, 20 + length));
	} else {
		text = new TextDecoder().decode(bytes);
	}
	try {
		const json: unknown = JSON.parse(text);
		if (typeof json !== 'object' || json === null || Array.isArray(json)) throw new Error('not an object');
		return json as Record<string, unknown>;
	} catch (error) {
		throw new Model3dError('parse', `the glTF JSON cannot be read: ${error instanceof Error ? error.message : String(error)}`);
	}
}

/**
 * Check a glTF document before parsing (D14: render bundles are
 * self-contained, nothing is fetched): every `buffers[].uri` and
 * `images[].uri` must be a `data:` URI (or absent: the GLB binary chunk or a
 * buffer view), and compressed extensions need their decoder.
 * @throws Model3dError `external_resource` or `decoder_missing`
 */
export function checkGltfJson(json: Record<string, unknown>, decoders: { draco: boolean; basis: boolean }): void {
	for (const key of ['buffers', 'images'] as const) {
		const list = json[key];
		if (!Array.isArray(list)) continue;
		for (const [index, item] of list.entries()) {
			const uri = (item as { uri?: unknown } | null)?.uri;
			if (uri === undefined) continue;
			if (typeof uri !== 'string' || !uri.startsWith('data:')) {
				throw new Model3dError('external_resource', `${key}[${index}] refers to a file outside the model ("${String(uri).slice(0, 80)}"); use a .glb or a .gltf with embedded data`);
			}
		}
	}
	const extensions = new Set([...(Array.isArray(json['extensionsUsed']) ? json['extensionsUsed'] : []), ...(Array.isArray(json['extensionsRequired']) ? json['extensionsRequired'] : [])].map(String));
	if (extensions.has('KHR_draco_mesh_compression') && !decoders.draco) throw new Model3dError('decoder_missing', 'the model uses Draco compression and no dracoPath was given to createModel3dBridge');
	if (extensions.has('KHR_texture_basisu') && !decoders.basis) throw new Model3dError('decoder_missing', 'the model uses KTX2 (Basis) textures and no basisPath was given to createModel3dBridge');
}
