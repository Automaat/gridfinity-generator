import { defaultParams, type BinParams } from '../cad/bin-params.ts';
import { innerFillet, SCREW_HOLE_DEPTH } from '../cad/gridfinity-spec.ts';
import { expand, span, xy, type Bounds } from './bounds.ts';
import { planProject } from './plan.ts';
import type { Project } from './project.ts';

export type OrganizerOptions = Partial<Pick<BinParams, 'magnetHoles' | 'magnetCornersOnly' | 'screwHoles'>>;

function reach(b: Bounds, i: 0 | 1) {
	return Math.max(-b.min[i], b.max[i]);
}

export function planSupports(project: Project, options: OrganizerOptions) {
	const plan = planProject(project);
	const { grid, binSize, floorZ, rimZ } = plan;
	const { bin, printer } = project;
	const errors = plan.diagnostics.filter(d => d.severity === 'error');
	if (errors.length) throw new RangeError(errors.map(d => d.code + ': ' + d.remedy).join(' '));
	if (options.screwHoles && floorZ <= SCREW_HOLE_DEPTH) throw new RangeError('Increase floor above screw holes');
	const shell: BinParams = {
		...defaultParams, ...options, width: grid[0], length: grid[1], height: bin.heightUnits,
		wallThickness: bin.wall, stackingLip: bin.lip ? 'standard' : 'none'
	};
	const wall = Math.max(bin.wall, printer.minWall, printer.nozzle);
	const gap = Math.max(0.25, printer.nozzle * 0.75);
	const width = binSize[0] - 2 * bin.wall;
	const depth = binSize[1] - 2 * bin.wall;
	const radius = innerFillet(bin.wall);
	const seats = plan.items.map(item => {
		const support = project.supports.find(s => s.id === item.support)!;
		const placement = project.placements.find(p => p.id === item.placement)!;
		const kind = support.kind;
		const relief = 'fingerRadius' in support ? support.fingerRadius ?? 0 : 0;
		const stock = expand(item.channel, [wall, wall, 0]);
		const socket = expand(stock, [gap, gap, 0]);
		if (kind === 'insert') {
			const corner = xy.map(i => Math.max(0, reach(socket, i) - plan.opening[i] / 2 + radius));
			if (Math.hypot(...corner) > radius || item.channel.min[2] < floorZ + wall) {
				throw new RangeError(item.id + ': enlarge the opening or raise the insert seat');
			}
			for (const other of plan.items) {
				if (other === item) continue;
				const pad = project.supports.find(s => s.id === other.support)!.kind === 'insert' ? wall + gap : 0;
				if (!xy.some(i => socket.min[i] >= other.channel.max[i] + pad + wall ||
					socket.max[i] <= other.channel.min[i] - pad - wall)) {
					throw new RangeError(item.id + ': leave room for the insert socket');
				}
			}
		}
		const alongX = span(item.channel)[0] >= span(item.channel)[1];
		return { item, placement, kind, relief, stock, socket, alongX };
	});
	return { shell, plan, floorZ, rimZ, width, depth, radius, wall, seats };
}

export type Seat = ReturnType<typeof planSupports>['seats'][number];
