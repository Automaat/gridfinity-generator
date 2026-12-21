import { epsilon, span, xy, type Bounds } from './bounds.ts';
import type { OrganizerPlan, PlannedItem } from './plan.ts';
import type { Project, Support } from './project.ts';

export const objectives = ['compact', 'accessible', 'lightweight', 'stable', 'drawer-fit', 'stackable'] as const;
export type Objective = typeof objectives[number];

// Compare support stock before meshing. Approximate a seat by its bounding
// rectangle, rails by their lengths and contacts by one printable post each.
function supportVolume(item: PlannedItem, support: Support, plan: OrganizerPlan, wall: number) {
	const [w, d] = span(item.channel);
	const h = plan.rimZ - plan.floorZ;
	const seat = Math.max(0, item.channel.min[2] - plan.floorZ);
	const perimeter = 2 * (w + d + 2 * wall) * wall;
	switch (support.kind) {
		case 'points':
			return item.points.reduce((sum, p) => sum + (p[2] - plan.floorZ) * (2 * wall) ** 2, 0);
		case 'rack':
		case 'cradle':
		case 'v-groove':
			return 2 * Math.max(w, d) * wall * h;
		case 'contour':
			return perimeter * h;
		case 'insert':
			return perimeter * h + w * d * wall;
	}
	return perimeter * h + w * d * seat;
}

function separation(a: Bounds, b: Bounds) {
	return Math.hypot(...xy.map(i => Math.max(0, a.min[i] - b.max[i], b.min[i] - a.max[i])));
}

export function measure(project: Project, plan: OrganizerPlan) {
	const { bin } = project;
	const [width, depth, height] = plan.binSize;
	const supports = new Map(project.supports.map(s => [s.id, s]));
	const wall = bin.wall;
	const shell = width * depth * plan.floorZ +
		2 * wall * (width + depth - 2 * wall) * (height - plan.floorZ);
	let supportMm3 = bin.solidFill
		? (width - 2 * wall) * (depth - 2 * wall) * (plan.rimZ - plan.floorZ) : 0;
	let accessMm = Infinity;
	let stability = Infinity;
	for (const [j, item] of plan.items.entries()) {
		const support = supports.get(item.support)!;
		if (bin.solidFill) {
			const [x, y] = span(item.channel);
			const bottom = support.kind === 'points' ? plan.floorZ : item.channel.min[2];
			supportMm3 -= x * y * Math.max(0, plan.rimZ - bottom);
		}
		if (!bin.solidFill || support.kind === 'points') supportMm3 += supportVolume(item, support, plan, wall);
		const [w, d, h] = item.size;
		stability = Math.min(stability, (Math.min(w, d) + plan.rimZ - item.bounds.min[2]) / h);
		const e = item.envelope;
		for (const i of xy) {
			accessMm = Math.min(accessMm, plan.opening[i] / 2 - Math.max(-e.min[i], e.max[i]));
		}
		for (let k = 0; k < j; k++) {
			const other = plan.items[k]!;
			accessMm = Math.min(accessMm, separation(e, other.bounds), separation(other.envelope, item.bounds));
		}
	}
	const { grid, occupiedHeight, diagnostics } = plan;
	const gridArea = grid[0] * grid[1];
	supportMm3 = Math.max(0, supportMm3);
	const materialMm3 = shell + supportMm3;
	const stackMargin = plan.rimZ - Math.max(...plan.items.map(i => Math.max(i.occupiedTop, i.clearance.max[2])));
	const tradeoffs = [
		`${gridArea} cells, ${occupiedHeight.toFixed(1)} mm occupied, about ${(materialMm3 / 1000).toFixed(1)} cm³ of stock.`,
		`${Math.max(0, accessMm).toFixed(1)} mm spare horizontal access space.`,
		...(bin.lip && stackMargin < -epsilon ? ['Objects or reserved space extend into the stacking interface.'] : []),
		...new Set(diagnostics.map(d => d.remedy))
	];
	return { project, grid, gridArea, occupiedHeight, materialMm3, supportMm3, accessMm: Math.max(0, accessMm),
		stability, stackMargin, diagnostics, tradeoffs };
}

export type Alternative = ReturnType<typeof measure>;

export function compare(objective: Objective, a: Alternative, b: Alternative) {
	function cost(layout: Alternative) {
		switch (objective) {
			case 'accessible': return -layout.accessMm;
			case 'lightweight': return layout.materialMm3;
			case 'stable': return -layout.stability;
			case 'drawer-fit': return layout.occupiedHeight;
			case 'stackable': return -layout.stackMargin;
		}
		return layout.gridArea;
	}
	return cost(a) - cost(b) || a.diagnostics.length - b.diagnostics.length ||
		a.gridArea - b.gridArea || a.occupiedHeight - b.occupiedHeight || a.materialMm3 - b.materialMm3;
}
