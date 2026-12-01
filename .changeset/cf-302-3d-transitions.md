---
'@canvasforge/core': minor
'@canvasforge/renderer-pixi': minor
---

CF-302: 3D scene transitions. Core adds the reference geometry of `cube3d`, `flip3d` and `door3d` (`transition3dGeometry`: per face, camera-space corners, projected corners with the perspective divisor `w`, culling, shade and draw order; `transition3dPixel`, the inverse mapping from an output pixel to the face that covers it; `mixTransition3dPixel`; `isTransition3d`, `TRANSITION_3D_KINDS` and the camera and shade constants). The Pixi renderer draws them with `TransitionMesh3d`, a perspective-projected mesh of textured quads (GLSL ES 3.0 and WGSL, perspective-correct through per-vertex `w`, premultiplied, no 3D library) instead of a crossfade; a WebGL 1 context still crossfades them.
