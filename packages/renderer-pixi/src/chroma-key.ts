import { CHROMA_CB_709, CHROMA_CR_709, LUMA_709 } from '@canvasforge/core';
import { Filter, GlProgram, GpuProgram, defaultFilterVert, type FilterOptions } from 'pixi.js';

/**
 * CanvasForge's own chroma key filter (plan 2.3, CF-205) for PixiJS v8, with
 * a GLSL (WebGL) and a WGSL (WebGPU) program computing the same maths as
 * core `chromaKeyPixel`:
 *
 * 1. The texture sample is premultiplied: divide r, g, b by a (when a > 0).
 * 2. `d` = distance between the pixel and the key colour in the BT.709
 *    full-range CbCr plane (`Cb = (B - Y) / 1.8556`, `Cr = (R - Y) / 1.5748`,
 *    `Y = 0.2126 R + 0.7152 G + 0.0722 B`); 0 for the key itself, about 1.19
 *    at most (green against magenta). Luma is left out, so a slightly darker
 *    or brighter screen still keys; a much darker screen carries less chroma
 *    and needs a higher similarity. An achromatic key (white, black, grey:
 *    Cb = Cr = 0) cannot separate light from dark and removes every neutral
 *    pixel at once; key chromatic screens only (a luma key is not available).
 * 3. `keep = smoothstep(similarity, similarity + smoothness, d)`, a hard step
 *    (`d < similarity ? 0 : 1`) when smoothness is 0. Alpha becomes `a * keep`.
 * 4. Spill: when `spill > 0`, r, g, b move towards their luma Y by
 *    `1 - smoothstep(similarity, similarity + spill, d)`: key-tinted fringes
 *    (just above the similarity) lose their tint; colours farther than
 *    `similarity + spill` from the key keep theirs.
 * 5. Premultiply the result again.
 *
 * Parameters are `0..1` (core validates documents); similarity, smoothness
 * and spill all 0 is a no-op. The model is the one of OBS's chroma key and
 * ffmpeg's `chromakey` (a distance in a chroma plane plus a ramp); unlike
 * OBS it does not box-filter neighbouring pixels, so every output pixel
 * depends only on its own input pixel (deterministic, resolution independent).
 */

/** Options of {@link ChromaKeyFilter}. */
export interface ChromaKeyFilterOptions extends Partial<FilterOptions> {
	/** Key colour as straight `0..1` r, g, b. */
	keyColor: readonly [number, number, number];
	/** `0..1`: distance from the key below which pixels are fully removed. */
	similarity: number;
	/** `0..1`: width of the soft edge above `similarity`. */
	smoothness: number;
	/** `0..1`: width of the band above `similarity` whose colour is desaturated. */
	spill: number;
}

const f = (value: number): string => {
	const text = value.toPrecision(9);
	return text.includes('.') || text.includes('e') ? text : `${text}.0`;
};
const vec3 = (values: readonly number[]): string => values.map(f).join(', ');

/** GLSL ES 3.0 fragment program (Pixi adds the `#version` line). */
export const CHROMA_KEY_GLSL = `precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec3 uKeyColor;
uniform float uSimilarity;
uniform float uSmoothness;
uniform float uSpill;

const vec3 CB = vec3(${vec3(CHROMA_CB_709)});
const vec3 CR = vec3(${vec3(CHROMA_CR_709)});
const vec3 LUMA = vec3(${vec3(LUMA_709)});

// smoothstep(edge, edge + width, x), or a hard step when width is 0.
float ramp(float edge, float width, float x) {
    if (width <= 0.0) {
        return x < edge ? 0.0 : 1.0;
    }
    float t = clamp((x - edge) / width, 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
}

void main(void) {
    vec4 color = texture(uTexture, vTextureCoord);
    if (color.a <= 0.0) {
        finalColor = vec4(0.0);
        return;
    }
    vec3 rgb = color.rgb / color.a;
    vec2 delta = vec2(dot(rgb, CB) - dot(uKeyColor, CB), dot(rgb, CR) - dot(uKeyColor, CR));
    float d = length(delta);
    float keep = ramp(uSimilarity, uSmoothness, d);
    float desaturate = uSpill > 0.0 ? 1.0 - ramp(uSimilarity, uSpill, d) : 0.0;
    rgb = mix(rgb, vec3(dot(rgb, LUMA)), desaturate);
    float alpha = color.a * keep;
    finalColor = vec4(rgb * alpha, alpha);
}
`;

