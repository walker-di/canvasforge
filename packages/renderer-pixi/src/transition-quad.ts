import {
	GLITCH_MAX_SHIFT,
	GLITCH_SEED,
	GLITCH_SLICE_CHANCE,
	GLITCH_SLICE_PX,
	GLITCH_SPLIT_PX,
	GLITCH_SWITCH_SPREAD,
	ZOOM_TRANSITION_SCALE,
	type TransitionUniforms
} from '@canvasforge/core';
import { GlProgram, GpuProgram, Mesh, MeshGeometry, Shader, Texture, type TextureSource } from 'pixi.js';

/**
 * CanvasForge's 2D scene transition (plan 2.3, CF-301) as one full-frame
 * PixiJS v8 quad (a `Mesh` with its own `Shader`) with a `kind` uniform, in
 * GLSL (WebGL 2) and WGSL (WebGPU). Both programs compute core
 * `transitionPixel` + `mixTransitionPixel` line for line: crossfade,
 * fade_color, slide, wipe, zoom, iris and glitch.
 *
 * The quad is drawn straight into the output render target (no filter, so
 * no intermediate input texture is taken from Pixi's texture pool at any
 * export scale). It covers the target exactly; the outgoing frame A and the
 * incoming frame B are bound as two textures (`uATexture`, `uBTexture`, the
 * renderer's two scene render textures) and sampled at output UVs, with
 * explicit level 0 (WGSL forbids implicit-derivative sampling in non-uniform
 * control flow). Blending is off: the quad writes its colour as it is.
 *
 * Every value is premultiplied (render textures hold premultiplied colour);
 * the weighted sum stays premultiplied, so transparent scene backgrounds
 * blend correctly. Lengths arrive in output px (`uSize` is the renderer's
 * CSS size, not device px), so soft edges and glitch slices look the same at
 * any resolution or export scale. The glitch pattern comes from the same
 * integer mulberry32 hash as core `glitchRandom` (32-bit unsigned integer
 * arithmetic wraps the same way in JavaScript, GLSL ES 3.0 and WGSL, and only
 * the top 24 bits are turned into a float), seeded with a constant; nothing
 * depends on a clock or on earlier frames, so any frame renders the same in
 * any order.
 */

const f = (value: number): string => {
	const text = value.toPrecision(9);
	return text.includes('.') || text.includes('e') ? text : `${text}.0`;
};
const u32 = (value: number): string => `0x${(value >>> 0).toString(16)}u`;

/** GLSL ES 3.0 vertex program: Pixi's mesh transform (global and local uniforms), plus the output UV `vUv`. */
export const TRANSITION_VERTEX_GLSL = `#version 300 es
in vec2 aPosition;
in vec2 aUV;
out vec2 vUv;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

void main(void) {
    mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
    gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
    vUv = aUV;
}
`;

/**
 * GLSL ES 3.0 fragment program. It declares `#version 300 es` itself (Pixi
 * otherwise compiles its programs as GLSL ES 1.0, which has no unsigned
 * integers for the glitch hash), so it needs a WebGL 2 context. Pixi v8
 * falls back to WebGL 1 when WebGL 2 is unavailable; the renderer then never
 * draws this quad and crossfades with sprites instead (see the renderer
 * README).
 */
export const TRANSITION_GLSL = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 finalColor;

uniform sampler2D uATexture;
uniform sampler2D uBTexture;
uniform vec4 uFadeColor;
uniform vec2 uSize;
uniform float uKind;
uniform float uDirection;
uniform float uProgress;
uniform float uSoftness;
uniform float uGlitchStep;
uniform float uGlitchIntensity;

float ramp(float edge0, float edge1, float x) {
    if (edge1 <= edge0) {
        return x < edge1 ? 0.0 : 1.0;
    }
    float t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
}

uint mulberry(uint seed) {
    uint v = seed + 0x6d2b79f5u;
    v = (v ^ (v >> 15u)) * (v | 1u);
    v ^= v + (v ^ (v >> 7u)) * (v | 61u);
    return v ^ (v >> 14u);
}

