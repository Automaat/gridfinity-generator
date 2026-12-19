import { bounds } from '../profile/profile';
import { simplify } from '../profile/photo';
import { parseProject, type Point, type Project, type Profile } from './project';
import { planProject } from './plan';
import { ringError } from './rings';

export function encodeLink(p: Project) {
	const bytes = new TextEncoder().encode(JSON.stringify(p));
	let data = '';
	for (const b of bytes) data += String.fromCharCode(b);
	return '#project=' + btoa(data).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decodeLink(hash: string) {
	if (hash.length > 1398111 || !/^#project=[A-Za-z0-9_-]+$/.test(hash)) throw new Error('Invalid link');
	const binary = atob(hash.slice(9).replaceAll('-', '+').replaceAll('_', '/'));
	return parseProject(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, c => c.charCodeAt(0))));
}

export function starter(name: string): Project {
	return {
		version: 1, units: 'mm',
		bin: { grid: 'auto', heightUnits: 4, floor: 2, wall: 1.6, lip: true },
		printer: { bed: [256,256,256], minWall: 1.2, nozzle: 0.4 },
		objects: [{ id: 'item', profile: 'shape', name, size: [58,28,18] }],
		profiles: [{ id: 'shape', kind: 'rectangle', width: 58, depth: 28 }],
		supports: [{ id: 'seat', kind: 'pocket' }],
		placements: [{ id: 'placement', object: 'item', support: 'seat', position: [0,0], rotation: 0,
			quantity: 1, pose: { kind: 'flat' }, insertion: [0,0,-1], clearance: [0.4,0.4,0.2],
			grip: [2,2,3], pocketDepth: 10 }]
	};
}

export class OutlineError extends Error {
	constructor(readonly reason: 'complex'|'contours') {
		super(reason);
	}
}

function vertexCount(data: Point[][]) {
	return data.reduce((n,r) => n + r.length,0);
}

function fitOutline(rings: Point[][], budget: number) {
	if (rings.length > 32) throw new OutlineError('complex');
	const overBudget = vertexCount(rings) > budget;
	// Only approximate oversized paths. Keep measured bounds and holes intact.
	const result = rings.map(r => {
		if (r.length <= 2048 && (!overBudget || r.length <= 32)) return r;
		try {
			const reduced = simplify([...r,r[0]!],0.02,2048);
			if (reduced.length >= 3) return reduced;
		} catch (e) {
			if (!(e instanceof RangeError)) throw e;
		}
		throw new OutlineError('complex');
	});
	if (vertexCount(result) > budget) throw new OutlineError('complex');
	if (ringError(result)) throw new OutlineError('contours');
	return result;
}

export function fromOutline(name: string, rings: Point[][], height: number, flipY = false, budget = 8192) {
	const { width, height: depth, x, y } = bounds(rings);
	const contours = fitOutline(rings,budget);
	const p = starter(name);
	p.objects[0]!.size = [width, depth, height];
	p.profiles = [{ id: 'shape', kind: 'polygon', rings: contours.map(r => r.map(([a,b]) =>
		[a - x - width / 2, (b - y - depth / 2) * (flipY ? -1 : 1)])) }];
	p.placements[0]!.pocketDepth = Math.min(10, height * 0.65);
	return p;
}

function dependencies(profile: Profile) {
	if ('inputs' in profile) return profile.inputs;
	if ('input' in profile) return [profile.input];
	if ('sections' in profile) return profile.sections.map(s => s.profile);
	return [];
}

export function prune(p: Project) {
	p.objects = p.objects.filter(o => p.placements.some(v => v.object === o.id));
	p.supports = p.supports.filter(s => p.placements.some(v => v.support === s.id));
	const used = new Set(p.objects.map(o => o.profile));
	for (const id of used) {
		for (const ref of dependencies(p.profiles.find(v => v.id === id)!)) used.add(ref);
	}
	p.profiles = p.profiles.filter(v => used.has(v.id));
}

export function itemProject(p: Project, index: number) {
	const copy = structuredClone(p);
	copy.placements = [copy.placements[index]!];
	prune(copy);
	return copy;
}

export function appendItem(p: Project, entry: Project, center = p.bin.grid === 'auto') {
	const copy = itemProject(entry, 0);
	const ids = new Set([...p.profiles, ...p.placements, ...p.supports, ...p.objects].map(v => v.id));
	let next = 0;
	function fresh() {
		while (ids.has('part' + next)) next++;
		return 'part' + next++;
	}
	const refs = new Map(copy.profiles.map(v => [v.id, fresh()]));
	const ref = (id: string) => refs.get(id)!;
	for (const v of copy.profiles) {
		v.id = ref(v.id);
		if ('inputs' in v) v.inputs = v.inputs.map(ref);
		if ('input' in v) v.input = ref(v.input);
		if ('sections' in v) for (const s of v.sections) s.profile = ref(s.profile);
	}
	const object = copy.objects[0]!, support = copy.supports[0]!, placement = copy.placements[0]!;
	object.profile = ref(object.profile);
	placement.object = object.id = fresh();
	placement.support = support.id = fresh();
	placement.id = fresh();
	const existing = planProject(p).items;
	copy.printer = p.printer;
	const incoming = planProject(copy).items;
	const right = Math.max(...existing.map(i => i.envelope.max[0]));
	const left = Math.min(...incoming.map(i => i.envelope.min[0]));
	const dx = right - left + Math.max(2, p.printer.minWall, p.printer.nozzle);
	placement.position[0] += dx;
	if (center) {
		const start = Math.min(...existing.map(i => i.envelope.min[0]));
		const end = Math.max(...incoming.map(i => i.envelope.max[0])) + dx;
		for (const v of [...p.placements,placement]) v.position[0] -= (start + end)/2;
	}
	p.profiles.push(...copy.profiles);
	p.objects.push(object);
	p.supports.push(support);
	p.placements.push(placement);
}

export function selection(p: Project, index: number) {
	const placement = p.placements[index]!;
	const object = p.objects.find(o => o.id === placement.object)!;
	const support = p.supports.find(s => s.id === placement.support)!;
	const shape = p.profiles.find(v => v.id === object.profile)!;
	return { p, placement, object, support, shape };
}

export type Selection = ReturnType<typeof selection>;

function detach<T extends { id: string }>(list: T[], before: T, shared: boolean) {
	const i = list.findIndex(v => v.id === before.id);
	const after = list[i]!;
	if (!shared || JSON.stringify(after) === JSON.stringify(before)) return before.id;
	let id = list.length;
	while (list.some(v => v.id === 'local'+id)) id++;
	list[i] = structuredClone(before);
	after.id = 'local'+id;
	list.push(after);
	return after.id;
}

// Agent files can share a support or profile. Detach just the edited
// definition so changing one pocket does not change all its neighbours.
export function editItem(p: Project, index: number, change: (s: Selection) => void) {
	const draft = structuredClone(p);
	const item = selection(draft,index);
	const original = selection(p,index);
	change(item);
	if (!draft.placements.includes(item.placement)) return draft;
	const others = draft.placements.filter(v => v !== item.placement);
	item.placement.support = detach(draft.supports,original.support,others.some(v => v.support === original.support.id));
	const shared = others.some(v => v.object === original.object.id);
	item.object.profile = detach(draft.profiles,original.shape,shared ||
		draft.objects.some(o => o !== item.object && o.profile === original.shape.id) ||
		draft.profiles.some(v => dependencies(v).includes(original.shape.id)));
	item.placement.object = detach(draft.objects,original.object,shared);
	return draft;
}