/** WGSL program (vertex `mainVertex`, fragment `mainFragment`), Pixi's filter bind group layout. */
export const CHROMA_KEY_WGSL = `struct GlobalFilterUniforms {
  uInputSize: vec4<f32>,
  uInputPixel: vec4<f32>,
  uInputClamp: vec4<f32>,
  uOutputFrame: vec4<f32>,
  uGlobalFrame: vec4<f32>,
  uOutputTexture: vec4<f32>,
};

struct ChromaKeyUniforms {
  uKeyColor: vec3<f32>,
  uSimilarity: f32,
  uSmoothness: f32,
  uSpill: f32,
};

@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;
@group(1) @binding(0) var<uniform> chromaKeyUniforms: ChromaKeyUniforms;

struct VSOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

fn filterVertexPosition(aPosition: vec2<f32>) -> vec4<f32> {
  var position = aPosition * gfu.uOutputFrame.zw + gfu.uOutputFrame.xy;
  position.x = position.x * (2.0 / gfu.uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * gfu.uOutputTexture.z / gfu.uOutputTexture.y) - gfu.uOutputTexture.z;
  return vec4<f32>(position, 0.0, 1.0);
}

fn filterTextureCoord(aPosition: vec2<f32>) -> vec2<f32> {
  return aPosition * (gfu.uOutputFrame.zw * gfu.uInputSize.zw);
}

@vertex
fn mainVertex(@location(0) aPosition: vec2<f32>) -> VSOutput {
  return VSOutput(filterVertexPosition(aPosition), filterTextureCoord(aPosition));
}

const CB = vec3<f32>(${vec3(CHROMA_CB_709)});
const CR = vec3<f32>(${vec3(CHROMA_CR_709)});
const LUMA = vec3<f32>(${vec3(LUMA_709)});

// smoothstep(edge, edge + width, x), or a hard step when width is 0.
fn ramp(edge: f32, width: f32, x: f32) -> f32 {
  if (width <= 0.0) {
    return select(1.0, 0.0, x < edge);
  }
  let t = clamp((x - edge) / width, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let color = textureSample(uTexture, uSampler, uv);
  if (color.a <= 0.0) {
    return vec4<f32>(0.0, 0.0, 0.0, 0.0);
  }
  var rgb = color.rgb / color.a;
  let key = chromaKeyUniforms.uKeyColor;
  let delta = vec2<f32>(dot(rgb, CB) - dot(key, CB), dot(rgb, CR) - dot(key, CR));
  let d = length(delta);
  let keep = ramp(chromaKeyUniforms.uSimilarity, chromaKeyUniforms.uSmoothness, d);
  var desaturate = 0.0;
  if (chromaKeyUniforms.uSpill > 0.0) {
    desaturate = 1.0 - ramp(chromaKeyUniforms.uSimilarity, chromaKeyUniforms.uSpill, d);
  }
  rgb = mix(rgb, vec3<f32>(dot(rgb, LUMA)), desaturate);
  let alpha = color.a * keep;
  return vec4<f32>(rgb * alpha, alpha);
}
`;

interface ChromaKeyUniformValues {
	uKeyColor: Float32Array;
	uSimilarity: number;
	uSmoothness: number;
	uSpill: number;
}

/**
 * Chroma key as a PixiJS v8 `Filter` (see the module comment for the maths).
 * Resolution follows the render target (`'inherit'`) unless overridden.
 */
export class ChromaKeyFilter extends Filter {
	private readonly values: ChromaKeyUniformValues;

	constructor(options: ChromaKeyFilterOptions) {
		const { keyColor, similarity, smoothness, spill, ...rest } = options;
		super({
			resolution: 'inherit',
			...rest,
			glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: CHROMA_KEY_GLSL, name: 'canvasforge-chroma-key-filter' }),
			gpuProgram: GpuProgram.from({
				vertex: { source: CHROMA_KEY_WGSL, entryPoint: 'mainVertex' },
				fragment: { source: CHROMA_KEY_WGSL, entryPoint: 'mainFragment' }
			}),
			resources: {
				chromaKeyUniforms: {
					uKeyColor: { value: new Float32Array(3), type: 'vec3<f32>' },
					uSimilarity: { value: 0, type: 'f32' },
					uSmoothness: { value: 0, type: 'f32' },
					uSpill: { value: 0, type: 'f32' }
				}
			}
		});
		this.values = (this.resources as { chromaKeyUniforms: { uniforms: ChromaKeyUniformValues } }).chromaKeyUniforms.uniforms;
		this.keyColor = keyColor;
		this.similarity = similarity;
		this.smoothness = smoothness;
		this.spill = spill;
	}

	/** Key colour, straight `0..1` r, g, b. */
	get keyColor(): [number, number, number] {
		const [r, g, b] = this.values.uKeyColor;
		return [r as number, g as number, b as number];
	}

	set keyColor(value: readonly [number, number, number]) {
		this.values.uKeyColor[0] = value[0];
		this.values.uKeyColor[1] = value[1];
		this.values.uKeyColor[2] = value[2];
	}

	get similarity(): number {
		return this.values.uSimilarity;
	}

	set similarity(value: number) {
		this.values.uSimilarity = value;
	}

	get smoothness(): number {
		return this.values.uSmoothness;
	}

	set smoothness(value: number) {
		this.values.uSmoothness = value;
	}

	get spill(): number {
		return this.values.uSpill;
	}

	set spill(value: number) {
		this.values.uSpill = value;
	}
}
