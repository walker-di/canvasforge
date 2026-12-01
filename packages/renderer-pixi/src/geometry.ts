// The shape, gradient and camera maths live in @canvasforge/core (CF-207), so the SVG exporter
// draws from the same numbers; re-exported here for compatibility.
export {
	DEFAULT_POLYGON_POINTS,
	DEFAULT_STAR_INNER_RATIO,
	DEFAULT_STAR_POINTS,
	cameraTransform,
	clampCornerRadius,
	linearGradientLine,
	placeImage,
	shapeVertices,
	type ImagePlacement
} from '@canvasforge/core';
