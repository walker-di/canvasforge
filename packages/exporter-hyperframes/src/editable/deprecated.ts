// Deprecated names of mode 2 (CF-402). The editable export first drove its motion with a GSAP
// timeline; it now writes Web Animations (owner decision 2026-12-03), and its API dropped the GSAP
// names. These aliases stay for one release and will be removed in the next minor version.
import { EDITABLE_RASTER_MAX_FRAMES, exportEditableProject, type EditableExportOptions, type EditableExportProgress, type EditableRasterMask, type EditableRasterRequest, type EditableRasterizer } from './project.js';
import { planEditableExport, type EditableBlendIsolation, type EditableExportPlan, type EditableTransitionFallback, type EditableUnsupportedNode, type EditableUnsupportedReason } from './support.js';

/** @deprecated Use {@link exportEditableProject} (same function; the project no longer uses GSAP). */
export const exportGsapProject = exportEditableProject;
/** @deprecated Use {@link planEditableExport}. */
export const planGsapExport = planEditableExport;
/** @deprecated Use {@link EDITABLE_RASTER_MAX_FRAMES}. */
export const GSAP_RASTER_MAX_FRAMES = EDITABLE_RASTER_MAX_FRAMES;
/** @deprecated Use {@link EditableExportOptions}. */
export type GsapExportOptions = EditableExportOptions;
/** @deprecated Use {@link EditableExportProgress}. */
export type GsapExportProgress = EditableExportProgress;
/** @deprecated Use {@link EditableRasterMask}. */
export type GsapRasterMask = EditableRasterMask;
/** @deprecated Use {@link EditableRasterRequest}. */
export type GsapRasterRequest = EditableRasterRequest;
/** @deprecated Use {@link EditableRasterizer}. */
export type GsapRasterizer = EditableRasterizer;
/** @deprecated Use {@link EditableExportPlan}. */
export type GsapExportPlan = EditableExportPlan;
/** @deprecated Use {@link EditableUnsupportedNode}. */
export type GsapUnsupportedNode = EditableUnsupportedNode;
/** @deprecated Use {@link EditableUnsupportedReason}. */
export type GsapUnsupportedReason = EditableUnsupportedReason;
/** @deprecated Use {@link EditableTransitionFallback}. */
export type GsapTransitionFallback = EditableTransitionFallback;
/** @deprecated Use {@link EditableBlendIsolation}. */
export type GsapBlendIsolation = EditableBlendIsolation;
