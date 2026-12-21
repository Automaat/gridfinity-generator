import type { CrossSection, Manifold } from 'manifold-3d';
import type { Project, Point } from '../organizer/project.ts';
import { expand, span, xy, type Bounds, type Vector } from '../organizer/bounds.ts';
import { planSupports, type OrganizerOptions, type Seat } from '../organizer/supports.ts';
import type { BinParams } from './bin-params.ts';
import { oc, prismAlongX, prismAlongY } from './manifold-bin.ts';
import { profiles, rounded } from './organizer-profiles.ts';
import { ensureCounterClockwise } from './polygon.ts';

export interface Kernel<T> {
	shell(params: BinParams, floor: number): T;
	prism(section: CrossSection, bottom: number, top: number): T;
	tool(solid: Manifold): T;
	fuse: (a: T, b: T) => T;
	cut: (a: T, b: T) => T;
}

function rectangle(b: Bounds) {
	const [w, d] = span(b);
	const square = oc().CrossSection.square([w, d]);
	const placed = square.translate(b.min[0], b.min[1]);
	square.delete();
	return placed;
}

// Sweep edges as well as vertices so anisotropic clearance preserves recesses and holes.
function clear(section: CrossSection, [dx, dy]: Vector) {
	const { CrossSection } = oc();
	for (const axis of xy) {
		const gap = axis === 0 ? dx : dy;
		if (!gap) continue;
		const strips: Point[][] = [];
		for (const ring of section.toPolygons()) {
			for (const [i, a] of ring.entries()) {
				const b = ring[(i + 1) % ring.length]!;
				if (a[1 - axis] === b[1 - axis]) continue;
				const shift = ([x, y]: Point, d: number): Point => axis === 0 ? [x + d, y] : [x, y + d];
				strips.push(ensureCounterClockwise([shift(a, -gap), shift(b, -gap), shift(b, gap), shift(a, gap)]));
			}
		}
		const edges = CrossSection.nonZero(strips);
		const next = section.add(edges);
		edges.delete();
		section.delete();
		section = next;
	}
	const result = section.simplify(1e-6);
	section.delete();
	return result;
}

function sweep(object: Manifold, seat: Seat, rim: number) {
	const { Manifold } = oc();
	const { item } = seat;
	const rise = rim + 1 - item.clearance.min[2];
	const [x, y] = item.slope!;
	// A swept clearance box is the Minkowski operand for arbitrary poses and lofts.
	const half = item.gap.map(n => Math.max(n, 1e-6));
	const gap = Manifold.cube([2 * half[0]!, 2 * half[1]!, 2 * half[2]!], true);
	const end = gap.translate(x * rise, y * rise, rise);
	const travel = Manifold.hull([gap, end]);
	try {
		return object.minkowskiSum(travel);
	} finally {
		for (const shape of [gap, end, object, travel]) shape.delete();
	}
}

export function seatCutter(shapes: ReturnType<typeof profiles>, seat: Seat, rimZ: number) {
	const { item, placement } = seat;
	const [x, y, z] = item.transform.origin;
	const levels = shapes.levels(item);
	if (item.transform.rows[2][2] !== 1 || item.slope!.some(n => n !== 0) || levels[0]!.top) {
		return { solid: sweep(shapes.objectSolid(item), seat, rimZ) };
	}
	const sections = levels.map(level => {
		const rotated = level.base.rotate(placement.rotation);
		const placed = rotated.translate(x, y);
		rotated.delete();
		return { outline: clear(placed, item.gap), bottom: z + level.z - item.gap[2] };
	});
	return { sections };
}

function saddle(seat: Seat, rim: number, wall: number) {
	const { alongX, item, kind } = seat;
	const cross = alongX ? 1 : 0;
	const long = alongX ? 0 : 1;
	const b = item.clearance;
	const radius = span(b)[cross] / 2;
	const center = item.position[cross];
	const seatZ = b.min[2];
	const lip = radius + wall / 2;
	const rise = Math.min(radius, rim - seatZ);
	const curve: Point[] = [];
	if (kind === 'v-groove') {
		const shoulder = seatZ + Math.min(rise, lip / 2);
		curve.push([center - lip, shoulder], [center, seatZ], [center + lip, shoulder]);
	} else {
		for (let i = 0; i <= 24; i++) {
			const a = i * Math.PI / 24;
			curve.push([center - lip * Math.cos(a), seatZ + rise * (1 - Math.sin(a))]);
		}
	}
	curve.push([center + lip, rim + 1], [center - lip, rim + 1]);
	const start = seat.stock.min[long] - 1;
	const length = span(seat.stock)[long] + 2;
	return alongX ? prismAlongX(curve, length).translate(start, 0, 0)
		: prismAlongY(curve, length).translate(0, start, 0);
}

