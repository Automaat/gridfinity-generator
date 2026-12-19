import type { Point } from './schema.ts';

function turn(a: Point, b: Point, c: Point) {
	return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function intersects(a: Point, b: Point, c: Point, d: Point) {
	if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
		Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) return false;
	return turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0;
}

function contains(ring: Point[], [x, y]: Point) {
	let inside = false;
	for (let i = 0; i < ring.length; i++) {
		const [ax, ay] = ring[i]!;
		const [bx, by] = ring[(i + 1) % ring.length]!;
		if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
	}
	return inside;
}

export function ringError(rings: Point[][]): [number[], string] | undefined {
	for (const [i, ring] of rings.entries()) {
		for (const [j, a] of ring.entries()) {
			const b = ring[(j + 1) % ring.length]!;
			const c = ring[(j + 2) % ring.length]!;
			if (a[0] === b[0] && a[1] === b[1]) return [[i, j], 'Remove duplicate vertex'];
			if (turn(a, b, c) === 0 && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0) {
				return [[i, j], 'Adjacent edges double back'];
			}
			for (let k = 0; k <= i; k++) {
				const other = rings[k]!;
				for (let n = 0; n < other.length; n++) {
					if (k === i && (n >= j - 1 || (j === ring.length - 1 && n === 0))) continue;
					if (intersects(a, b, other[n]!, other[(n + 1) % other.length]!)) {
						return [[i, j], 'Polygon edges must not cross or touch'];
					}
				}
			}
		}
		if (i && !contains(rings[0]!, ring[0]!)) return [[i], 'Hole must lie inside outer ring'];
		for (let k = 1; k < i; k++) {
			const other = rings[k]!;
			if (contains(other, ring[0]!) || contains(ring, other[0]!)) return [[i], 'Holes cannot nest'];
		}
	}
	return undefined;
}
