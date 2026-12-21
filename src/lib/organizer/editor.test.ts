import { describe, expect, it } from 'vitest';
import { parseProject } from './project';
import { appendItem, decodeLink, editItem, encodeLink, fromOutline, itemProject, selection, starter } from './editor';
import { planProject } from './plan';
import pliers from '../../../examples/organizers/stepped-pliers.json';

describe('organizer editor', () => {
	it('centres added items on the automatic grid without moving fixed placements', () => {
		const p = starter('Case');
		appendItem(p,starter('Second'));
		appendItem(p,starter('Third'));
		expect(planProject(p)).toMatchObject({ grid: [5,1], fit: 'fits' });
		expect(p.placements[1]!.position[0]).toBeCloseTo(0);
		p.bin.grid = [6,4];
		const previous = structuredClone(p.placements);
		appendItem(p,starter('Fourth'));
		expect(p.placements.slice(0,3)).toEqual(previous);
	});

	it('fits a dense CAD projection into the v1 vertex budget without resizing the object', () => {
		const ring = Array.from({length:2500}, (_,i): [number,number] => {
			const angle = Math.PI*2*i/2500;
			return [25*Math.cos(angle),25*Math.sin(angle)];
		});
		const p = parseProject(JSON.stringify(fromOutline('Cylinder',[ring],12)));
		expect(p.objects[0]!.size).toEqual([50,50,12]);
		const shape = p.profiles[0]!;
		expect(shape.kind === 'polygon' && shape.rings[0]!.length).toBeLessThanOrEqual(2048);
	});

	it('distinguishes disjoint parts from a full vertex budget', () => {
		const a: [number,number][] = [[0,0],[2,0],[2,2],[0,2]];
		expect(() => fromOutline('Pair',[a,[[5,5],[6,5],[5,6]]],10)).toThrow('contours');
		expect(() => fromOutline('Part',[a],10,false,3)).toThrow('complex');
	});
	it('detaches shared definitions only on edit', () => {
		const p = starter('Shared');
		p.placements.push({ ...p.placements[0]!, id:'twin' });
		const changed = editItem(p,1,({shape,support,object}) => {
			if (shape.kind === 'rectangle') shape.width = object.size[0] = 18;
			if (support.kind === 'pocket') support.fingerRadius = 4;
		});
		const first = selection(changed,0);
		expect(first.shape).toEqual(p.profiles[0]);
		expect(first.support).toEqual(p.supports[0]);
		expect(first.object).toEqual(p.objects[0]);
		const second = selection(parseProject(JSON.stringify(changed)),1);
		expect(second.shape).toMatchObject({width:18});
		expect(second.support).toMatchObject({fingerRadius:4});
	});
	it('round trips UTF-8 v1 files and URL fragments without padding', () => {
		const p = starter('Łącznik 🔧');
		const hash = encodeLink(p);
		expect(hash).toMatch(/^#project=[a-zA-Z0-9_-]+$/);
		expect(decodeLink(hash)).toEqual(parseProject(JSON.stringify(p)));
		expect(() => decodeLink('#project=e30')).toThrow(/invalid_type/);
		expect(() => decodeLink('#project=////')).toThrow('Invalid link');
	});
	it('copies only the selected object with independent dependencies', () => {
		const p = parseProject(JSON.stringify(pliers));
		const entry = itemProject(p, 0);
		appendItem(p, entry);
		const copy = parseProject(JSON.stringify(p));
		expect(copy.objects).toHaveLength(2);
		expect(copy.objects[0]!.profile).not.toBe(copy.objects[1]!.profile);
		expect(copy.placements[1]!.support).not.toBe(copy.placements[0]!.support);
		expect(itemProject(copy, 1).profiles).toHaveLength(entry.profiles.length);
	});
	it('centres photo coordinates and flips Y once, preserving holes', () => {
		const p = fromOutline('case', [[[1,2],[31,2],[31,22],[1,22]],[[4,4],[6,4],[5,6]]], 12, true);
		expect(p.profiles[0]).toMatchObject({ rings: [[[-15,10],[15,10],[15,-10],[-15,-10]],[[-12,8],[-10,8],[-11,6]]] });
		expect(planProject(parseProject(JSON.stringify(p))).items[0]!.size).toEqual([30,20,12]);
	});
});
