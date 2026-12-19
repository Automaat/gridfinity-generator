import type { CrossSection, Manifold, ManifoldToplevel, Vec3 } from 'manifold-3d';
import {
	fileFormat, MAX_TRIANGLES, MAX_POINTS, scales, type Axis, type Unit, type ProfileView
} from './profile';
import { readStl } from './stl';

const rotations: Record<Axis, Vec3> = {
	Z: [0, 0, 0], '-Z': [180, 0, 0],
	X: [0, -90, 0], '-X': [0, 90, 0],
	Y: [90, 0, 0], '-Y': [-90, 0, 0]
};

export async function readStep(file: File) {
	const { importSTEP } = await import('replicad');
	const shape = await importSTEP(file);
	try {
		// A single large curved face can exhaust the triangle budget during meshing.
		const box = shape.boundingBox;
		try {
			const span = Math.max(box.width, box.height, box.depth);
			if (!Number.isFinite(span) || span > 1000) throw new Error('complex');
		} finally {
			box.delete();
		}
		const { vertices, triangles } = shape.mesh({ tolerance: 0.05, angularTolerance: 0.25 });
		if (triangles.length > MAX_TRIANGLES * 3 || vertices.length > MAX_TRIANGLES * 9) {
			throw new Error('complex');
		}
		return { vertices: new Float32Array(vertices), triangles: new Uint32Array(triangles) };
	} finally {
		shape.delete();
	}
}

async function stepMesh(file: File, convert: typeof readStep) {
	const data = await file.text();
	if (!/^\s*ISO-10303-21;/i.test(data) || !/END-ISO-10303-21;\s*$/i.test(data)) {
		throw new Error('STEP');
	}
	let count = 0;
	for (const _ of data.matchAll(/#\d+\s*=/g)) {
		if (++count > 75_000) throw new Error('complex');
	}
	if (!count) throw new Error('STEP');
	try {
		return await convert(file);
	} catch (error) {
		if (error instanceof Error && error.message === 'complex') throw error;
		throw new Error('STEP', { cause: error });
	}
}

function contours(section: CrossSection) {
	try {
		if (section.numVert() > MAX_POINTS) throw new Error('complex');
		return section.toPolygons();
	} finally {
		section.delete();
	}
}

// Coordinates share the lower-left origin of the oriented model at every height.
// Outer contours are counterclockwise, holes clockwise. Closure is implicit.
class ProfileModel {
	private oriented: Manifold | undefined;
	private height = 0;

	constructor(private source: Manifold, private format: 'stl' | 'step') {}

	orient(axis: Axis, unit: Unit): ProfileView {
		if (this.format === 'step' && unit !== 'mm') throw new Error('STEP');
		this.oriented?.delete();
		this.oriented = undefined;
		const rotated = this.source.rotate(rotations[axis]);
		try {
			const scaled = rotated.scale(scales[unit]);
			try {
				const { min, max } = scaled.boundingBox();
				const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
				this.oriented = scaled.translate(-min[0], -min[1], -min[2]);
				this.height = size[2];
				const outline = contours(this.oriented.project());
				if (!outline.length) throw new Error('mesh');
				const side = this.oriented.rotate([-90, 0, 0]);
				try {
					return { axis, units: 'mm', size, outline, side: contours(side.project()) };
				} finally {
					side.delete();
				}
			} finally {
				scaled.delete();
			}
		} finally {
			rotated.delete();
		}
	}

	slice(height: number) {
		if (!this.oriented || !Number.isFinite(height) || height < 0 || height >= this.height) {
			throw new Error('height');
		}
		return contours(this.oriented.slice(height));
	}

	dispose() {
		this.oriented?.delete();
		this.source.delete();
	}
}

export async function loadProfile(M: ManifoldToplevel, file: File, convert = readStep) {
	const format = fileFormat(file);
	const { vertices, triangles } = format === 'stl' ? await readStl(file) : await stepMesh(file, convert);
	if (!triangles.length || !vertices.every(Number.isFinite)) throw new Error('mesh');
	try {
		// STL duplicates every vertex and STEP tessellation duplicates face boundaries.
		const mesh = new M.Mesh({ numProp: 3, vertProperties: vertices, triVerts: triangles });
		const solid = new M.Manifold(mesh.merge());
		if (solid.status() !== 'NoError' || solid.isEmpty() || !(solid.volume() > 0)) {
			solid.delete();
			throw new Error('mesh');
		}
		return new ProfileModel(solid, format);
	} catch {
		throw new Error('mesh');
	}
}
