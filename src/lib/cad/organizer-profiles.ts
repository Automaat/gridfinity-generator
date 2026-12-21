import type { CrossSection, Manifold } from 'manifold-3d';
import type { Point, Project } from '../organizer/project.ts';
import type { PlannedItem } from '../organizer/plan.ts';
import { transformPoint, type Vector } from '../organizer/bounds.ts';
import { oc } from './manifold-bin.ts';

export function rounded(width: number, depth: number, r: number, segments: number) {
	const { CrossSection } = oc();
	const x = width / 2 - r, y = depth / 2 - r;
	if (r === 0) return CrossSection.square([width, depth], true);
	const corners: Point[] = [[x, y], [-x, y], [-x, -y], [x, -y]];
	return CrossSection.evenOdd([corners.flatMap(([cx, cy], i) =>
		Array.from({ length: segments / 4 + 1 }, (_, j): Point => {
			const a = i * Math.PI / 2 + 2 * Math.PI * j / segments;
			return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
		}))]);
}

// Join two rings in perimeter order, retaining every corner even when vertex counts differ.
function perimeter(ring: Point[]) {
	const first = ring.reduce((a, p, i) => p[0] > ring[a]![0] ||
		(p[0] === ring[a]![0] && p[1] > ring[a]![1]) ? i : a, 0);
	const points = [...ring.slice(first), ...ring.slice(0, first)];
	let length = 0;
	const ends = points.map(([x, y], i) => {
		const next = points[(i + 1) % points.length]!;
		length += Math.hypot(next[0] - x, next[1] - y);
		return length;
	});
	return { points, ends: ends.map(v => v / length) };
}

function loft(bottom: CrossSection, top: CrossSection, z0: number, z1: number) {
	const M = oc();
	const a = bottom.toPolygons().map(perimeter);
	const b = top.toPolygons().map(perimeter);
	if (a.length !== b.length) throw new RangeError('Loft levels need matching contours');
	const xyz: number[] = [], triangles: number[] = [];
	function cap(rings: typeof a, z: number, reverse: boolean) {
		const offset = xyz.length / 3;
		for (const ring of rings) for (const point of ring.points) xyz.push(...point, z);
		for (const [i, j, k] of M.triangulate(rings.map(r => r.points))) {
			triangles.push(offset + i, offset + (reverse ? k : j), offset + (reverse ? j : k));
		}
	}
	cap(a, z0, true);
	let low = 0, high = xyz.length / 3;
	cap(b, z1, false);
	for (const [index, left] of a.entries()) {
		const right = b[index]!;
		const n = left.points.length, m = right.points.length;
		let i = 0, j = 0;
		while (i < n || j < m) {
			const u = low + i % n, v = high + j % m;
			if ((left.ends[i] ?? Infinity) <= (right.ends[j] ?? Infinity)) {
				triangles.push(u, low + ++i % n, v);
			} else {
				triangles.push(u, high + ++j % m, v);
			}
		}
		low += n;
		high += m;
	}
	return new M.Manifold(new M.Mesh64({
		numProp: 3, vertProperties: new Float64Array(xyz), triVerts: new Uint32Array(triangles)
	}));
}

export function profiles(project: Project, segments: number) {
	const { CrossSection, Manifold } = oc();
	const byId = new Map(project.profiles.map(p => [p.id, p]));
	const cache = new Map<string, CrossSection>();
	function planar(id: string): CrossSection {
		const cached = cache.get(id);
		if (cached) return cached;
		const p = byId.get(id)!;
		let shape: CrossSection;
		if ('inputs' in p) {
			const inputs = p.inputs.map(planar);
			shape = p.kind === 'union' ? CrossSection.union(inputs)
				: p.kind === 'intersect' ? CrossSection.intersection(inputs) : CrossSection.difference(inputs);
		} else if (p.kind === 'offset') {
			shape = planar(p.input).offset(p.distance, 'Round', 2, segments);
		} else if (p.kind === 'polygon') {
			shape = CrossSection.evenOdd(p.rings);
		} else if ('input' in p || 'sections' in p) {
			throw new RangeError('Expected planar profile');
		} else {
			switch (p.kind) {
				case 'circle': case 'hexagon':
					shape = CrossSection.circle(p.radius, p.kind === 'circle' ? segments : 6);
					break;
				case 'ellipse': {
					const circle = CrossSection.circle(1, segments);
					shape = circle.scale([p.width / 2, p.depth / 2]);
					circle.delete();
					break;
				}
				case 'slot':
					shape = rounded(p.length, p.width, p.width / 2, segments);
					break;
				default:
					shape = rounded(p.width, p.depth, p.kind === 'rectangle' ? 0 : p.radius, segments);
			}
			if (p.center) {
				const shifted = shape.translate(p.center);
				shape.delete();
				shape = shifted;
			}
		}
		cache.set(id, shape);
		return shape;
	}

	function levels(item: PlannedItem) {
		const p = byId.get(item.profile)!;
		const object = project.objects.find(o => o.id === item.object)!;
		if ('sections' in p) {
			return p.sections.slice(1).map((next, i) => {
				const s = p.sections[i]!;
				return { z: s.z, end: next.z, base: planar(s.profile),
					top: p.kind === 'loft' ? planar(next.profile) : null };
			});
		}
		return [{ z: 0, end: p.kind === 'extrude' ? p.height : object.size[2],
			base: planar(p.kind === 'extrude' ? p.input : p.id), top: null }];
	}

	function objectSolid(item: PlannedItem): Manifold {
		const parts = levels(item).map(({ z, end, base, top }) => {
			if (top) return loft(base, top, z, end);
			const part = base.extrude(end - z);
			const placed = part.translate(0, 0, z);
			part.delete();
			return placed;
		});
		const object = Manifold.union(parts);
		if (object.isEmpty()) throw new RangeError(item.id + ': empty profile');
		for (const part of parts) part.delete();
		const placed = object.warp((v: Vector) => {
			const [x, y, z] = transformPoint(item.transform, v);
			v[0] = x; v[1] = y; v[2] = z;
		});
		object.delete();
		return placed;
	}
	return { levels, objectSolid, dispose: () => cache.forEach(s => s.delete()) };
}
