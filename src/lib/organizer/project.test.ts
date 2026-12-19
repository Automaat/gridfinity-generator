import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import published from '../../../static/organizer-v1.schema.json';
import { projectSchema } from './schema.ts';
import drives from '../../../examples/organizers/four-drives.json';
import mixed from '../../../examples/organizers/mixed.json';
import pliers from '../../../examples/organizers/stepped-pliers.json';
import { parseProject, validateProject, type Profile, type Project } from './project.ts';

function rejects(input: unknown, path: string) {
	const result = validateProject(input);
	if (result.success) throw new Error('Expected validation failure');
	expect(result.error.issues.map(issue => issue.path.join('.'))).toContain(path);
}

describe('organizer projects', () => {
	it('keeps the published JSON Schema synchronized', () => {
		expect(z.toJSONSchema(projectSchema, { reused: 'ref' })).toEqual(published);
	});

	it.each([drives, mixed, pliers])('round trips a complete example', example => {
		const project = parseProject(JSON.stringify(example));
		expect(project).toEqual(example);
		expect(validateProject(project).success).toBe(true);
	});

	it('preserves placement choices and shared objects', () => {
		const project = parseProject(JSON.stringify(drives));
		expect(project.objects[0]?.size).toEqual([115.3, 80, 12.6]);
		expect(project.placements[0]?.quantity).toBe(4);
		project.placements.push(
			{ ...project.placements[0]!, id: 'upright', pose: { kind: 'short-edge' } },
			{ ...project.placements[0]!, id: 'lean', pose: { kind: 'tilted', axis: 'x', degrees: 45 } }
		);
		expect(parseProject(JSON.stringify(project))).toEqual(project);
	});

	it('resolves forward references and bounded profile operations', () => {
		const profiles: Profile[] = [
			{ id: 'case', kind: 'union', inputs: ['cut', 'offset'] },
			{ id: 'cut', kind: 'subtract', inputs: ['clip', 'slot'] },
			{ id: 'clip', kind: 'intersect', inputs: ['hex', 'outer'] },
			{ id: 'hex', kind: 'hexagon', radius: 8 },
			{ id: 'slot', kind: 'slot', length: 10, width: 3, center: [4, 0] },
			{ id: 'outer', kind: 'polygon', rings: [
				[[-8, -8], [8, -8], [8, 8], [-8, 8]],
				[[-1, -1], [0, 1], [1, -1]]
			] },
			{ id: 'offset', kind: 'offset', input: 'outer', distance: -0.5 },
			{ id: 'solid', kind: 'extrude', input: 'case', height: 12.6 },
			{ id: 'taper', kind: 'loft', sections: [{ z: 0, profile: 'case' }, { z: 5, profile: 'hex' }] }
		];
		expect(parseProject(JSON.stringify({ ...drives, profiles })).profiles).toEqual(profiles);
	});

	it.each<[string, (project: Project) => void]>([
		['placements.0.object', p => { p.placements[0]!.object = 'missing'; }],
		['placements.0.support', p => { p.placements[0]!.support = 'missing'; }],
		['objects.0.profile', p => { p.objects[0]!.profile = 'missing'; }],
		['objects.0.size.1', p => { p.objects[0]!.size[1] = Infinity; }],
		['profiles.1.id', p => { p.profiles.push(p.profiles[0]!); }],
		['placements.0.insertion', p => { p.placements[0]!.insertion = [0, 0, 0]; }],
		['placements.0.step', p => { delete p.placements[0]!.step; }],
		['placements.0.quantity', p => { p.placements[0]!.quantity = 100000; }],
		['profiles.1.input', p => { p.profiles.push({ id: 'a', kind: 'offset', input: 'a', distance: 1 }); }]
	])('reports invalid field %s', (path, edit) => {
		expect.assertions(1);
		const project = parseProject(JSON.stringify(drives));
		edit(project);
		rejects(project, path);
	});

	it('rejects invalid dimensions, section order and non-planar section references', () => {
		expect.assertions(3);
		const sections = [{ z: 3, profile: 'case' }, { z: 2, profile: 'case' }];
		const profiles = [...drives.profiles, { id: 'body', kind: 'loft', sections }];
		rejects({ ...drives, profiles }, 'profiles.1.sections.1.z');
		sections[1] = { z: 5, profile: 'body' };
		rejects({ ...drives, profiles }, 'profiles.1.sections.1.profile');
		rejects({ ...drives, profiles: [{ ...drives.profiles[0], radius: 50 }] }, 'profiles.0.radius');
	});

	it('rejects crossings, zero area, detached and nested holes', () => {
		const outer = [[0, 0], [8, 0], [8, 8], [0, 8]];
		const hole = [[1, 1], [7, 1], [7, 7], [1, 7]];
		for (const rings of [
			[[[0, 0], [4, 4], [4, 0], [0, 4]]],
			[[[0, 0], [1, 0], [2, 0]]],
			[outer, []],
			[outer, [[9, 0], [10, 0], [10, 1]]],
			[outer, hole, [[2, 2], [4, 2], [4, 4]]]
		]) {
			const profiles = [{ id: 'case', kind: 'polygon', rings }];
			expect(validateProject({ ...drives, profiles }).success).toBe(false);
		}
	});

	it('bounds repeated DAG expansion and rejects mutual cycles', () => {
		const profiles: Profile[] = [{ id: 'case', kind: 'circle', radius: 2 }];
		for (let i = 1; i < 18; i++) {
			const prev = profiles[i - 1]!.id;
			profiles.push({ id: 'copy' + i, kind: 'union', inputs: [prev, prev] });
		}
		expect(validateProject({ ...drives, profiles }).success).toBe(false);
		profiles[0] = { id: 'case', kind: 'offset', input: 'copy1', distance: 1 };
		rejects({ ...drives, profiles: profiles.slice(0, 2) }, 'profiles.1.inputs.0');
	});

	it('rejects excess input before decoding or traversing large arrays', () => {
		expect(() => parseProject(' '.repeat(2_000_000))).toThrow(/size/i);
		rejects({ ...drives, profiles: Array(50000).fill(null) }, 'profiles');
		rejects({ ...drives, version: 2 }, 'version');
		rejects({ ...drives, units: 'in' }, 'units');
	});
});
