export type Point = [number, number];
export type Ring = Point[];

export function positive(n: number) {
	if (!Number.isFinite(n) || n <= 0) throw new Error('Expected a positive measurement');
	return n;
}

export function bounds(rings: Ring[]) {
	let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
	for (const ring of rings) {
		for (const [px, py] of ring) {
			x = Math.min(x, px);
			y = Math.min(y, py);
			right = Math.max(right, px);
			bottom = Math.max(bottom, py);
		}
	}
	return { x, y, width: positive(right - x), height: positive(bottom - y) };
}

export function cross(a: Point, b: Point, c: Point) {
	return (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
}

export function area(ring: Ring) {
	return ring.reduce((sum, p, i) => sum + cross([0, 0], p, ring[(i + 1) % ring.length]!), 0) / 2;
}

export function validateRing(ring: Ring) {
	positive(Math.abs(area(ring)));
	for (let i = 0; i < ring.length; i++) {
		const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
		if (a[0] === b[0] && a[1] === b[1]) throw new Error('Duplicate point');
		for (let j = i + 2; j < ring.length; j++) {
			if (i === 0 && j === ring.length - 1) continue;
			const c = ring[j]!, d = ring[(j + 1) % ring.length]!;
			if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
				Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) continue;
			if (cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0) {
				throw new Error('Crossing edges');
			}
		}
	}
}

export function referenceScale(points: Ring, mm: number) {
	if (points.length !== 2) throw new Error('Select two points');
	const [a, b] = points;
	return positive(mm) / positive(Math.hypot(a![0] - b![0], a![1] - b![1]));
}

/** Normalize all outlines together to the top left. Output is in mm, Y down. */
export function measure(rings: Ring[], scale: number, width?: number, height?: number): Ring[] {
	positive(scale);
	const box = bounds(rings);
	const sx = width === undefined ? scale : positive(width) / box.width;
	const sy = height === undefined ? scale : positive(height) / box.height;
	return rings.map(ring => {
		const result = ring.map(([x, y]): Point => [(x - box.x) * sx, (y - box.y) * sy]);
		validateRing(result);
		return result;
	});
}

export function svg(rings: Ring[], thickness?: number) {
	const { width, height } = bounds(rings);
	const attribute = thickness === undefined ? '' : ` data-thickness-mm="${positive(thickness)}"`;
	const body = measure(rings, 1).map(ring => `<polygon points="${ring.join(' ')}"/>`).join('\n');
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}"${attribute}>\n${body}\n</svg>`;
}