float glitchRandom(float step, float slice, uint salt) {
    uint seed = ${u32(GLITCH_SEED)} ^ ((uint(step) + 1u) * 0x9e3779b1u) ^ ((uint(slice) + 1u) * 0x85ebca6bu) ^ ((salt + 1u) * 0xc2b2ae35u);
    return float(mulberry(seed) >> 8u) / 16777216.0;
}

vec4 readA(vec2 p, bool wrap) {
    float x = wrap ? fract(p.x) : p.x;
    if (wrap && x >= 1.0) x = 0.0;
    if (x < 0.0 || x >= 1.0 || p.y < 0.0 || p.y >= 1.0) {
        return vec4(0.0);
    }
    return textureLod(uATexture, vec2(x, p.y), 0.0);
}

vec4 readB(vec2 p, bool wrap) {
    float x = wrap ? fract(p.x) : p.x;
    if (wrap && x >= 1.0) x = 0.0;
    if (x < 0.0 || x >= 1.0 || p.y < 0.0 || p.y >= 1.0) {
        return vec4(0.0);
    }
    return textureLod(uBTexture, vec2(x, p.y), 0.0);
}

vec4 splitA(vec2 p, float split, bool wrap) {
    if (split == 0.0) {
        return readA(p, wrap);
    }
    vec4 red = readA(p + vec2(split, 0.0), wrap);
    vec4 mid = readA(p, wrap);
    vec4 blue = readA(p - vec2(split, 0.0), wrap);
    return vec4(red.r, mid.g, blue.b, max(max(red.a, mid.a), blue.a));
}

vec4 splitB(vec2 p, float split, bool wrap) {
    if (split == 0.0) {
        return readB(p, wrap);
    }
    vec4 red = readB(p + vec2(split, 0.0), wrap);
    vec4 mid = readB(p, wrap);
    vec4 blue = readB(p - vec2(split, 0.0), wrap);
    return vec4(red.r, mid.g, blue.b, max(max(red.a, mid.a), blue.a));
}

