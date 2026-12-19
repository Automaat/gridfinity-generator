import { basicFaceExtrusion, makeFace, makePolygon, makeSolid, Vector, type Shape3D } from 'replicad';
import type { CrossSection, Manifold } from 'manifold-3d';
import type { Project } from '../organizer/project.ts';
import type { OrganizerOptions } from '../organizer/supports.ts';
import { buildBin } from './gridfinity.ts';
import { buildOrganizer } from './organizer.ts';

function join(parts: Shape3D[]) {
	const [first, ...rest] = parts;
	if (!first) throw new RangeError('Empty support');
	return rest.reduce((a, b) => a.fuse(b), first);
}

function prism(section: CrossSection, bottom: number, top: number) {
	const parts = section.decompose().map(part => {
		const [outer, ...holes] = part.toPolygons().map(ring =>
			makePolygon(ring.map(([x, y]) => [x, y, bottom])).outerWire());
		part.delete();
		return basicFaceExtrusion(makeFace(outer!, holes), new Vector([0, 0, top - bottom]));
	});
	return join(parts);
}

// Only oblique sweep tools need general planar faces. The shell and vertical
// supports stay native OpenCascade extrusions throughout the STEP path.
function tool(solid: Manifold) {
	const parts = solid.decompose().map(part => {
		const simplified = part.simplify(1e-6);
		const mesh = simplified.getMesh64();
		simplified.delete();
		part.delete();
		const faces = [];
		for (let i = 0; i < mesh.triVerts.length; i += 3) {
			faces.push(makePolygon([0, 1, 2].map(j => {
				const k = mesh.triVerts[i + j]! * mesh.numProp;
				const v = mesh.vertProperties;
				return [v[k]!, v[k + 1]!, v[k + 2]!];
			})));
		}
		return makeSolid(faces).simplify();
	});
	solid.delete();
	return join(parts);
}

export function buildOrganizerOCCT(project: Project, options: OrganizerOptions = {}) {
	return buildOrganizer<Shape3D>(project, options, {
		shell: buildBin, prism, tool,
		fuse: (a, b) => a.fuse(b),
		cut: (a, b) => a.cut(b)
	}, 32);
}
