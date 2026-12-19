import { z } from 'zod';
import { projectSchema, type Profile, type Project } from './schema.ts';
import { ringError } from './rings.ts';

export type { PhysicalObject, Placement, Point, Profile, Project, Support } from './schema.ts';

type Path = (string | number)[];
type Report = (path: Path, message: string) => void;

const limit = 1_048_576;

// Reject oversized trees before the structural parser allocates per-element diagnostics.
const bounded = z.unknown().superRefine((input, ctx) => {
	let remaining = 50000;
	let characters = limit;
	const path: Path = [];
	function fits(value: unknown): boolean {
		if (--remaining < 0 || path.length > 16) return false;
		if (typeof value === 'string') return (characters -= value.length) >= 0;
		if (!value || typeof value !== 'object') return true;
		if (Array.isArray(value) && value.length > 2048) return false;
		for (const [key, child] of Object.entries(value)) {
			path.push(Array.isArray(value) ? Number(key) : key);
			if ((characters -= key.length) < 0 || !fits(child)) return false;
			path.pop();
		}
		return true;
	}
	if (!fits(input)) ctx.addIssue({ code: 'custom', path, message: 'Project exceeds size or nesting limit' });
});

function references(profile: Profile): [string, Path][] {
	if ('input' in profile) return [[profile.input, ['input']]];
	if ('inputs' in profile) return profile.inputs.map((id, i) => [id, ['inputs', i]]);
	if ('sections' in profile) return profile.sections.map((s, i) => [s.profile, ['sections', i, 'profile']]);
	return [];
}

function checkProfiles(profiles: Profile[], ids: Map<string, number>, report: Report) {
	const active = new Set<number>();
	const costs = new Map<number, number>();
	function visit(i: number): number {
		const cached = costs.get(i);
		if (cached !== undefined) return cached;
		const profile = profiles[i]!;
		active.add(i);
		let cost = 1;
		for (const [id, field] of references(profile)) {
			const path = ['profiles', i, ...field];
			const index = ids.get(id);
			if (index === undefined) {
				report(path, 'Unknown profile ' + id);
			} else if (active.has(index)) {
				report(path, 'Profile cycle through ' + id);
			} else {
				const child = profiles[index]!;
				if ('sections' in child || child.kind === 'extrude') {
					report(path, 'Expected a planar profile');
				} else {
					cost += visit(index);
				}
			}
		}
		active.delete(i);
		if (cost > 4096) report(['profiles', i], 'Reduce expanded profile to 4096 nodes');
		costs.set(i, cost);
		return cost;
	}

	let vertices = 0;
	profiles.forEach((profile, i) => {
		const path = ['profiles', i];
		visit(i);
		if (profile.kind === 'roundedRectangle' && 2 * profile.radius > Math.min(profile.width, profile.depth)) {
			report([...path, 'radius'], 'Radius exceeds half the shorter side');
		}
		if (profile.kind === 'slot' && profile.width > profile.length) {
			report([...path, 'length'], 'Slot length must cover its width');
		}
		if (profile.kind === 'polygon') {
			vertices += profile.rings.reduce((sum, ring) => sum + ring.length, 0);
			if (vertices > 8192) {
				report([...path, 'rings'], 'Project exceeds 8192 polygon vertices');
				return;
			}
			const error = ringError(profile.rings);
			if (error) report([...path, 'rings', ...error[0]], error[1]);
		}
		if ('sections' in profile) {
			profile.sections.forEach((section, j) => {
				if (j && section.z <= profile.sections[j - 1]!.z) {
					report([...path, 'sections', j, 'z'], 'Section heights must strictly increase');
				}
			});
		}
	});
}

function checkProject(project: Project, report: Report) {
	function index(key: 'profiles' | 'objects' | 'placements' | 'supports') {
		const ids = new Map<string, number>();
		project[key].forEach(({ id }, i) => {
			if (ids.has(id)) report([key, i, 'id'], 'Duplicate ID ' + id);
			ids.set(id, i);
		});
		return ids;
	}
	const profiles = index('profiles');
	const objects = index('objects');
	const supports = index('supports');
	index('placements');
	checkProfiles(project.profiles, profiles, report);
	project.objects.forEach(({ profile }, i) => {
		if (!profiles.has(profile)) report(['objects', i, 'profile'], 'Unknown profile ' + profile);
	});
	let instances = 0;
	project.placements.forEach((p, i) => {
		const path = ['placements', i];
		if (!objects.has(p.object)) report([...path, 'object'], 'Unknown object ' + p.object);
		if (!supports.has(p.support)) report([...path, 'support'], 'Unknown support ' + p.support);
		if (p.insertion.every(v => v === 0)) report([...path, 'insertion'], 'Supply a nonzero direction');
		if (p.quantity > 1 && (!p.step || p.step.every(v => v === 0))) {
			report([...path, 'step'], 'Supply a nonzero step for repeated objects');
		}
		instances += p.quantity;
		if (instances > 256) report([...path, 'quantity'], 'Project exceeds 256 placed objects');
	});
}

const validator = bounded.pipe(projectSchema).superRefine((project, ctx) => {
	if (ctx.issues.length) return;
	checkProject(project, (path, message) => ctx.addIssue({ code: 'custom', path, message }));
});

export function validateProject(input: unknown) {
	return validator.safeParse(input);
}

export function parseProject(json: string): Project {
	if (json.length > limit || new TextEncoder().encode(json).length > limit) {
		throw new RangeError('Project exceeds 1 MiB size limit');
	}
	return validator.parse(JSON.parse(json));
}