void main(void) {
    vec2 uv = vUv;
    float p = uProgress;
    int kind = int(uKind + 0.5);
    int direction = int(uDirection + 0.5);
    vec2 a = uv;
    vec2 b = uv;
    float wa = 1.0;
    float wb = 0.0;
    float wc = 0.0;
    float split = 0.0;
    bool wrap = false;
    if (p <= 0.0) {
        // A itself.
    } else if (p >= 1.0) {
        wa = 0.0;
        wb = 1.0;
    } else if (kind == 0) {
        wa = 1.0 - p;
        wb = p;
    } else if (kind == 1) {
        if (p < 0.5) {
            wa = 1.0 - 2.0 * p;
            wc = 2.0 * p;
        } else {
            wa = 0.0;
            wc = 2.0 - 2.0 * p;
            wb = 2.0 * p - 1.0;
        }
    } else if (kind == 2) {
        vec2 d = direction == 0 ? vec2(1.0, 0.0) : direction == 1 ? vec2(-1.0, 0.0) : direction == 2 ? vec2(0.0, 1.0) : direction == 3 ? vec2(0.0, -1.0) : vec2(1.0, 1.0);
        b = uv - d * (p - 1.0);
        a = direction == 4 ? uv : uv - d * p;
        bool inB = b.x >= 0.0 && b.x < 1.0 && b.y >= 0.0 && b.y < 1.0;
        wb = inB ? 1.0 : 0.0;
        wa = 1.0 - wb;
    } else if (kind == 3) {
        float t;
        float lengthPx;
        if (direction == 0) {
            t = uv.x; lengthPx = uSize.x;
        } else if (direction == 1) {
            t = 1.0 - uv.x; lengthPx = uSize.x;
        } else if (direction == 2) {
            t = uv.y; lengthPx = uSize.y;
        } else if (direction == 3) {
            t = 1.0 - uv.y; lengthPx = uSize.y;
        } else {
            t = (uv.x * uSize.x + uv.y * uSize.y) / (uSize.x + uSize.y);
            lengthPx = (uSize.x + uSize.y) / ${f(Math.SQRT2)};
        }
        float soft = uSoftness / lengthPx;
        float edge = p * (1.0 + soft);
        wb = 1.0 - ramp(edge - soft, edge, t);
        wa = 1.0 - wb;
    } else if (kind == 4) {
        float scaleA = 1.0 + (${f(ZOOM_TRANSITION_SCALE)} - 1.0) * p;
        float scaleB = ${f(ZOOM_TRANSITION_SCALE)} - (${f(ZOOM_TRANSITION_SCALE)} - 1.0) * p;
        a = 0.5 + (uv - 0.5) / scaleA;
        b = 0.5 + (uv - 0.5) / scaleB;
        wa = 1.0 - p;
        wb = p;
    } else if (kind == 5) {
        vec2 offset = (uv - 0.5) * uSize;
        float distance = sqrt(offset.x * offset.x + offset.y * offset.y);
        float radius = p * (0.5 * sqrt(uSize.x * uSize.x + uSize.y * uSize.y) + uSoftness);
        wb = 1.0 - ramp(radius - uSoftness, radius, distance);
        wa = 1.0 - wb;
    } else {
        float slice = floor((uv.y * uSize.y) / ${f(GLITCH_SLICE_PX)});
        bool shifted = glitchRandom(uGlitchStep, slice, 0u) < uGlitchIntensity * ${f(GLITCH_SLICE_CHANCE)};
        float shift = shifted ? (glitchRandom(uGlitchStep, slice, 1u) * 2.0 - 1.0) * ${f(GLITCH_MAX_SHIFT)} * uGlitchIntensity : 0.0;
        float switchAt = 0.5 + (glitchRandom(uGlitchStep, slice, 2u) * 2.0 - 1.0) * ${f(GLITCH_SWITCH_SPREAD)} * uGlitchIntensity;
        a = vec2(uv.x + shift, uv.y);
        b = a;
        wb = p >= switchAt ? 1.0 : 0.0;
        wa = 1.0 - wb;
        split = (${f(GLITCH_SPLIT_PX)} * uGlitchIntensity) / uSize.x;
        wrap = true;
    }
    vec4 color = vec4(0.0);
    if (wa > 0.0) {
        color += wa * splitA(a, split, wrap);
    }
    if (wb > 0.0) {
        color += wb * splitB(b, split, wrap);
    }
    if (wc > 0.0) {
        color += wc * uFadeColor;
    }
    finalColor = color;
}
`;

/** WGSL program (vertex `mainVertex`, fragment `mainFragment`): Pixi's mesh global (group 0) and local (group 1) uniforms, the transition in group 2. */
export const TRANSITION_WGSL = `struct GlobalUniforms {
  uProjectionMatrix: mat3x3<f32>,
  uWorldTransformMatrix: mat3x3<f32>,
  uWorldColorAlpha: vec4<f32>,
  uResolution: vec2<f32>,
};

struct LocalUniforms {
  uTransformMatrix: mat3x3<f32>,
  uColor: vec4<f32>,
  uRound: f32,
};

struct TransitionUniforms {
  uFadeColor: vec4<f32>,
  uSize: vec2<f32>,
  uKind: f32,
  uDirection: f32,
  uProgress: f32,
  uSoftness: f32,
  uGlitchStep: f32,
  uGlitchIntensity: f32,
};

@group(0) @binding(0) var<uniform> globalUniforms: GlobalUniforms;
@group(1) @binding(0) var<uniform> localUniforms: LocalUniforms;
@group(2) @binding(0) var<uniform> transitionUniforms: TransitionUniforms;
@group(2) @binding(1) var uATexture: texture_2d<f32>;
@group(2) @binding(2) var uASampler: sampler;
@group(2) @binding(3) var uBTexture: texture_2d<f32>;
@group(2) @binding(4) var uBSampler: sampler;

struct VSOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn mainVertex(@location(0) aPosition: vec2<f32>, @location(1) aUV: vec2<f32>) -> VSOutput {
  let mvp = globalUniforms.uProjectionMatrix * globalUniforms.uWorldTransformMatrix * localUniforms.uTransformMatrix;
  return VSOutput(vec4<f32>((mvp * vec3<f32>(aPosition, 1.0)).xy, 0.0, 1.0), aUV);
}

