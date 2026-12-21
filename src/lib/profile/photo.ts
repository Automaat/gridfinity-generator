import { area, cross, type Point, type Ring } from './profile.ts';

export interface Raster {
	width: number;
	height: number;
	data: Uint8ClampedArray;
}

function check({ width, height, data }: Raster) {
	if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 2048) ||
		data.length !== width * height * 4) throw new Error('Invalid raster');
}

function brightness(image: Raster) {
	check(image);
	const values = new Uint8Array(image.width * image.height);
	const histogram = new Uint32Array(256);
	for (let i = 0; i < values.length; i++) {
		const j = i * 4, d = image.data;
		const grey = (d[j]! + d[j + 1]! + d[j + 2]!) / 3;
		const value = Math.round(255 - (255 - grey) * d[j + 3]! / 255);
		values[i] = value;
		histogram[value] = histogram[value]! + 1;
	}
	function percentile(fraction: number) {
		let remaining = values.length * fraction;
		for (let i = 0; i < histogram.length; i++) {
			remaining -= histogram[i]!;
			if (remaining <= 0) return i;
		}
		return 255;
	}
	return { values, percentile };
}

// Each component begins at its uppermost leftmost foreground pixel.
function components(mask: Uint8Array, width: number, visit: (pixels: Int32Array) => void) {
	const queue = new Int32Array(mask.length);
	for (let start = 0; start < mask.length; start++) {
		if (mask[start] !== 1) continue;
		let end = 0;
		function add(i: number) {
			if (mask[i] !== 1) return;
			mask[i] = 2;
			queue[end++] = i;
		}
		add(start);
		for (let n = 0; n < end; n++) {
			const i = queue[n]!;
			if (i % width) add(i - 1);
			if ((i + 1) % width) add(i + 1);
			add(i - width);
			add(i + width);
		}
		if (end >= Math.max(12, mask.length / 3000)) visit(queue.subarray(0, end));
	}
}

