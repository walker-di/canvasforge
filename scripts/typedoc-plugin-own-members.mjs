// @ts-check
// TypeDoc plugin for the CanvasForge API reference (CF-504): drops members a class or interface inherits from a
// third-party package (e.g. the ~150 `Container` members of PixiJS that `TransitionQuad extends Mesh` inherits).
// Their comments link into the PixiJS docs, which the reference does not contain, and they bury the members
// CanvasForge adds. The `extends` clause still names (and links) the base class.
import { Converter, ReflectionKind } from 'typedoc';

/** Whether a member was inherited from a declaration outside the `@canvasforge/*` packages. */
export function inheritedFromThirdParty(/** @type {import('typedoc').DeclarationReflection} */ member) {
	const from = member.inheritedFrom;
	if (!from) return false;
	// Members PixiJS mixes into `Container` carry no package name, only the External flag (declared under node_modules).
	if (member.flags.isExternal) return true;
	const pkg = from.package;
	return typeof pkg === 'string' && !pkg.startsWith('@canvasforge/');
}

/** @param {import('typedoc').Application} app */
export function load(app) {
	app.converter.on(Converter.EVENT_RESOLVE_BEGIN, (context) => {
		const project = context.project;
		for (const owner of project.getReflectionsByKind(ReflectionKind.ClassOrInterface)) {
			for (const member of [.../** @type {import('typedoc').DeclarationReflection} */ (owner).children ?? []]) {
				if (inheritedFromThirdParty(member)) project.removeReflection(member);
			}
		}
	});
}