export function buildOrganizer<T>(project: Project, options: OrganizerOptions, kernel: Kernel<T>, segments: number) {
	const layout = planSupports(project, options);
	const { shell, seats, floorZ, rimZ, wall, width, depth, radius } = layout;
	const { CrossSection } = oc();
	const shapes = profiles(project, segments);
	const cavity = rounded(width, depth, radius, segments);
	const stocks: CrossSection[] = [];
	const pointChannels: CrossSection[] = [];
	const cuts: T[] = [];
	const posts: T[] = [];
	const inserts: { id: string; solid: T }[] = [];
	const prism = (section: CrossSection, bottom: number) => kernel.prism(section, bottom, rimZ + 1);
	try {
		for (const seat of seats) {
			const { item, kind, stock, socket, relief } = seat;
			if (kind === 'points') {
				// Reserve the point-supported object's full path in neighbouring stock.
				pointChannels.push(rectangle(item.channel));
				const footprint = rectangle(item.clearance);
				const limit = footprint.intersect(cavity);
				footprint.delete();
				for (const [x, y, z] of item.points) {
					if (z <= floorZ || z > rimZ) throw new RangeError(item.id + ': contact outside bin');
					const disk = CrossSection.circle(wall, segments);
					const placed = disk.translate(x, y);
					const post = placed.intersect(limit);
					disk.delete();
					placed.delete();
					if (post.isEmpty()) throw new RangeError(item.id + ': contact outside wall');
					posts.push(kernel.prism(post, floorZ, z));
					post.delete();
				}
				limit.delete();
				continue;
			}
			const tools: T[] = [];
			const cutter = seatCutter(shapes, seat, rimZ);
			let contour: CrossSection;
			if (cutter.sections) {
				contour = CrossSection.union(cutter.sections.map(s => s.outline));
				for (const { outline, bottom } of cutter.sections) {
					if (bottom < rimZ && !outline.isEmpty()) tools.push(prism(outline, bottom));
					outline.delete();
				}
			} else {
				const tool = cutter.solid;
				const seatTool = tool.trimByPlane([0, 0, -1], -rimZ);
				contour = seatTool.project();
				seatTool.delete();
				tools.push(kernel.tool(tool));
			}
			if (contour.isEmpty() || !tools.length) throw new RangeError(item.id + ': empty seat');
			for (const k of item.keepOuts) {
				if (k.bounds.min[2] >= rimZ) continue;
				const rise = rimZ - k.bounds.min[2];
				const [sx, sy] = item.slope!;
				const base = rectangle(k.bounds);
				const end = base.translate(sx * rise, sy * rise);
				const hull = CrossSection.hull([base, end]);
				tools.push(prism(hull, k.bounds.min[2]));
				for (const section of [base, end, hull]) section.delete();
			}
			if (relief > 0) {
				const b = item.clearance;
				for (const edge of [b.min, b.max]) {
					const disk = CrossSection.circle(relief, segments);
					const circle = disk.translate(item.position[0], edge[1]);
					tools.push(prism(circle, Math.max(floorZ, rimZ - relief)));
					disk.delete();
					circle.delete();
				}
			}
			if (kind === 'insert') {
				const outside = rectangle(stock);
				const inside = rectangle(socket);
				const blank = kernel.prism(outside, floorZ, rimZ);
				inserts.push({ id: item.id, solid: tools.reduce(kernel.cut, blank) });
				stocks.push(rectangle(expand(socket, [wall, wall, 0])));
				cuts.push(prism(inside, floorZ - 1));
				for (const section of [outside, inside, contour]) section.delete();
				continue;
			}
			if (kind === 'contour') {
				stocks.push(contour.offset(wall, 'Round', 2, segments));
			} else if (kind === 'rack') {
				stocks.push(rectangle(expand(item.channel, seat.alongX ? [0, wall, 0] : [wall, 0, 0])));
			} else if (kind === 'cradle' || kind === 'v-groove') {
				const axis = seat.alongX ? 0 : 1;
				const length = span(item.channel)[axis];
				for (const t of [0.2, 0.8]) {
					const band = rectangle(stock);
					const at = item.channel.min[axis] + t * length;
					const strip = expand(item.channel, [wall, wall, 0]);
					strip.min[axis] = at - Math.max(wall, length / 10);
					strip.max[axis] = 2 * at - strip.min[axis];
					const region = rectangle(strip);
					stocks.push(band.intersect(region));
					band.delete();
					region.delete();
				}
				tools.push(kernel.tool(saddle(seat, rimZ, wall)));
			} else {
				stocks.push(rectangle(stock));
			}
			contour.delete();
			cuts.push(...tools);
		}
		let bin = kernel.shell(shell, project.bin.floor);
		if (project.bin.solidFill || stocks.length) {
			const available = CrossSection.difference([cavity, ...pointChannels]);
			let clipped = available;
			if (!project.bin.solidFill) {
				const combined = CrossSection.union(stocks);
				clipped = combined.intersect(available);
				combined.delete();
				available.delete();
			}
			const footprint = clipped.simplify(1e-6);
			const blank = kernel.prism(footprint, floorZ, rimZ);
			for (const section of [clipped, footprint]) section.delete();
			bin = kernel.fuse(bin, cuts.reduce(kernel.cut, blank));
		}
		return { bin: posts.reduce(kernel.fuse, bin), inserts };
	} finally {
		for (const section of [...stocks, ...pointChannels]) section.delete();
		shapes.dispose();
		cavity.delete();
	}
}
