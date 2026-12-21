import {
	BASE_PROFILE_HEIGHT, GRID_UNIT, LIP_OFFSET_BOTTOM, TOLERANCE, bodySize, innerFillet,
	lipProfileHeight, lipProtrusion, nominalHeight
} from '../cad/gridfinity-spec.ts';
import {
	axes, epsilon, expand, intersects, objectBounds, place, projectBounds, projectBox, transformPoint, union, xy,
	type Bounds, type Vector
} from './bounds.ts';
import type { Point, Project } from './project.ts';
import { allowance } from './fit.ts';

type Code = 'collision' | 'keep-out' | 'withdrawal' | 'min-wall' | 'floor' | 'grip' | 'opening' | 'compensation'
	| 'stability' | 'drawer-height' | 'drawer-size' | 'printer-bed' | 'profile-size' | 'grid-limit';

export interface Diagnostic {
	code: Code;
	severity: 'warning' | 'error';
	objects: string[];
	instances: string[];
	remedy: string;
}

function withdrawal([x, y, z]: Vector): Point | null {
	if (z >= 0) return null;
	const slope: Point = [x / z, y / z];
	return slope.every(n => Math.abs(n) <= 1e10) ? slope : null;
}

function sweep(b: Bounds, slope: Point, top: number): Bounds {
	const rise = Math.max(0, top - b.min[2]);
	const result: Bounds = { min: [...b.min], max: [...b.max] };
	for (const i of xy) {
		const delta = slope[i] * rise;
		result.min[i] += Math.min(0, delta);
		result.max[i] += Math.max(0, delta);
	}
	result.max[2] += rise;
	return result;
}

function expandItems(project: Project, rimZ: number, top: number) {
	const objects = new Map(project.objects.map(o => [o.id, o]));
	const supports = new Map(project.supports.map(s => [s.id, s]));
	const localBounds = objectBounds(project.profiles);
	return project.placements.flatMap(p => {
		const object = objects.get(p.object)!;
		const support = supports.get(p.support)!;
		const local = localBounds(object);
		const slope = withdrawal(p.insertion);
		const [x,y,z] = allowance(project.printer, p.clearance);
		const gap: Vector = [Math.max(0,x), Math.max(0,y), z];
		const [dx, dy] = p.step ?? [0, 0];
		return Array.from({ length: p.quantity }, (_, copy) => {
			const position: Point = [p.position[0] + copy * dx, p.position[1] + copy * dy];
			const bottom = rimZ - p.pocketDepth;
			const placed = place(p, object, local.bounds, position, bottom);
			const { transform, bounds } = placed;
			const points = support.kind === 'points' ? support.points.map(v => transformPoint(transform, v)) : [];
			const keepOuts = (object.keepOuts ?? []).map(k => ({
				name: k.name, bounds: projectBox(transform, k.center, k.size)
			}));
			const occupiedTop = Math.max(bounds.max[2], ...keepOuts.map(k => k.bounds.max[2]));
			const cores = placed.aligned ? local.cores.map(b => projectBounds(transform, b)) : [];
			const clearance = expand(bounds, gap);
			const grip = expand(clearance, p.grip);
			const path = slope ?? [0, 0];
			const channel = keepOuts.reduce((b, k) => k.bounds.min[2] < rimZ
				? union(b, sweep(k.bounds, path, rimZ)) : b, sweep(clearance, path, rimZ));
			const passage = sweep(clearance, path, top);
			const access = sweep(grip, path, top);
			const envelope = keepOuts.reduce((b, k) => union(b, sweep(k.bounds, path, top)), access);
			return {
				id: p.id + ':' + copy, placement: p.id, copy, position, object: p.object, support: p.support,
				profile: object.profile, ...placed, points, keepOuts, occupiedTop, cores, gap, clearance, grip, slope, channel, passage,
				envelope, localBounds: local.bounds, exact: placed.aligned && local.solidBox, oversized: local.oversized
			};
		});
	});
}

export type PlannedItem = ReturnType<typeof expandItems>[number];

function reach(b: Bounds, axis: 0 | 1) {
	return Math.max(Math.abs(b.min[axis]), Math.abs(b.max[axis]));
}

function inside(b: Bounds, opening: Point, radius: number) {
	const x = Math.max(0, reach(b, 0) - opening[0] / 2 + radius);
	const y = Math.max(0, reach(b, 1) - opening[1] / 2 + radius);
	return Math.hypot(x, y) <= radius + epsilon;
}

