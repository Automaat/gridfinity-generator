import sharp from 'sharp';
import type { previewOrganizer } from '../lib/cad/organizer-export.ts';
import type { BinMesh } from '../lib/cad/mesh-util.ts';

const width = 800, height = 600;
type Color = [number, number, number];

// Orthographic camera at (+X, -Y, +Z). Depth increases toward the eye.
function project(x: number, y: number, z: number) {
	return { x: (x + y) / Math.SQRT2, y: (x - y - 2 * z) / Math.sqrt(6), depth: x - y + z };
}

export async function render(scene: ReturnType<typeof previewOrganizer>) {
	const parts: { mesh: BinMesh; color: Color }[] = [{ mesh: scene.bin, color: [54, 135, 174] }];
	for (const { mesh } of scene.inserts) parts.push({ mesh, color: [56, 179, 147] });
	for (const { mesh } of scene.objects) parts.push({ mesh, color: [238, 158, 69] });
	let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
	for (const { mesh: { vertices: v } } of parts) {
		for (let i = 0; i < v.length; i += 3) {
			const p = project(v[i]!, v[i + 1]!, v[i + 2]!);
			left = Math.min(left, p.x);
			right = Math.max(right, p.x);
			top = Math.min(top, p.y);
			bottom = Math.max(bottom, p.y);
		}
	}
	const scale = 0.9 * Math.min(width / (right - left), height / (bottom - top));
	const pixels = Buffer.alloc(width * height * 3, 247);
	const depth = new Float64Array(width * height).fill(-Infinity);
	for (const { mesh: { vertices: v, triangles, normals }, color } of parts) {
		function vertex(index: number) {
			const i = 3 * triangles[index]!;
			const p = project(v[i]!, v[i + 1]!, v[i + 2]!);
			const light = 0.64 + 0.35 * normals[i + 2]! - 0.23 * normals[i + 1]! - 0.12 * normals[i]!;
			return {
				x: width / 2 + scale * (p.x - (left + right) / 2),
				y: height / 2 + scale * (p.y - (top + bottom) / 2),
				depth: p.depth, light
			};
		}
		for (let i = 0; i < triangles.length; i += 3) {
			const a = vertex(i), b = vertex(i + 1), c = vertex(i + 2);
			const dx = b.x - a.x, dy = b.y - a.y, ex = c.x - a.x, ey = c.y - a.y;
			const det = dx * ey - dy * ex;
			if (Math.abs(det) < 1e-8) continue;
			const endX = Math.max(a.x, b.x, c.x), endY = Math.max(a.y, b.y, c.y);
			for (let y = Math.ceil(Math.min(a.y, b.y, c.y)); y <= endY; y++) {
				for (let x = Math.ceil(Math.min(a.x, b.x, c.x)); x <= endX; x++) {
					const u = ((x - a.x) * ey - (y - a.y) * ex) / det;
					const w = ((y - a.y) * dx - (x - a.x) * dy) / det;
					const t = 1 - u - w;
					if (Math.min(u, w, t) < -1e-8) continue;
					const z = a.depth * t + b.depth * u + c.depth * w;
					const pos = y * width + x;
					if (z <= depth[pos]!) continue;
					depth[pos] = z;
					const shade = a.light * t + b.light * u + c.light * w;
					for (let k = 0; k < 3; k++) pixels[3 * pos + k] = Math.min(255, shade * color[k]!);
				}
			}
		}
	}
	return sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
}
