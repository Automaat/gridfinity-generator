import { bodySize, GRID_UNIT, LIP_OFFSET_BOTTOM, TOLERANCE } from '../cad/gridfinity-spec.ts';
import { span, xy, type Bounds } from './bounds.ts';
import type { Placement, Point, Project } from './project.ts';

export interface Variant {
	placement: Placement;
	envelope: Bounds;
}

interface Block {
	placement: Placement;
	size: Point;
	offset: Point;
}

function block({ placement, envelope }: Variant, gap: number, along: 0 | 1): Block {
	const [w, d] = span(envelope);
	const size: Point = [w, d];
	const offset: Point = [-envelope.min[0], -envelope.min[1]];
	if (placement.quantity > 1) {
		const step: Point = [0, 0];
		step[along] = size[along] + gap;
		size[along] += (placement.quantity - 1) * step[along];
		placement = { ...placement, step };
	}
	return { placement, size, offset };
}

function placeBlock(b: Block, start: Point) {
	const position: Point = [start[0] + b.offset[0], start[1] + b.offset[1]];
	return { ...b.placement, position };
}

function available(project: Project): Point {
	const { bin, drawer, printer } = project;
	const inset = Math.max(bin.wall, bin.lip ? LIP_OFFSET_BOTTOM : 0);
	const extent = (i: 0 | 1) => {
		const limit = Math.min(printer.bed[i], drawer?.[i] ?? Infinity);
		const cells = bin.grid === 'auto' ? Math.floor((limit + TOLERANCE) / GRID_UNIT) : bin.grid[i];
		return bodySize(cells) - 2 * inset;
	};
	return [extent(0), extent(1)];
}

// A locked pattern stays in world coordinates. Place each new block beside
// an obstacle or against an opening edge, trying both sweep directions.
function aroundLocks(blocks: Block[], room: Point, fixed: Bounds[], gap: number, axis: 0 | 1, reverse: boolean) {
	const cross = axis === 0 ? 1 : 0;
	const occupied = [...fixed];
	const placed: Placement[] = [];
	for (const b of blocks) {
		const start: Point = [0, 0];
		const low = (i: 0 | 1) => -room[i] / 2;
		const high = (i: 0 | 1) => room[i] / 2 - b.size[i];
		const rows = [-b.size[cross] / 2,
			...occupied.flatMap(o => [o.max[cross] + gap, o.min[cross] - gap - b.size[cross]]),
			low(cross), high(cross)];
		const sorted = occupied.toSorted((a, c) => reverse
			? c.max[axis] - a.max[axis] : a.min[axis] - c.min[axis]);
		const fits = rows.some(y => {
			if (y < low(cross) || y > high(cross)) return false;
			start[cross] = y;
			let x = reverse ? high(axis) : low(axis);
			const center = -b.size[axis] / 2;
			for (const o of sorted) {
				if (y >= o.max[cross] + gap || y + b.size[cross] + gap <= o.min[cross]) continue;
				const left = o.min[axis] - gap - b.size[axis];
				const right = o.max[axis] + gap;
				if (reverse ? x >= right : x <= left) {
					x = reverse ? Math.min(x, Math.max(center, right)) : Math.max(x, Math.min(center, left));
					break;
				}
				x = reverse ? Math.min(x, left) : Math.max(x, right);
			}
			start[axis] = x;
			return x >= low(axis) && x <= high(axis);
		});
		if (!fits) return null;
		placed.push(placeBlock(b, start));
		occupied.push({ min: [...start, 0], max: [start[0] + b.size[0], start[1] + b.size[1], 0] });
	}
	return placed;
}

function shelves(blocks: Block[], axis: 0 | 1, gap: number, width: number) {
	const cross = axis === 0 ? 1 : 0;
	const cursor: Point = [0, 0];
	let row = 0;
	const starts = blocks.map(b => {
		if (cursor[axis] && cursor[axis] + b.size[axis] > width) {
			cursor[axis] = 0;
			cursor[cross] += row + gap;
			row = 0;
		}
		const start: Point = [...cursor];
		cursor[axis] += b.size[axis] + gap;
		row = Math.max(row, b.size[cross]);
		return start;
	});
	for (const i of xy) {
		const mid = Math.max(...starts.map((start, j) => start[i] + blocks[j]!.size[i])) / 2;
		for (const start of starts) start[i] -= mid;
	}
	return blocks.map((b, j) => placeBlock(b, starts[j]!));
}

export function pack(project: Project, variants: Variant[], fixed: Bounds[], pass: number) {
	const room = available(project);
	const gap = Math.max(project.printer.minWall, project.printer.nozzle) + (pass % 5 === 4 ? 4 : 0);
	const axis = pass % 2 === 0 ? 0 : 1;
	const cross = axis === 0 ? 1 : 0;
	const blocks = variants.map(v => {
		const size = span(v.envelope);
		const short = size[0] <= size[1] ? 0 : 1;
		return block(v, gap, pass % 4 < 2 ? short : short === 0 ? 1 : 0);
	}).toSorted((a, b) => b.size[cross] - a.size[cross]);
	const square = Math.sqrt(blocks.reduce((sum, b) => sum + b.size[0] * b.size[1], 0));
	const width = pass % 4 < 2 ? Math.min(room[axis], square) : room[axis];
	const placed = fixed.length ? aroundLocks(blocks, room, fixed, gap, axis, pass % 4 >= 2)
		: shelves(blocks, axis, gap, width);
	if (!placed) return null;
	const byId = new Map(placed.map(p => [p.id, p]));
	return project.placements.map(p => byId.get(p.id) ?? p);
}
