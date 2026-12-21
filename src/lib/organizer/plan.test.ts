import { describe, expect, it } from 'vitest';
import drives from '../../../examples/organizers/four-drives.json';
import mixed from '../../../examples/organizers/mixed.json';
import pliers from '../../../examples/organizers/stepped-pliers.json';
import { parseProject } from './project.ts';
import { planProject } from './plan.ts';
import { designedOpening } from './fit.ts';

function example(input: unknown = drives) {
	return parseProject(JSON.stringify(input));
}

it('suggests corrected parallel spans and leaves open ends and uncertain outlines blank', () => {
	const p = example();
	const row = p.placements[0]!;
	p.printer.compensation = { x: 0.1, y: 0.2 };
	const openings = () => {
		const item = planProject(p).items[0]!;
		return ([0,1] as const).map(i => designedOpening(item,p.profiles[0]!,p.supports[0]!.kind,i));
	};
	expect(openings()).toEqual([undefined,14]);
	row.rotation = 90;
	expect(openings()).toEqual([13.8,undefined]);
	row.pose = { kind:'flat' };
	p.supports[0] = { id:row.support,kind:'pocket' };
	expect(openings()).toEqual([81.2,116.7]);
	row.rotation = 30;
	expect(openings()).toEqual([undefined,undefined]);
	row.rotation = 0;
	row.insertion = [0.1,0,-1];
	expect(openings()).toEqual([undefined,undefined]);
	const tool = example(pliers);
	expect(designedOpening(planProject(tool).items[0]!,tool.profiles[2]!,'stepped',0)).toBeUndefined();
});

function block() {
	const project = example();
	project.objects = [{ id: 'drive', name: 'Block', size: [10, 10, 20], profile: 'case' }];
	project.profiles = [{ id: 'case', kind: 'rectangle', width: 10, depth: 10 }];
	const row = project.placements[0]!;
	row.quantity = 1;
	row.position = [0, 0];
	row.pose = { kind: 'flat' };
	row.pocketDepth = 10;
	row.grip = [0, 0, 0];
	return project;
}