function autoGrid(items: PlannedItem[], inset: number, radius: number): Point {
	const cells = (i: 0 | 1) => {
		const extent = Math.max(...items.map(item => reach(item.envelope, i)));
		return Math.max(1, Math.ceil((2 * (extent + inset) + TOLERANCE - epsilon) / GRID_UNIT));
	};
	const grid: Point = [cells(0), cells(1)];
	const opening: Point = [bodySize(grid[0]) - 2 * inset, bodySize(grid[1]) - 2 * inset];
	if (items.some(item => !inside(item.envelope, opening, radius))) {
		// One extra row or column clears all rounded corners. Prefer less area.
		grid[grid[0] >= grid[1] ? 0 : 1]++;
	}
	return grid;
}

// The projected mass centre must be strictly inside the support polygon.
// Outside or on the boundary, a line through it leaves all points on one side.
function stable(points: Vector[], [x, y]: Point) {
	const angles = points.filter(p => p[0] !== x || p[1] !== y)
		.map(p => Math.atan2(p[1] - y, p[0] - x)).toSorted((a, b) => a - b);
	return angles.length >= 3 && angles.every((a, i) =>
		(angles[i + 1] ?? angles[0]! + 2 * Math.PI) - a < Math.PI - epsilon);
}

type Report = (code: Code, remedy: string, items: PlannedItem[], uncertain?: boolean) => void;

function checkPair(a: PlannedItem, b: PlannedItem, minWall: number, report: Report) {
	const uncertain = !a.exact || !b.exact;
	if (intersects(a.bounds, b.bounds)) {
		const proven = a.cores.some(left => b.cores.some(right => intersects(left, right)));
		report('collision', 'Separate the objects or change their orientation.', [a, b], uncertain && !proven);
	}
	const gap = xy.map(i => Math.max(0, a.channel.min[i] - b.channel.max[i], b.channel.min[i] - a.channel.max[i]));
	if (Math.hypot(...gap) < minWall - epsilon) {
		const angled = [a, b].some(item => item.slope?.some(n => n !== 0));
		report('min-wall', 'Space the pocket cuts at least ' + minWall + ' mm apart.', [a, b], uncertain || angled);
	}
	checkPath(a, b, report);
	checkPath(b, a, report);
}

function checkPath(a: PlannedItem, b: PlannedItem, report: Report) {
	const slope = a.slope ?? [0, 0];
	const hits = (moving: Bounds, obstacle: Bounds) =>
		intersects(moving, obstacle, slope, Math.max(0, b.occupiedTop - moving.min[2]));
	const uncertain = !a.exact || !b.exact;
	if (hits(a.clearance, b.bounds)) {
		report('withdrawal', 'Change the insertion direction or move the obstructing item.', [a, b], uncertain);
	} else if (hits(a.grip, b.bounds)) {
		report('grip', 'Reserve finger space next to the object throughout removal.', [a, b], uncertain);
	}
	const clash = a.keepOuts.find(left => b.keepOuts.some(right => hits(left.bounds, right.bounds)));
	if (clash) {
		report('keep-out', 'Separate the connector paths around ' + clash.name + '.', [a, b], !a.aligned || !b.aligned);
		return;
	}
	const connector = a.keepOuts.find(k => hits(k.bounds, b.clearance)) ??
		b.keepOuts.find(k => hits(a.grip, k.bounds));
	if (connector) {
		report('keep-out', 'Move the neighbour clear of ' + connector.name + '.', [a, b], uncertain);
	}
}

