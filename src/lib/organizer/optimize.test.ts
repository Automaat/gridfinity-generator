import { describe, expect, it } from 'vitest';
import drives from '../../../examples/organizers/four-drives.json';
import mixed from '../../../examples/organizers/mixed.json';
import pliers from '../../../examples/organizers/stepped-pliers.json';
import { parseProject, validateProject } from './project.ts';
import { planProject } from './plan.ts';
import { optimizeProject } from './optimize.ts';

function example(input: unknown = drives) {
	return parseProject(JSON.stringify(input));
}

describe('organizer optimization', () => {
	it('ranks repeatable, editable layouts for four drives on either edge', () => {
		const project = example();
		project.drawer![2] = 140;
		const result = optimizeProject(project, { limit: 12 });
		expect(result).toEqual(optimizeProject(project, { limit: 12 }));
		const { alternatives } = result;
		expect(new Set(alternatives.map(a => a.project.placements[0]!.pose.kind)))
			.toEqual(new Set(['long-edge', 'short-edge']));
		expect(alternatives[0]!.gridArea).toBeLessThanOrEqual(6);
		const layouts = new Set<string>();
		const areas = alternatives.map(a => a.gridArea);
		expect(areas).toEqual(areas.toSorted((a, b) => a - b));
		for (const a of alternatives) {
			expect(validateProject(a.project).success).toBe(true);
			const plan = planProject(a.project);
			expect(plan.fit).not.toBe('blocked');
			expect(plan.items).toHaveLength(4);
			expect(a.occupiedHeight).toBe(plan.occupiedHeight);
			expect(a.gridArea).toBe(plan.grid[0] * plan.grid[1]);
			expect(a.materialMm3).toBeGreaterThan(0);
			expect(a.tradeoffs.length).toBeGreaterThan(0);
			layouts.add(JSON.stringify(a.project.placements));
		}
		expect(layouts.size).toBe(alternatives.length);
		alternatives[0]!.project.objects[0]!.size[0] = 1;
		expect(project.objects).toEqual(drives.objects);
		expect(alternatives[1]!.project.objects).toEqual(drives.objects);
	});

	it('keeps finger and clearance space on rotated faces and on the original world axes', () => {
		const project = example();
		project.placements[0]!.clearance = [0.2, 0.5, 0.25];
		const { alternatives } = optimizeProject(project, { limit: 12 });
		const rotated = alternatives.find(a => a.project.placements[0]!.rotation === 90)!;
		const row = rotated.project.placements[0]!;
		expect(row.grip).toEqual([2, 2, 12]);
		expect(row.clearance).toEqual([0.5, 0.5, 0.25]);
		const [a, b] = planProject(rotated.project).items;
		expect(b!.grip.min[0] - a!.grip.max[0]).toBeGreaterThanOrEqual(0);
		expect(project.placements[0]!.grip).toEqual([0, 2, 12]);
	});

	it('does not spend alternative slots on a full turn', () => {
		const project = example();
		const options = { limit: 12 };
		const initial = optimizeProject(project, options);
		project.placements[0]!.rotation = 360;
		const fullTurn = optimizeProject(project, options);
		expect(fullTurn.evaluated).toBe(initial.evaluated);
		expect(fullTurn.alternatives).toHaveLength(initial.alternatives.length);
		expect(fullTurn.alternatives[0]!.project.placements[0]!.rotation).toBe(360);
	});

	it('changes edge under a drawer ceiling and reports an impossible locked row', () => {
		const project = example();
		const row = project.placements[0]!;
		row.pose = { kind: 'short-edge' };
		row.rotation = 90;
		const result = optimizeProject(project, { objective: 'drawer-fit' });
		expect(result.alternatives[0]!.occupiedHeight).toBeCloseTo(89.801);
		for (const a of result.alternatives) {
			expect(a.project.placements[0]!.pose.kind).toBe('long-edge');
			expect(a.occupiedHeight).toBeLessThanOrEqual(105);
		}
		const locked = optimizeProject(project, { locked: ['row'] });
		expect(locked.alternatives).toEqual([]);
		expect(locked.remedies.join(' ')).toMatch(/drawer|seat/i);
		expect(row.pose.kind).toBe('short-edge');
	});

	it('packs mixed items around a locked pocket without changing world clearances', () => {
		const project = example(mixed);
		const anchor = project.placements[0]!;
		for (const p of project.placements) p.position = [...anchor.position];
		const { alternatives } = optimizeProject(project, { locked: [anchor.id] });
		expect(alternatives.length).toBeGreaterThan(0);
		for (const a of alternatives) {
			expect(a.project.placements[0]).toEqual(anchor);
			expect(a.project.bin).toEqual(project.bin);
			expect(planProject(a.project).diagnostics.filter(d => d.code !== 'stability')).toEqual([]);
			for (const [i, p] of a.project.placements.entries()) {
				for (const axis of [0, 1, 2] as const) {
					expect(p.grip[axis]).toBeGreaterThanOrEqual(project.placements[i]!.grip[axis]);
				}
				expect(p.clearance).toEqual(project.placements[i]!.clearance);
				expect(p.insertion).toEqual(project.placements[i]!.insertion);
			}
		}
	});

	it('mixes standing and flat poses around a central lock on a 256 mm bed', () => {
		const project = example(mixed);
		project.bin.grid = 'auto';
		for (const p of project.placements) p.position = [0, 0];
		project.placements[1]!.pocketDepth = 22;
		const { alternatives } = optimizeProject(project, { locked: ['slot-0'] });
		expect(alternatives.length).toBeGreaterThan(0);
		for (const a of alternatives) {
			expect(a.project.placements[0]!.pose.kind).toBe('flat');
			expect(a.project.placements[1]!.pose.kind).not.toBe('flat');
			expect(Math.max(...a.grid)).toBeLessThanOrEqual(6);
		}
	});

	it('rejects uncertain grip and withdrawal conflicts even for curved profiles', () => {
		const project = example();
		const row = project.placements[0]!;
		row.step = [0, 15];
		expect(planProject(project).diagnostics.some(d => d.code === 'grip')).toBe(true);
		expect(optimizeProject(project, { locked: ['row'] }).alternatives).toEqual([]);
		row.insertion = [0, 1, 0];
		const result = optimizeProject(project);
		expect(result.alternatives).toEqual([]);
		expect(result.remedies.join(' ')).toContain('insertion');
	});

	it('charges less material for lightweight contacts and preserves stepped profiles', () => {
		const project = example(pliers);
		project.bin.grid = [5, 2];
		const a = optimizeProject(project, { objective: 'lightweight' }).alternatives[0]!;
		expect(a.project.profiles).toEqual(pliers.profiles);
		expect(a.project.supports).toEqual(pliers.supports);
		project.supports = [{ id: 'steps', kind: 'points', points: [[-5, -2, 0], [5, -2, 0], [0, 2, 0]] }];
		const b = optimizeProject(project, { objective: 'lightweight' }).alternatives[0]!;
		expect(b.supportMm3).toBeLessThan(a.supportMm3);
		expect(b.materialMm3).toBeLessThan(a.materialMm3);
	});

	it('recesses a flat object below the stacking interface only with finger access', () => {
		const project = example(mixed);
		project.placements = [project.placements[0]!];
		const { alternatives } = optimizeProject(project, { objective: 'stackable' });
		expect(alternatives.length).toBeGreaterThan(0);
		for (const a of alternatives) {
			const plan = planProject(a.project);
			expect(plan.items[0]!.occupiedTop).toBeLessThanOrEqual(plan.rimZ);
			expect(plan.fit).toBe('fits');
		}
		expect(project.placements[0]!.pocketDepth).toBe(7);
		expect(optimizeProject(project, { objective: 'stackable', locked: ['slot-0'] }).alternatives).toEqual([]);
		project.bin.lip = false;
		expect(optimizeProject(project, { objective: 'stackable' }).alternatives).toEqual([]);
	});

	it('prefers a broad base for stability and more withdrawal space for access', () => {
		const project = example(mixed);
		project.placements = [project.placements[1]!];
		project.bin.grid = 'auto';
		const stable = optimizeProject(project, { objective: 'stable' }).alternatives;
		expect(stable[0]!.project.placements[0]!.pose.kind).toBe('flat');
		const access = optimizeProject(project, { objective: 'accessible' }).alternatives;
		expect(access[0]!.accessMm).toBeGreaterThanOrEqual(access.at(-1)!.accessMm);
		expect(access[0]!.accessMm).toBeGreaterThan(0);
	});

	it('bounds work by both the caller budget and expanded workload', () => {
		const project = example(mixed);
		expect(optimizeProject(project, { maxCandidates: 3 }).evaluated).toBeLessThanOrEqual(3);
		project.placements = Array.from({ length: 64 }, (_, i) => ({ ...project.placements[1]!, id: 'p' + i }));
		const result = optimizeProject(project);
		expect(result.evaluated).toBeLessThanOrEqual(16);
		expect(result.alternatives).toEqual([]);
		expect(result.remedies.length).toBeGreaterThan(0);
		expect(() => optimizeProject(project, { maxCandidates: Infinity })).toThrow(/maxCandidates/);
		expect(() => optimizeProject(project, { locked: ['unknown'] })).toThrow(/unknown/i);
	});
});