describe('organizer plan', () => {
	it('keeps edits to a returned fixed grid independent from the project', () => {
		const project = example(mixed);
		const plan = planProject(project);
		plan.grid[0] = 9;
		expect(project.bin.grid).toEqual([5, 5]);
		expect(planProject(project).grid).toEqual([5, 5]);
	});

	it('seats four long-edge drives under the lip and clears a 105 mm drawer', () => {
		const project = example();
		const plan = planProject(project);
		expect(plan.grid).toEqual([3, 2]);
		expect(plan.floorZ).toBe(6.75);
		expect(plan.rimZ).toBeCloseTo(33.801);
		expect(plan.binSize).toEqual([125.5, 83.5, 38.551]);
		expect(plan.opening).toEqual([119.6, 77.6]);
		expect(plan.occupiedHeight).toBeCloseTo(89.801);
		expect(plan.items.map(i => i.position)).toEqual([[0, -27], [0, -9], [0, 9], [0, 27]]);
		expect(plan.items[0]!.size).toEqual([115.3, 12.6, 80]);
		expect(plan.items[0]!.keepOuts[0]!.bounds.max[0]).toBe(58);
		expect(plan.fit).toBe('fits');
		expect(planProject(project)).toEqual(plan);
		expect(project).toEqual(drives);
	});

	it('rejects all four short-edge drives for drawer height after a quarter turn', () => {
		const project = example();
		const row = project.placements[0]!;
		row.pose = { kind: 'short-edge' };
		row.rotation = 90;
		const plan = planProject(project);
		expect(plan.items[0]!.size).toEqual([80, 12.6, 115.3]);
		expect(plan.items[0]!.bounds.max[2]).toBeCloseTo(125.101);
		expect(plan.occupiedHeight).toBeCloseTo(125.451);
		expect(plan.fit).toBe('blocked');
		expect(plan.diagnostics.filter(d => d.code === 'drawer-height').flatMap(d => d.instances))
			.toEqual(['row:0', 'row:1', 'row:2', 'row:3']);
	});

	it('blocks definite overlaps and outside placements even with rounded corners', () => {
		const project = example();
		project.bin.grid = [3, 2];
		const row = project.placements[0]!;
		row.quantity = 1;
		row.position = [500, 0];
		expect(planProject(project).fit).toBe('blocked');
		row.position = [0, 0];
		row.quantity = 2;
		row.step = [0, 1];
		expect(planProject(project).diagnostics).toContainEqual(
			expect.objectContaining({ code: 'collision', severity: 'error' })
		);
	});

	it('reserves the connector above the seated object when closing the drawer', () => {
		const project = example();
		project.drawer = [350, 420, 45];
		const row = project.placements[0]!;
		row.quantity = 1;
		row.position = [0, 0];
		row.pose = { kind: 'flat' };
		row.pocketDepth = 7;
		row.grip = [0, 0, 0];
		project.objects[0]!.keepOuts = [{ name: 'USB', center: [0, 0, 32.6], size: [8, 14, 40] }];
		const plan = planProject(project);
		expect(plan.occupiedHeight).toBeCloseTo(79.401);
		expect(plan.diagnostics).toContainEqual(expect.objectContaining({
			code: 'drawer-height', severity: 'error', instances: ['row:0']
		}));
	});

	it('keeps fixed mixed items and a second SSD beside the rotated cable', () => {
		const project = example(mixed);
		const ssd = project.placements[1]!;
		ssd.quantity = 2;
		ssd.step = [0, 54];
		ssd.position = [-34, 20];
		const plan = planProject(project);
		expect(plan.items.map(i => i.object)).toEqual(['drive', 'ssd', 'ssd', 'cable']);
		expect(plan.items[3]!.size).toEqual([72, 58, 16]);
		expect(plan.grid).toEqual([5, 5]);
		expect(plan.fit).toBe('fits');
	});

	it('retains the stepped profile and treats overlap of its envelopes as uncertain', () => {
		const project = example(pliers);
		const row = project.placements[0]!;
		row.quantity = 2;
		row.step = [160, 38];
		const plan = planProject(project);
		expect(plan.items[0]!.profile).toBe('tool');
		expect(plan.items[0]!.size).toEqual([164, 40, 18]);
		expect(plan.diagnostics).toContainEqual(expect.objectContaining({
			code: 'collision', severity: 'warning', objects: ['pliers', 'pliers']
		}));
	});

	it('accounts for tilt before yaw, including local connector and support points', () => {
		const project = block();
		const row = project.placements[0]!;
		row.pose = { kind: 'tilted', axis: 'x', degrees: 30 };
		row.rotation = 90;
		project.objects[0]!.keepOuts = [{ name: 'plug', center: [4, 0, 10], size: [2, 1, 2] }];
		project.supports = [{ id: 'rack', kind: 'points', points: [[4, 0, 10]] }];
		const plan = planProject(project);
		const item = plan.items[0]!;
		expect(item.size[0]).toBeCloseTo(10 * Math.cos(Math.PI / 6) + 10);
		expect(item.size[2]).toBeCloseTo(20 * Math.cos(Math.PI / 6) + 5);
		expect(item.points[0]![1]).toBeCloseTo(4);
		expect(item.keepOuts[0]!.bounds.max[1]).toBeCloseTo(5);
		expect(plan.diagnostics.some(d => d.code === 'stability')).toBe(true);
	});

	it('reserves the lip throat, grip, clearance and minimum material between pockets', () => {
		const project = block();
		const row = project.placements[0]!;
		row.position = [13, 0];
		expect(planProject(project).grid).toEqual([2, 1]);
		project.bin.grid = [1, 1];
		expect(planProject(project).diagnostics.map(d => d.code)).toContain('opening');
		project.bin.lip = false;
		expect(planProject(project).fit).toBe('fits');
		row.grip[0] = 2;
		expect(planProject(project).diagnostics.map(d => d.code)).toContain('grip');
		row.position = [-6, 0];
		row.quantity = 2;
		row.step = [12, 0];
		expect(planProject(project).diagnostics.map(d => d.code)).toEqual(
			expect.arrayContaining(['min-wall', 'grip'])
		);
	});

	it('identifies hard collisions and connector exclusions with actionable instance IDs', () => {
		const project = block();
		const row = project.placements[0]!;
		row.quantity = 2;
		row.step = [9, 0];
		expect(planProject(project).diagnostics).toContainEqual(expect.objectContaining({
			code: 'collision', severity: 'error', instances: ['row:0', 'row:1']
		}));
		row.step = [18, 0];
		project.objects[0]!.keepOuts = [{ name: 'USB', center: [14, 0, 10], size: [4, 2, 3] }];
		expect(planProject(project).diagnostics).toContainEqual(expect.objectContaining({
			code: 'keep-out', remedy: expect.stringContaining('USB')
		}));
	});

	it('checks continuous removal against a taller neighbour above the rim', () => {
		const project = block();
		const row = project.placements[0]!;
		row.insertion = [-1, 0, -1];
		project.objects.push({ ...project.objects[0]!, id: 'tall', size: [10, 10, 80] });
		project.placements.push({
			...row, object: 'tall', id: 'next', position: [40, 0], insertion: [0, 0, -1], pocketDepth: 21
		});
		expect(planProject(project).diagnostics).toContainEqual(expect.objectContaining({
			code: 'withdrawal', objects: ['drive', 'tall'], severity: 'error'
		}));
		row.insertion = [0, 0, -1];
		expect(planProject(project).fit).toBe('fits');
		row.insertion = [1, 0, 0];
		expect(planProject(project).fit).toBe('blocked');
	});

	it('checks connectors against each other while seated and during withdrawal', () => {
		const project = block();
		project.bin.grid = [2, 1];
		const first = project.objects[0]!;
		const second = { ...first, id: 'other' };
		project.objects.push(second);
		const row = project.placements[0]!;
		row.position = [-15, 0];
		project.placements.push({ ...row, id: 'next', object: second.id, position: [15, 0], rotation: 180 });
		for (const [a, b, height] of [[15, 15, 4], [14, 18, 2]] as const) {
			first.keepOuts = [{ name: 'USB-A', center: [12, 0, a], size: [10, 4, height] }];
			second.keepOuts = [{ name: 'USB-B', center: [12, 0, b], size: [10, 4, height] }];
			expect(planProject(project).diagnostics).toContainEqual(expect.objectContaining({
				code: 'keep-out', severity: 'error', instances: ['row:0', 'next:0']
			}));
		}
	});

	it('distinguishes overlapping straight sides from empty rounded corners', () => {
		const project = example();
		const row = project.placements[0]!;
		row.pose = { kind: 'flat' };
		row.pocketDepth = 7;
		row.quantity = 2;
		row.position = [0, -35];
		row.grip = [0, 0, 0];
		row.step = [0, 70];
		expect(planProject(project).diagnostics).toContainEqual(
			expect.objectContaining({ code: 'collision', severity: 'error' })
		);
		row.step = [115, 79];
		expect(planProject(project).diagnostics).not.toContainEqual(
			expect.objectContaining({ code: 'collision', severity: 'error' })
		);
	});

	it('rejects buried items, unprintable walls, floor cuts and oversized bins', () => {
		const project = block();
		project.bin.wall = 0.6;
		project.bin.heightUnits = 3;
		project.placements[0]!.pocketDepth = 22;
		project.drawer = [30, 30, 105];
		project.printer.bed = [35, 35, 250];
		const plan = planProject(project);
		expect(plan.diagnostics.map(d => d.code)).toEqual(
			expect.arrayContaining(['min-wall', 'floor', 'grip', 'drawer-size', 'printer-bed'])
		);
	});

	it('expands underspecified measured bounds to include offset profile geometry', () => {
		const project = block();
		project.profiles.push({ id: 'wide', kind: 'offset', input: 'case', distance: 18 });
		project.objects[0]!.profile = 'wide';
		const plan = planProject(project);
		expect(plan.grid).toEqual([2, 2]);
		expect(plan.fit).toBe('uncertain');
		expect(plan.diagnostics.map(d => d.code)).toContain('profile-size');
	});

	it('rotates about Y for the longer Y edge and applies negative steps in world space', () => {
		const project = example();
		project.objects[0]!.size = [80, 115.3, 12.6];
		project.profiles[0] = { id: 'case', kind: 'rectangle', width: 80, depth: 115.3 };
		const row = project.placements[0]!;
		row.position = [27, 0];
		row.step = [-18, 0];
		const plan = planProject(project);
		expect(plan.items[3]!.position).toEqual([-27, 0]);
		expect(plan.items[0]!.size).toEqual([12.6, 115.3, 80]);
	});

	it('checks point stability against the contact polygon and the measured bounds', () => {
		const project = block();
		const support = { id: 'rack', kind: 'points', points: [[-4, -4, 0], [4, -4, 0], [0, 4, 0]] } as const;
		project.supports = [{ ...support, points: support.points.map(v => [...v]) }];
		expect(planProject(project).fit).toBe('fits');
		const points = project.supports[0]!;
		if (points.kind !== 'points') throw new Error('Expected point support');
		points.points[2]![1] = -1;
		expect(planProject(project).fit).toBe('uncertain');
		points.points[2]![1] = 100;
		expect(planProject(project).fit).toBe('uncertain');
	});

	it('does not confuse a diagonal withdrawal with its entire enclosing rectangle', () => {
		const project = block();
		const row = project.placements[0]!;
		row.insertion = [-1, -1, -1];
		project.placements.push({ ...row, id: 'other', position: [30, 0], insertion: [0, 0, -1] });
		expect(planProject(project).fit).toBe('fits');
	});

	it('checks the empty bin height separately and plans around the filleted corners', () => {
		const project = block();
		project.drawer = [200, 200, 36];
		project.placements[0]!.position = [12.3, 12.3];
		const plan = planProject(project);
		expect(plan.grid).toEqual([2, 1]);
		expect(plan.diagnostics.map(d => d.code)).toContain('drawer-height');
	});
});
