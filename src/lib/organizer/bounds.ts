import type { PhysicalObject, Placement, Point, Profile } from './project.ts';

export type Vector = [number, number, number];
export type Bounds = { min: Vector; max: Vector };
export type Transform = { rows: [Vector, Vector, Vector]; origin: Vector };

export const axes = [0, 1, 2] as const;
export const xy = [0, 1] as const;
export const epsilon = 1e-8;

export function vector(f: (axis: 0 | 1 | 2) => number): Vector {
	return [f(0), f(1), f(2)];
}

export function box(center: Vector, size: Vector): Bounds {
	return {
		min: vector(i => center[i] - size[i] / 2),
		max: vector(i => center[i] + size[i] / 2)
	};
}

export function union(a: Bounds, b: Bounds): Bounds {
	return {
		min: vector(i => Math.min(a.min[i], b.min[i])),
		max: vector(i => Math.max(a.max[i], b.max[i]))
	};
}

export function expand(b: Bounds, gap: Vector): Bounds {
	return { min: vector(i => b.min[i] - gap[i]), max: vector(i => b.max[i] + gap[i]) };
}

export function span(b: Bounds): Vector {
	return vector(i => b.max[i] - b.min[i]);
}

function midpoint(b: Bounds): Vector {
	return vector(i => (b.min[i] + b.max[i]) / 2);
}

// Bound the profile DAG once, including geometry outside the measured envelope.
export function objectBounds(profiles: Profile[]) {
	const byId = new Map(profiles.map(p => [p.id, p]));
	const cache = new Map<string, Bounds>();
	function planar(id: string): Bounds {
		const cached = cache.get(id);
		if (cached) return cached;
		const p = byId.get(id)!;
		let b: Bounds;
		if ('sections' in p) {
			b = p.sections.map(s => planar(s.profile)).reduce(union);
		} else if ('inputs' in p) {
			const inputs = p.inputs.map(planar);
			b = p.kind === 'union' ? inputs.reduce(union) : inputs[0]!;
		} else if ('input' in p) {
			// Shrinking, subtraction and intersection cannot grow their first operand.
			const d = p.kind === 'offset' ? Math.max(0, p.distance) : 0;
			b = expand(planar(p.input), [d, d, 0]);
		} else if (p.kind === 'polygon') {
			const ring = p.rings[0]!;
			const x = ring.map(v => v[0]);
			const y = ring.map(v => v[1]);
			b = { min: [Math.min(...x), Math.min(...y), 0], max: [Math.max(...x), Math.max(...y), 0] };
		} else {
			const [x, y] = p.center ?? [0, 0];
			let size: Vector;
			if ('depth' in p) size = [p.width, p.depth, 0];
			else if (p.kind === 'slot') size = [p.length, p.width, 0];
			else size = [2 * p.radius, (p.kind === 'hexagon' ? Math.sqrt(3) : 2) * p.radius, 0];
			b = box([x, y, 0], size);
		}
		cache.set(id, b);
		return b;
	}
	return (object: PhysicalObject) => {
		const profile = byId.get(object.profile)!;
		const height = 'sections' in profile ? profile.sections.at(-1)!.z
			: profile.kind === 'extrude' ? profile.height : object.size[2];
		const measured = box([0, 0, object.size[2] / 2], object.size);
		const outline = planar(object.profile);
		const bounds = union(measured, { min: outline.min, max: [outline.max[0], outline.max[1], height] });
		const oversized = span(bounds).some((n, i) => n > object.size[i]! + epsilon);
		// Inscribed boxes prove collisions without treating empty corners as material.
		const cores: Bounds[] = [];
		if ('width' in profile || 'radius' in profile) {
			const [w, d] = span(outline);
			const scale = profile.kind === 'rectangle' ? 1 : profile.kind === 'hexagon' ? 0.5 : Math.SQRT1_2;
			const [x, y] = profile.center ?? [0, 0];
			const origin: Vector = [x, y, height / 2];
			cores.push(box(origin, [w * scale, d * scale, height]));
			if (profile.kind === 'roundedRectangle') {
				const diameter = 2 * profile.radius;
				if (w > diameter) cores.push(box(origin, [w - diameter, d, height]));
				if (d > diameter) cores.push(box(origin, [w, d - diameter, height]));
			}
		}
		const solidBox = profile.kind === 'rectangle' && !oversized &&
			profile.width === object.size[0] && profile.depth === object.size[1];
		return { bounds, oversized, solidBox, cores };
	};
}

function trig(degrees: number): Point {
	const a = degrees * Math.PI / 180;
	return degrees % 90 === 0 ? [Math.round(Math.cos(a)), Math.round(Math.sin(a))] : [Math.cos(a), Math.sin(a)];
}

function rotationRows({ pose, rotation }: Placement, size: Vector): Transform['rows'] {
	const [c, s] = trig(rotation);
	const alongX = (size[0] >= size[1]) === (pose.kind === 'long-edge');
	const axis = pose.kind === 'tilted' ? pose.axis : alongX ? 'x' : 'y';
	const angle = pose.kind === 'flat' ? 0 : pose.kind === 'tilted' ? pose.degrees : alongX ? 90 : -90;
	const [a, b] = trig(angle);
	return axis === 'x'
		? [[c, -s * a, s * b], [s, c * a, -c * b], [0, b, a]]
		: [[c * a, -s, c * b], [s * a, c, s * b], [-b, 0, a]];
}

function dot(row: Vector, v: Vector) {
	return row[0] * v[0] + row[1] * v[1] + row[2] * v[2];
}

export function transformPoint(t: Transform, local: Vector): Vector {
	return vector(i => t.origin[i] + dot(t.rows[i], local));
}

function projectedSize(rows: Transform['rows'], size: Vector): Vector {
	return vector(i => dot(vector(j => Math.abs(rows[i][j])), size));
}

export function projectBox(t: Transform, local: Vector, size: Vector): Bounds {
	return box(transformPoint(t, local), projectedSize(t.rows, size));
}

export function projectBounds(t: Transform, b: Bounds): Bounds {
	return projectBox(t, midpoint(b), span(b));
}

export function place(p: Placement, object: PhysicalObject, local: Bounds, position: Point, bottom: number) {
	const rows = rotationRows(p, object.size);
	const size = projectedSize(rows, span(local));
	const target: Vector = [...position, bottom + size[2] / 2];
	const offset = midpoint(local);
	const transform = { rows, origin: vector(i => target[i] - dot(rows[i], offset)) };
	const aligned = rows.every(row => row.every(Number.isInteger));
	return { transform, aligned, size, bounds: box(target, size) };
}

// Parameterize by vertical rise. Intersect the three open time intervals so a
// diagonal sweep never hits a neighbour just inside its bounding rectangle.
export function intersects(a: Bounds, b: Bounds, slope: Point = [0, 0], rise = 0): boolean {
	let start = 0;
	let end = rise;
	for (const i of axes) {
		const speed = i === 2 ? 1 : slope[i];
		const near = b.min[i] - a.max[i] + epsilon;
		const far = b.max[i] - a.min[i] - epsilon;
		if (speed === 0 || rise === 0) {
			if (near >= 0 || far <= 0) return false;
		} else {
			start = Math.max(start, (speed > 0 ? near : far) / speed);
			end = Math.min(end, (speed > 0 ? far : near) / speed);
			if (end <= start) return false;
		}
	}
	return true;
}