function distance(a: Point, b: Point) {
	return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** Find diagonally opposite extremes of the largest bright region. */
export function detectPaper(image: Raster): Ring | null {
	const { values, percentile } = brightness(image);
	const high = percentile(0.9), low = percentile(0.1);
	if (high - low < 30) return null;
	const { width, height } = image;
	let largest = values.length * 0.12;
	let corners: Ring = [];
	components(values.map(v => Number(v > low + (high - low) * 0.65)), width, pixels => {
		if (pixels.length <= largest) return;
		largest = pixels.length;
		function extreme(score: (point: Point) => number) {
			let best: Point = [0, 0], maximum = -Infinity;
			for (const i of pixels) {
				const p: Point = [i % width + 0.5, Math.floor(i / width) + 0.5];
				const value = score(p);
				if (value > maximum) {
					best = p;
					maximum = value;
				}
			}
			return best;
		}
		const first = extreme(p => -p[0] - p[1]);
		const a = extreme(p => distance(p, first));
		const c = extreme(p => distance(p, a));
		const b = extreme(p => -cross(a, c, p));
		const d = extreme(p => cross(a, c, p));
		corners = [a, b, c, d];
		const start = corners.reduce((best, p, i) =>
			p[0] + p[1] < corners[best]![0] + corners[best]![1] ? i : best, 0);
		corners = corners.slice(start).concat(corners.slice(0, start));
	});
	if (corners.length !== 4 || area(corners) < largest * 0.82 ||
		corners.some(([x, y]) => x < 1 || y < 1 || x > width - 1 || y > height - 1)) return null;
	const cx = corners.reduce((s, p) => s + p[0], 0) / 4;
	const cy = corners.reduce((s, p) => s + p[1], 0) / 4;
	return corners.map(([x, y]): Point => [x + Math.sign(x - cx) / 2, y + Math.sign(y - cy) / 2]);
}

/** Inverse map a rectangular A4 sampling grid into the source quadrilateral. */
export function rectify(image: Raster, corners: Ring, landscape?: boolean) {
	check(image);
	if (corners.length !== 4 || corners.some((p, i) =>
		!(p[0] >= 0 && p[0] <= image.width && p[1] >= 0 && p[1] <= image.height &&
			cross(p, corners[(i + 1) % 4]!, corners[(i + 2) % 4]!) > 1))) {
		throw new Error('Invalid paper corners');
	}
	const a = corners[0]!, b = corners[1]!, c = corners[2]!, d = corners[3]!;
	const wide = landscape ?? (distance(a, b) + distance(c, d) > distance(a, d) + distance(b, c));
	const width = (wide ? 297 : 210) * 4, height = (wide ? 210 : 297) * 4;
	const data = new Uint8ClampedArray(width * height * 4);
	const det = cross(c, b, d);
	const dx = a[0] - b[0] + c[0] - d[0], dy = a[1] - b[1] + c[1] - d[1];
	const g = (dx * (d[1] - c[1]) - dy * (d[0] - c[0])) / det;
	const h = (dy * (b[0] - c[0]) - dx * (b[1] - c[1])) / det;
	for (let y = 0; y < height; y++) {
		const v = (y + 0.5) / height;
		for (let x = 0; x < width; x++) {
			const u = (x + 0.5) / width;
			const k = 1 / (g * u + h * v + 1);
			const s = (1 - u - v) * k, t = u * (1 + g) * k, w = v * (1 + h) * k;
			const px = Math.floor(s * a[0] + t * b[0] + w * d[0]);
			const py = Math.floor(s * a[1] + t * b[1] + w * d[1]);
			const j = (py * image.width + px) * 4;
			for (let channel = 0; channel < 4; channel++) {
				data[(y * width + x) * 4 + channel] = image.data[j + channel]!;
			}
		}
	}
	return { width, height, data, scale: 0.25 };
}

// Split a closed contour at opposite points before Douglas–Peucker simplification.
export function simplify(points: Ring, tolerance: number, limit = 511): Ring {
	const keep = new Set([0, points.length - 1]);
	const stack = [[0, points.length - 1]];
	while (stack.length) {
		const pair = stack.pop()!, start = pair[0]!, end = pair[1]!;
		const a = points[start]!, b = points[end]!;
		let far = tolerance, split = start;
		const length = distance(a, b);
		for (let i = start + 1; i < end; i++) {
			const p = points[i]!;
			const error = length ? Math.abs(cross(a, b, p)) / length : distance(a, p);
			if (error > far) {
				split = i;
				far = error;
			}
		}
		if (split !== start) {
			keep.add(split);
			if (keep.size > limit + 1) throw new RangeError('Outline too complex');
			stack.push([start, split], [split, end]);
		}
	}
	return points.filter((_, i) => keep.has(i) && i < points.length - 1);
}

// Follow pixel edges clockwise, keeping foreground on the right.
function outline(mask: Uint8Array, width: number, start: number) {
	const x0 = start % width, y0 = Math.floor(start / width);
	let x = x0, y = y0, direction = 0;
	const steps: Point[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
	const ring: Ring = [[x, y]];
	do {
		const [dx, dy] = steps[direction]!;
		x += dx;
		y += dy;
		const next = (direction + 1) % 4;
		const rightX = x + Math.min(dx, 0) - Math.max(dy, 0);
		const rightY = y + Math.min(dy, 0) + Math.min(dx, 0);
		const leftX = rightX + dy, leftY = rightY - dx;
		const right = rightX >= 0 && rightX < width && mask[rightY * width + rightX];
		const left = leftX >= 0 && leftX < width && mask[leftY * width + leftX];
		if (!right || left) {
			ring.push([x, y]);
			direction = !right ? next : (direction + 3) % 4;
		}
		if (ring.length > 30000) throw new Error('Outline too complex');
	} while (x !== x0 || y !== y0);
	return ring;
}

// Local variation excludes the contrast between broad regions of solid colour.
// Sample a few pixels apart because rectification can repeat source pixels.
function noiseFloor(values: Uint8Array, width: number) {
	const differences = new Uint32Array(256);
	let samples = 0;
	for (let i = 3; i < values.length; i++) {
		if (i % width < 3) continue;
		const delta = Math.abs(values[i]! - values[i - 3]!);
		differences[delta] = differences[delta]! + 1;
		samples++;
	}
	let remaining = samples * 0.75;
	for (let delta = 0; delta < differences.length; delta++) {
		remaining -= differences[delta]!;
		if (remaining <= 0) return 2.5 * delta;
	}
	return 0;
}

/** Trace outer silhouettes. A larger contrast cutoff excludes more shadow. */
export function trace(image: Raster, contrast?: number, tolerance = 2.5): Ring[] {
	const { values, percentile } = brightness(image);
	const paper = percentile(0.9);
	const { width, height } = image;
	const cutoff = contrast ?? Math.max(8, noiseFloor(values, width), (paper - percentile(0.02)) * 0.48);
	const mask = values.map(v => Number(paper - v >= cutoff));
	const rings: Ring[] = [];
	components(mask, width, pixels => {
		if (pixels.some(i => i < width || i >= (height - 1) * width ||
			i % width === 0 || i % width === width - 1)) return;
		const ring = simplify(outline(mask, width, pixels[0]!), tolerance);
		if (ring.length >= 3 && area(ring) > 0) rings.push(ring);
		if (rings.length > 64) throw new Error('Too many outlines');
	});
	return rings;
}
