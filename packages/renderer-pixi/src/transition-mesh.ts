import { TRANSITION_3D_MAX_FACES, type Transition3dGeometry } from '@canvasforge/core';
import { Buffer, BufferUsage, Geometry, GlProgram, GpuProgram, Mesh, Shader, Texture, type TextureSource } from 'pixi.js';

/**
 * CanvasForge's 3D scene transitions (plan 2.3, CF-302: `cube3d`, `flip3d`,
 * `door3d`) as one perspective-projected PixiJS v8 mesh: up to three
 * textured quads (faces), in GLSL ES 3.0 (WebGL 2) and WGSL (WebGPU), with no
 * 3D library. The geometry is core `transition3dGeometry`, computed in
 * JavaScript; this mesh only uploads it.
 *
 * Each face is a quad whose four vertices carry the projected corner (output
 * UV, scaled to the output size by the mesh transform), the frame UV it shows
 * and, per vertex, `vec3(w, frame, shade)`: the perspective divisor `w`,
 * which frame the face samples (0 = A, 1 = B) and the face's shade. The
 * vertex program puts the corner at clip position `(clip.xy * w, 0, w)`, so
 * the GPU divides it back to the projected corner and interpolates the frame
 * UV perspective-correctly (true perspective, no subdivision), exactly as
 * core `transition3dPixel` maps an output pixel back onto a face. The fragment
 * program samples the face's frame at explicit level 0 and multiplies its
 * premultiplied RGB (not alpha) by the shade.
 *
 * Faces are drawn in core's order (back to front) with blending off: a face
 * replaces what is behind it, as core specifies (opaque cards). The target is
 * cleared to transparent first, so pixels no face covers stay transparent.
 * A hidden face (culled, edge-on or unused) gets four identical vertices and
 * draws nothing. There is no depth buffer; draw order alone decides overlap.
 *
 * Buffers are created once (12 vertices, 18 indices); every frame only
 * rewrites their values and marks them for upload, so nothing is allocated
 * per frame. On a restored WebGL context or a new WebGPU device, Pixi
 * re-uploads them from the same arrays.
 */

/** GLSL ES 3.0 vertex program: Pixi's mesh transform, the homogeneous `w` and the varyings. */
export const TRANSITION_3D_VERTEX_GLSL = `#version 300 es
in vec2 aPosition;
in vec2 aUV;
in vec3 aFace;
out vec2 vUv;
out vec2 vFace;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

void main(void) {
    mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
    vec2 clip = (mvp * vec3(aPosition, 1.0)).xy;
    float w = aFace.x;
    gl_Position = vec4(clip * w, 0.0, w);
    vUv = aUV;
    vFace = aFace.yz;
}
`;

/** GLSL ES 3.0 fragment program (WebGL 2 only, like the 2D quad's; WebGL 1 crossfades instead). */
export const TRANSITION_3D_GLSL = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vFace;
out vec4 finalColor;

uniform sampler2D uATexture;
uniform sampler2D uBTexture;

void main(void) {
    vec4 a = textureLod(uATexture, vUv, 0.0);
    vec4 b = textureLod(uBTexture, vUv, 0.0);
    vec4 color = vFace.x < 0.5 ? a : b;
    finalColor = vec4(color.rgb * vFace.y, color.a);
}
`;

/** WGSL program (vertex `mainVertex`, fragment `mainFragment`): Pixi's mesh global (group 0) and local (group 1) uniforms, the frames in group 2. */
export const TRANSITION_3D_WGSL = `struct GlobalUniforms {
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

@group(0) @binding(0) var<uniform> globalUniforms: GlobalUniforms;
@group(1) @binding(0) var<uniform> localUniforms: LocalUniforms;
@group(2) @binding(0) var uATexture: texture_2d<f32>;
@group(2) @binding(1) var uASampler: sampler;
@group(2) @binding(2) var uBTexture: texture_2d<f32>;
@group(2) @binding(3) var uBSampler: sampler;

struct VSOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) face: vec2<f32>,
};

@vertex
fn mainVertex(@location(0) aPosition: vec2<f32>, @location(1) aUV: vec2<f32>, @location(2) aFace: vec3<f32>) -> VSOutput {
  let mvp = globalUniforms.uProjectionMatrix * globalUniforms.uWorldTransformMatrix * localUniforms.uTransformMatrix;
  let clip = (mvp * vec3<f32>(aPosition, 1.0)).xy;
  let w = aFace.x;
  return VSOutput(vec4<f32>(clip * w, 0.0, w), aUV, aFace.yz);
}