/** Plan a validated v1 project without changing fixed positions or loading CAD. */
export function planProject(project: Project) {
	const { bin, drawer, printer } = project;
	const lip = bin.lip ? 'standard' : 'none';
	const top = nominalHeight(bin.heightUnits) + lipProtrusion(lip);
	const rimZ = top - lipProfileHeight(lip);
	const floorZ = BASE_PROFILE_HEIGHT + bin.floor;
	const minWall = Math.max(printer.minWall, printer.nozzle);
	const inset = Math.max(bin.wall, bin.lip ? LIP_OFFSET_BOTTOM : 0);
	const radius = innerFillet(inset);
	const items = expandItems(project, rimZ, top);
	const grid: Point = bin.grid === 'auto' ? autoGrid(items, inset, radius) : [...bin.grid];
	const binSize: Vector = [bodySize(grid[0]), bodySize(grid[1]), top];
	const opening: Point = [binSize[0] - 2 * inset, binSize[1] - 2 * inset];
	const occupiedHeight = Math.max(top, ...items.map(i => i.occupiedTop));
	const diagnostics: Diagnostic[] = [];
	const report: Report = (code, remedy, affected, uncertain = false) => {
		diagnostics.push({
			code, severity: uncertain ? 'warning' : 'error', remedy,
			objects: affected.map(i => i.object), instances: affected.map(i => i.id)
		});
	};

	if (grid.some(n => n > 256)) report('grid-limit', 'Reduce the footprint to at most 256 units per axis.', items);
	if (bin.wall < minWall || bin.floor < minWall) {
		report('min-wall', 'Increase the wall and floor to at least ' + minWall + ' mm.', items);
	}
	if (axes.some(i => binSize[i] > printer.bed[i] + epsilon)) {
		report('printer-bed', 'Reduce the bin dimensions or use a larger printer.', items);
	}
	if (drawer && xy.some(i => binSize[i] > drawer[i] + epsilon)) {
		report('drawer-size', 'Reduce the grid to fit the drawer footprint.', items);
	}
	if (drawer && top > drawer[2] + epsilon) {
		report('drawer-height', 'Reduce bin height or remove the lip.', items);
	}

	const placements = new Map(project.placements.map(p => [p.id, p]));
	const supports = new Map(project.supports.map(s => [s.id, s]));
	for (const [index, item] of items.entries()) {
		const p = placements.get(item.placement)!;
		const support = supports.get(item.support)!;
		const affected = [item];
		if (allowance(printer, p.clearance).some(n => n < -1e-9)) {
			report('compensation', 'Increase clearance or reduce negative printer compensation.', affected);
		}
		if (item.oversized) report('profile-size', 'Reconcile profile bounds with the measured size.', affected, true);
		if (!item.slope) report('withdrawal', 'Choose an insertion direction down through the open top.', affected);
		if (item.channel.min[2] < floorZ - epsilon) {
			report('floor', 'Reduce pocket depth or add height units to preserve the floor.', affected);
		}
		if (!inside(item.passage, opening, radius)) {
			const outside = xy.some(i => item.bounds.min[i] > opening[i] / 2 ||
				item.bounds.max[i] < -opening[i] / 2);
			const straightWall = item.cores.length > 0 && !item.oversized && xy.some(i =>
				reach(item.clearance, i) > opening[i] / 2 + epsilon);
			report('opening', 'Increase the grid or move the withdrawal path inward from the rim.', affected,
				!outside && !straightWall && (!item.exact || !!item.slope?.some(n => n !== 0)));
		} else if (!inside(item.envelope, opening, radius)) {
			const connector = item.keepOuts.find(k => !inside(sweep(k.bounds, item.slope ?? [0, 0], top), opening, radius));
			if (connector) report('keep-out', 'Move ' + connector.name + ' clear of the wall and lip.', affected, !item.aligned);
			else report('grip', 'Increase the grid or move the item inward for finger clearance.', affected, !item.exact);
		}
		const relief = 'fingerRadius' in support ? support.fingerRadius ?? 0 : 0;
		if (item.bounds.max[2] + relief <= rimZ + epsilon) {
			report('grip', 'Use a shallower pocket or add a finger relief to expose the object.', affected);
		}
		if (drawer && item.occupiedTop > drawer[2] + epsilon) {
			const connector = item.keepOuts.find(k => k.bounds.max[2] > drawer[2] + epsilon);
			report('drawer-height', connector ? 'Lower the seat or reposition ' + connector.name + ' below the drawer ceiling.'
				: 'Lay the object flat, change its standing edge or lower the seat.', affected,
				!item.aligned || (item.oversized && !connector));
		}
		if (support.kind === 'points') {
			const outside = support.points.some(v => axes.some(i =>
				v[i] < item.localBounds.min[i] - epsilon || v[i] > item.localBounds.max[i] + epsilon));
			if (outside || !stable(item.points, item.position) || item.points.some(v => v[2] < floorZ || v[2] > rimZ)) {
				report('stability', 'Place contacts around the centre of mass between floor and rim.', affected, true);
			}
		} else if (p.pocketDepth < item.size[2] / 4 && item.size[2] > Math.min(item.size[0], item.size[1])) {
			report('stability', 'Deepen the seat or check tipping resistance with the actual mass distribution.', affected, true);
		}
		for (let j = 0; j < index; j++) checkPair(items[j]!, item, minWall, report);
	}
	const fit = diagnostics.some(d => d.severity === 'error') ? 'blocked' : diagnostics.length ? 'uncertain' : 'fits';
	return { grid, binSize, opening, floorZ, rimZ, occupiedHeight, items, diagnostics, fit } as const;
}

export type OrganizerPlan = ReturnType<typeof planProject>;