fn ramp(edge0: f32, edge1: f32, x: f32) -> f32 {
  if (edge1 <= edge0) {
    return select(1.0, 0.0, x < edge1);
  }
  let t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

fn mulberry(seed: u32) -> u32 {
  var v = seed + 0x6d2b79f5u;
  v = (v ^ (v >> 15u)) * (v | 1u);
  v = v ^ (v + (v ^ (v >> 7u)) * (v | 61u));
  return v ^ (v >> 14u);
}

fn glitchRandom(step: f32, slice: f32, salt: u32) -> f32 {
  let seed = ${u32(GLITCH_SEED)} ^ ((u32(step) + 1u) * 0x9e3779b1u) ^ ((u32(slice) + 1u) * 0x85ebca6bu) ^ ((salt + 1u) * 0xc2b2ae35u);
  return f32(mulberry(seed) >> 8u) / 16777216.0;
}

fn readA(p: vec2<f32>, wrap: bool) -> vec4<f32> {
  var x = select(p.x, fract(p.x), wrap);
  if (wrap && x >= 1.0) {
    x = 0.0;
  }
  if (x < 0.0 || x >= 1.0 || p.y < 0.0 || p.y >= 1.0) {
    return vec4<f32>(0.0);
  }
  return textureSampleLevel(uATexture, uASampler, vec2<f32>(x, p.y), 0.0);
}

fn readB(p: vec2<f32>, wrap: bool) -> vec4<f32> {
  var x = select(p.x, fract(p.x), wrap);
  if (wrap && x >= 1.0) {
    x = 0.0;
  }
  if (x < 0.0 || x >= 1.0 || p.y < 0.0 || p.y >= 1.0) {
    return vec4<f32>(0.0);
  }
  return textureSampleLevel(uBTexture, uBSampler, vec2<f32>(x, p.y), 0.0);
}

fn splitA(p: vec2<f32>, split: f32, wrap: bool) -> vec4<f32> {
  if (split == 0.0) {
    return readA(p, wrap);
  }
  let red = readA(p + vec2<f32>(split, 0.0), wrap);
  let mid = readA(p, wrap);
  let blue = readA(p - vec2<f32>(split, 0.0), wrap);
  return vec4<f32>(red.r, mid.g, blue.b, max(max(red.a, mid.a), blue.a));
}

fn splitB(p: vec2<f32>, split: f32, wrap: bool) -> vec4<f32> {
  if (split == 0.0) {
    return readB(p, wrap);
  }
  let red = readB(p + vec2<f32>(split, 0.0), wrap);
  let mid = readB(p, wrap);
  let blue = readB(p - vec2<f32>(split, 0.0), wrap);
  return vec4<f32>(red.r, mid.g, blue.b, max(max(red.a, mid.a), blue.a));
}

@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let u = transitionUniforms;
  let size = u.uSize;
  let p = u.uProgress;
  let kind = i32(u.uKind + 0.5);
  let direction = i32(u.uDirection + 0.5);
  var a = uv;
  var b = uv;
  var wa = 1.0;
  var wb = 0.0;
  var wc = 0.0;
  var split = 0.0;
  var wrap = false;
  if (p <= 0.0) {
    // A itself.
  } else if (p >= 1.0) {
    wa = 0.0;
    wb = 1.0;
  } else if (kind == 0) {
    wa = 1.0 - p;
    wb = p;
  } else if (kind == 1) {
    if (p < 0.5) {
      wa = 1.0 - 2.0 * p;
      wc = 2.0 * p;
    } else {
      wa = 0.0;
      wc = 2.0 - 2.0 * p;
      wb = 2.0 * p - 1.0;
    }
  } else if (kind == 2) {
    var d = vec2<f32>(1.0, 1.0);
    if (direction == 0) {
      d = vec2<f32>(1.0, 0.0);
    } else if (direction == 1) {
      d = vec2<f32>(-1.0, 0.0);
    } else if (direction == 2) {
      d = vec2<f32>(0.0, 1.0);
    } else if (direction == 3) {
      d = vec2<f32>(0.0, -1.0);
    }
    b = uv - d * (p - 1.0);
    a = select(uv - d * p, uv, direction == 4);
    let inB = b.x >= 0.0 && b.x < 1.0 && b.y >= 0.0 && b.y < 1.0;
    wb = select(0.0, 1.0, inB);
    wa = 1.0 - wb;
  } else if (kind == 3) {
    var t = (uv.x * size.x + uv.y * size.y) / (size.x + size.y);
    var lengthPx = (size.x + size.y) / ${f(Math.SQRT2)};
    if (direction == 0) {
      t = uv.x;
      lengthPx = size.x;
    } else if (direction == 1) {
      t = 1.0 - uv.x;
      lengthPx = size.x;
    } else if (direction == 2) {
      t = uv.y;
      lengthPx = size.y;
    } else if (direction == 3) {
      t = 1.0 - uv.y;
      lengthPx = size.y;
    }
    let soft = u.uSoftness / lengthPx;
    let edge = p * (1.0 + soft);
    wb = 1.0 - ramp(edge - soft, edge, t);
    wa = 1.0 - wb;
  } else if (kind == 4) {
    let scaleA = 1.0 + (${f(ZOOM_TRANSITION_SCALE)} - 1.0) * p;
    let scaleB = ${f(ZOOM_TRANSITION_SCALE)} - (${f(ZOOM_TRANSITION_SCALE)} - 1.0) * p;
    a = 0.5 + (uv - 0.5) / scaleA;
    b = 0.5 + (uv - 0.5) / scaleB;
    wa = 1.0 - p;
    wb = p;
  } else if (kind == 5) {
    let offset = (uv - 0.5) * size;
    let distance = sqrt(offset.x * offset.x + offset.y * offset.y);
    let radius = p * (0.5 * sqrt(size.x * size.x + size.y * size.y) + u.uSoftness);
    wb = 1.0 - ramp(radius - u.uSoftness, radius, distance);
    wa = 1.0 - wb;
  } else {
    let slice = floor((uv.y * size.y) / ${f(GLITCH_SLICE_PX)});
    let shifted = glitchRandom(u.uGlitchStep, slice, 0u) < u.uGlitchIntensity * ${f(GLITCH_SLICE_CHANCE)};
    let shift = select(0.0, (glitchRandom(u.uGlitchStep, slice, 1u) * 2.0 - 1.0) * ${f(GLITCH_MAX_SHIFT)} * u.uGlitchIntensity, shifted);
    let switchAt = 0.5 + (glitchRandom(u.uGlitchStep, slice, 2u) * 2.0 - 1.0) * ${f(GLITCH_SWITCH_SPREAD)} * u.uGlitchIntensity;
    a = vec2<f32>(uv.x + shift, uv.y);
    b = a;
    wb = select(0.0, 1.0, p >= switchAt);
    wa = 1.0 - wb;
    split = (${f(GLITCH_SPLIT_PX)} * u.uGlitchIntensity) / size.x;
    wrap = true;
  }
  var color = vec4<f32>(0.0);
  if (wa > 0.0) {
    color += wa * splitA(a, split, wrap);
  }
  if (wb > 0.0) {
    color += wb * splitB(b, split, wrap);
  }
  if (wc > 0.0) {
    color += wc * u.uFadeColor;
  }
  return color;
}
`;

interface TransitionUniformValues {
	uFadeColor: Float32Array;
	uSize: Float32Array;
	uKind: number;
	uDirection: number;
	uProgress: number;
	uSoftness: number;
	uGlitchStep: number;
	uGlitchIntensity: number;
}

interface TransitionResources {
	transitionUniforms: { uniforms: TransitionUniformValues };
	uATexture: TextureSource;
	uASampler: TextureSource['style'];
	uBTexture: TextureSource;
	uBSampler: TextureSource['style'];
}

/**
 * The 2D transition as a full-frame PixiJS v8 quad (see the module comment).
 * Set the frames with {@link TransitionQuad.setFrames}, the per-frame values
 * with {@link TransitionQuad.setUniforms} and the output size with
 * {@link TransitionQuad.fitOutput}, then render it into the output target.
 * Each only writes uniform values, resource references or the transform:
 * nothing is allocated per frame. Call {@link TransitionQuad.releaseFrames}
 * before destroying the frames, so no destroyed texture stays bound.
 */
export class TransitionQuad extends Mesh<MeshGeometry, Shader> {
	private readonly values: TransitionUniformValues;
	private readonly transitionResources: TransitionResources;

	constructor() {
		const empty = Texture.EMPTY.source;
		const shader = new Shader({
			glProgram: GlProgram.from({ vertex: TRANSITION_VERTEX_GLSL, fragment: TRANSITION_GLSL, name: 'canvasforge-transition' }),
			gpuProgram: GpuProgram.from({
				vertex: { source: TRANSITION_WGSL, entryPoint: 'mainVertex' },
				fragment: { source: TRANSITION_WGSL, entryPoint: 'mainFragment' }
			}),
			resources: {
				transitionUniforms: {
					uFadeColor: { value: new Float32Array(4), type: 'vec4<f32>' },
					uSize: { value: new Float32Array([1, 1]), type: 'vec2<f32>' },
					uKind: { value: 0, type: 'f32' },
					uDirection: { value: 0, type: 'f32' },
					uProgress: { value: 0, type: 'f32' },
					uSoftness: { value: 0, type: 'f32' },
					uGlitchStep: { value: 0, type: 'f32' },
					uGlitchIntensity: { value: 0, type: 'f32' }
				},
				uATexture: empty,
				uASampler: empty.style,
				uBTexture: empty,
				uBSampler: empty.style
			}
		});
		// The unit square (positions and UVs 0..1), scaled to the output size by `fitOutput`.
		const unit = (): Float32Array => new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
		super({ geometry: new MeshGeometry({ positions: unit(), uvs: unit(), indices: new Uint32Array([0, 1, 2, 0, 2, 3]) }), shader });
		// The quad replaces every pixel of the cleared target: no blending.
		this.state.blend = false;
		this.transitionResources = shader.resources as TransitionResources;
		this.values = this.transitionResources.transitionUniforms.uniforms;
	}

	/** Outgoing (`a`) and incoming (`b`) frames: premultiplied render textures of the output size. */
	setFrames(a: TextureSource, b: TextureSource): void {
		const resources = this.transitionResources;
		if (resources.uATexture !== a) {
			resources.uATexture = a;
			resources.uASampler = a.style;
		}
		if (resources.uBTexture !== b) {
			resources.uBTexture = b;
			resources.uBSampler = b.style;
		}
	}

	/** Cover an output of `width` x `height` (CSS px of the target). */
	fitOutput(width: number, height: number): void {
		this.scale.set(width, height);
	}

	/** Copy core `transitionUniforms` into the shader's uniforms. */
	setUniforms(uniforms: TransitionUniforms): void {
		const values = this.values;
		values.uFadeColor[0] = uniforms.color[0];
		values.uFadeColor[1] = uniforms.color[1];
		values.uFadeColor[2] = uniforms.color[2];
		values.uFadeColor[3] = uniforms.color[3];
		values.uSize[0] = uniforms.widthPx;
		values.uSize[1] = uniforms.heightPx;
		values.uKind = uniforms.kindCode;
		values.uDirection = uniforms.directionCode;
		values.uProgress = uniforms.progress;
		values.uSoftness = uniforms.softnessPx;
		values.uGlitchStep = uniforms.glitchStep;
		values.uGlitchIntensity = uniforms.glitchIntensity;
	}

	/** Drop the frame references (the textures belong to the renderer). */
	releaseFrames(): void {
		const empty = Texture.EMPTY.source;
		this.setFrames(empty, empty);
	}

	/** Destroy the quad with its own geometry and shader (never the frames, which belong to the renderer). */
	override destroy(options?: Parameters<Mesh['destroy']>[0]): void {
		if (this.destroyed) return;
		const geometry = this.geometry;
		const shader = this.shader;
		this.releaseFrames();
		super.destroy(options);
		geometry.destroy();
		shader?.destroy();
	}
}
