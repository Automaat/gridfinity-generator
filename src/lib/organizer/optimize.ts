import { z } from 'zod';
import { epsilon } from './bounds.ts';
import { pack, type Variant } from './packing.ts';
import { planProject, type OrganizerPlan } from './plan.ts';
import type { Placement, Project } from './project.ts';
import { compare, measure, objectives, type Alternative } from './ranking.ts';

export type { Alternative, Objective } from './ranking.ts';

export const optionsSchema = z.strictObject({
	objective: z.enum(objectives).default('compact'),
	locked: z.array(z.string()).max(256).default([]),
	limit: z.int().min(1).max(12).default(5),
	maxCandidates: z.int().min(1).max(256).default(96)
});

export type OptimizeOptions = z.input<typeof optionsSchema>;

function blockers(project: Project, plan: OrganizerPlan) {
	// Conservative access warnings still represent space the user reserved.
	const points = new Set(project.supports.filter(s => s.kind === 'points').map(s => s.id));
	const contacts = new Set(plan.items.filter(i => points.has(i.support)).map(i => i.id));
	return plan.diagnostics.filter(d => d.code !== 'stability' || d.instances.some(id => contacts.has(id)));
}

function horizontalAllowance([x, y, vertical]: Placement['grip']): Placement['grip'] {
	const horizontal = Math.max(x, y);
	return [horizontal, horizontal, vertical];
}

function variants(project: Project, source: Placement, stack: boolean, remedies: Set<string>) {
	const result: Variant[] = [];
	const poses: Placement['pose'][] = [{ kind: 'flat' }, { kind: 'long-edge' }, { kind: 'short-edge' }];
	if (source.pose.kind === 'tilted') poses.unshift(source.pose);
	const rotations = [source.rotation, ...[0, 90].filter(r => (source.rotation - r) % 360 !== 0)];
	for (const pose of poses) {
		for (const rotation of rotations) {
			const placement = { ...source, pose, rotation };
			// A face can change axes. Keep its allowance without shrinking the world-axis minimum.
			if (pose.kind !== source.pose.kind || (rotation - source.rotation) % 180 !== 0) {
				placement.grip = horizontalAllowance(source.grip);
				placement.clearance = horizontalAllowance(source.clearance);
			}
			const probe = () => planProject({ ...project, placements: [{ ...placement, position: [0, 0], quantity: 1 }] });
			let plan = probe();
			if (stack) {
				const item = plan.items[0]!;
				const extra = Math.max(item.occupiedTop, item.clearance.max[2]) - plan.rimZ;
				if (extra > epsilon) {
					placement.pocketDepth += extra;
					plan = probe();
				}
			}
			const rejected = blockers(project, plan);
			for (const d of rejected) remedies.add(d.remedy);
			if (!rejected.length) result.push({ placement, envelope: plan.items[0]!.envelope });
		}
	}
	return result;
}

// Interleave staggered rotations with mixed-radix combinations. A long list of
// placements must not leave the last item in the same pose for every trial.
function choose(groups: Variant[][], round: number) {
	if (groups.length === 1) return [groups[0]![round % groups[0]!.length]!];
	let value = Math.floor(round / 2);
	return groups.map((group, i) => {
		const index = round % 2 ? value + i : value;
		if (round % 2 === 0) value = Math.floor(value / group.length);
		return group[index % group.length]!;
	});
}

function budget(project: Project, maxCandidates: number) {
	const objects = new Map(project.objects.map(o => [o.id, o]));
	const work = project.placements.reduce((n, p) =>
		n + p.quantity * (1 + (objects.get(p.object)!.keepOuts?.length ?? 0)), 0);
	// Pair and connector checks grow quadratically. Keep a trial after the original.
	return Math.min(maxCandidates, Math.max(2, Math.floor(65536 / (work * work))));
}

/** Rank bounded layout suggestions for a validated v1 project without loading CAD. */
export function optimizeProject(project: Project, options: OptimizeOptions = {}) {
	const { objective, limit, maxCandidates, locked } = optionsSchema.parse(options);
	const locks = new Set(locked);
	for (const id of locks) {
		if (!project.placements.some(p => p.id === id)) throw new RangeError('Unknown locked placement: ' + id);
	}
	const stack = objective === 'stackable';
	const alternatives: Alternative[] = [];
	const remedies = new Set<string>();
	const seen = new Set<string>();
	const initial = planProject(project);
	const fixed = initial.items.filter(i => locks.has(i.placement)).map(i => i.envelope);
	const attempts = budget(project, maxCandidates);
	let evaluated = 0;

	function consider(placements: Placement[] | null, original?: OrganizerPlan) {
		if (!placements || placements.some(p => p.position.some(v => Math.abs(v) > 10000) ||
			p.step?.some(v => Math.abs(v) > 10000) || p.pocketDepth > 10000)) return;
		const key = JSON.stringify(placements);
		if (seen.has(key)) return;
		seen.add(key);
		const candidate = { ...project, placements };
		const plan = original ?? planProject(candidate);
		evaluated++;
		const rejected = blockers(candidate, plan);
		for (const d of rejected) remedies.add(d.remedy);
		if (rejected.length) return;
		const layout = measure(candidate, plan);
		if (stack && (!project.bin.lip || layout.stackMargin < -epsilon)) {
			remedies.add('Enable a lip and recess objects and connectors below its base with finger access.');
			return;
		}
		alternatives.push(layout);
		alternatives.sort((a, b) => compare(objective, a, b));
		if (alternatives.length > limit) alternatives.pop();
	}

	consider(project.placements, initial);
	const free = project.placements.filter(p => !locks.has(p.id));
	if (free.length && attempts > 1 && (!stack || project.bin.lip)) {
		const groups = free.map(p => variants(project, p, stack, remedies));
		if (groups.every(group => group.length)) {
			for (let trial = 0; trial < attempts - 1; trial++) {
				const round = Math.floor(trial / 2);
				const selected = choose(groups, round);
				// Visit both shelf axes before varying the row direction and spacing.
				const pass = trial % 2 + 2 * Math.floor(round / 7);
				consider(pack(project, selected, fixed, pass));
			}
		}
	}
	if (!alternatives.length) {
		remedies.add('Try a larger opening, unlock placements or reduce the number of copies.');
	}
	return { alternatives: alternatives.map(a => structuredClone(a)), evaluated,
		remedies: alternatives.length ? [] : [...remedies] };
}