@fragment
fn mainFragment(@location(0) uv: vec2<f32>, @location(1) face: vec2<f32>) -> @location(0) vec4<f32> {
  let a = textureSampleLevel(uATexture, uASampler, uv, 0.0);
  let b = textureSampleLevel(uBTexture, uBSampler, uv, 0.0);
  let color = select(b, a, face.x < 0.5);
  return vec4<f32>(color.rgb * face.y, color.a);
}
`;

interface Transition3dResources {
	uATexture: TextureSource;
	uASampler: TextureSource['style'];
	uBTexture: TextureSource;
	uBSampler: TextureSource['style'];
}

const VERTICES = TRANSITION_3D_MAX_FACES * 4;

/**
 * The 3D transitions as a perspective-projected PixiJS v8 mesh (see the
 * module comment). Set the frames with {@link TransitionMesh3d.setFrames},
 * the faces with {@link TransitionMesh3d.setGeometry} and the output size with
 * {@link TransitionMesh3d.fitOutput}, then render it into the output target.
 * Call {@link TransitionMesh3d.releaseFrames} before destroying the frames.
 */
export class TransitionMesh3d extends Mesh<Geometry, Shader> {
	private readonly positions: Float32Array;
	private readonly uvs: Float32Array;
	private readonly faceData: Float32Array;
	private readonly frameResources: Transition3dResources;

	constructor() {
		const empty = Texture.EMPTY.source;
		const shader = new Shader({
			glProgram: GlProgram.from({ vertex: TRANSITION_3D_VERTEX_GLSL, fragment: TRANSITION_3D_GLSL, name: 'canvasforge-transition-3d' }),
			gpuProgram: GpuProgram.from({
				vertex: { source: TRANSITION_3D_WGSL, entryPoint: 'mainVertex' },
				fragment: { source: TRANSITION_3D_WGSL, entryPoint: 'mainFragment' }
			}),
			resources: { uATexture: empty, uASampler: empty.style, uBTexture: empty, uBSampler: empty.style }
		});
		const positions = new Float32Array(VERTICES * 2);
		const uvs = new Float32Array(VERTICES * 2);
		const faceData = new Float32Array(VERTICES * 3);
		const indices = new Uint32Array(TRANSITION_3D_MAX_FACES * 6);
		for (let face = 0; face < TRANSITION_3D_MAX_FACES; face++) {
			const base = face * 4;
			indices.set([base, base + 1, base + 2, base, base + 2, base + 3], face * 6);
		}
		// Explicit buffers: a plain typed array would get a vertex buffer without COPY_DST, which WebGPU cannot rewrite.
		const vertexBuffer = (data: Float32Array, label: string): Buffer => new Buffer({ data, label, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST });
		const geometry = new Geometry({
			attributes: {
				aPosition: { buffer: vertexBuffer(positions, 'transition-3d-positions'), format: 'float32x2' },
				aUV: { buffer: vertexBuffer(uvs, 'transition-3d-uvs'), format: 'float32x2' },
				aFace: { buffer: vertexBuffer(faceData, 'transition-3d-faces'), format: 'float32x3' }
			},
			indexBuffer: indices
		});
		super({ geometry, shader });
		// Faces replace what is behind them (core: opaque cards), drawn back to front.
		this.state.blend = false;
		this.positions = positions;
		this.uvs = uvs;
		this.faceData = faceData;
		this.frameResources = shader.resources as Transition3dResources;
	}

	/** Outgoing (`a`) and incoming (`b`) frames: premultiplied render textures of the output size. */
	setFrames(a: TextureSource, b: TextureSource): void {
		const resources = this.frameResources;
		if (resources.uATexture !== a) {
			resources.uATexture = a;
			resources.uASampler = a.style;
		}
		if (resources.uBTexture !== b) {
			resources.uBTexture = b;
			resources.uBSampler = b.style;
		}
	}

	/** Cover an output of `width` x `height` (CSS px of the target): positions are output UV. */
	fitOutput(width: number, height: number): void {
		this.scale.set(width, height);
	}

	/** Copy core `transition3dGeometry` into the vertex buffers (no allocation). */
	setGeometry(geometry: Transition3dGeometry): void {
		const { positions, uvs, faceData } = this;
		for (let index = 0; index < TRANSITION_3D_MAX_FACES; index++) {
			const face = geometry.faces[index];
			const drawn = index < geometry.faceCount && face !== undefined && face.visible;
			for (let corner = 0; corner < 4; corner++) {
				const vertex = index * 4 + corner;
				if (!drawn || !face) {
					// Four identical vertices: zero area, nothing drawn.
					positions[vertex * 2] = positions[vertex * 2 + 1] = 0;
					uvs[vertex * 2] = uvs[vertex * 2 + 1] = 0;
					faceData[vertex * 3] = 1;
					faceData[vertex * 3 + 1] = faceData[vertex * 3 + 2] = 0;
					continue;
				}
				const corners = face.corners;
				positions[vertex * 2] = corners[corner * 3] as number;
				positions[vertex * 2 + 1] = corners[corner * 3 + 1] as number;
				uvs[vertex * 2] = corner === 1 || corner === 2 ? face.u1 : face.u0;
				uvs[vertex * 2 + 1] = corner >= 2 ? face.v1 : face.v0;
				faceData[vertex * 3] = corners[corner * 3 + 2] as number;
				faceData[vertex * 3 + 1] = face.frame;
				faceData[vertex * 3 + 2] = face.shade;
			}
		}
		const g = this.geometry;
		g.getBuffer('aPosition').update();
		g.getBuffer('aUV').update();
		g.getBuffer('aFace').update();
	}

	/** Drop the frame references (the textures belong to the renderer). */
	releaseFrames(): void {
		const empty = Texture.EMPTY.source;
		this.setFrames(empty, empty);
	}

	/** Destroy the mesh with its own geometry and shader (never the frames, which belong to the renderer). */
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
