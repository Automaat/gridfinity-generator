import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { beforeAll, expect, it } from 'vitest';
import init, { type Manifold, type ManifoldToplevel } from 'manifold-3d';
import initOC from 'replicad-opencascadejs';
import { importSTEP, measureVolume, setOC, type Shape3D } from 'replicad';
import { parseProject } from '../organizer/project.ts';
import { planProject } from '../organizer/plan.ts';
import { setBinManifold } from './manifold-bin.ts';
import { manifoldToStlBlob } from './mesh-util.ts';
import { readStl } from './profiles/stl.ts';
import { buildOrganizerManifold, buildObjectOverlays } from './organizer-manifold.ts';
import { organizer3MF, organizerSTEP, organizerSTL, previewOrganizer } from './organizer-export.ts';
import { buildOrganizerOCCT } from './organizer-occt.ts';
import { buildCoupon } from './organizer-coupon.ts';

let M: ManifoldToplevel;
beforeAll(async () => {
	M = await init();
	M.setup();
	setBinManifold(M);
	setOC(await initOC());
}, 30000);

function example(name: string) {
	return parseProject(readFileSync('examples/organizers/' + name + '.json', 'utf8'));
}

function material(solid: Manifold, x: number, y: number, z: number) {
	return solid.slice(z).area() - solid.slice(z).subtract(
		M.CrossSection.square(0.1, true).translate(x, y)
	).area() > 0.005;
}

async function roundTrip(solid: Manifold, shape: Shape3D) {
	expect(solid.status()).toBe('NoError');
	expect(solid.decompose()).toHaveLength(1);
	const volume = solid.volume();
	expect(volume).toBeGreaterThan(0);
	expect(measureVolume(shape) / volume).toBeCloseTo(1, 2);
	const data = await readStl(new File([manifoldToStlBlob(solid)], 'bin.stl'));
	const mesh = new M.Mesh({ numProp: 3, vertProperties: data.vertices, triVerts: data.triangles });
	const stl = new M.Manifold(mesh.merge());
	expect(stl.status()).toBe('NoError');
	expect(stl.volume() / volume).toBeCloseTo(1, 5);
	const step = await importSTEP(shape.blobSTEP()) as Shape3D;
	expect(measureVolume(step) / volume).toBeCloseTo(1, 2);
	step.delete();
	stl.delete();
}

it.each(['long-edge', 'short-edge'] as const)('builds four %s slots with clear removal paths', async kind => {
	const p = example('four-drives');
	delete p.drawer;
	const row = p.placements[0]!;
	row.pose = { kind };
	if (kind === 'short-edge') row.rotation = 90;
	const { items, binSize, rimZ } = planProject(p);
	const { bin } = buildOrganizerManifold(p);
	const overlays = buildObjectOverlays(p);
	expect(overlays).toHaveLength(4);
	expect(bin.boundingBox().max).toEqual([binSize[0] / 2, binSize[1] / 2, expect.closeTo(binSize[2], 2)]);
	for (const [i, item] of items.entries()) {
		const y = item.position[1];
		expect(material(bin, 0, y, rimZ - 24.3)).toBe(true);
		expect(material(bin, 0, y + 6.7, rimZ - 22)).toBe(false);
		expect(material(bin, 0, y + 7, rimZ - 2)).toBe(true);
		expect(bin.intersect(overlays[i]!.solid).volume()).toBeCloseTo(0);
	}
	await roundTrip(bin, buildOrganizerOCCT(p).bin);
}, 60000);

it('cuts the pivot below the irregular plier outline', async () => {
	const p = example('stepped-pliers');
	const { rimZ } = planProject(p);
	const { bin } = buildOrganizerManifold(p);
	expect(material(bin, 0, 0, rimZ - 10)).toBe(false);
	expect(material(bin, 40, 0, rimZ - 10)).toBe(true);
	expect(material(bin, 40, 0, rimZ - 6)).toBe(false);
	expect(material(bin, -60, 0, rimZ - 6)).toBe(true);
	await roundTrip(bin, buildOrganizerOCCT(p).bin);
}, 60000);

function single() {
	const p = example('mixed');
	p.bin.grid = 'auto';
	p.supports = [{ id: 'tray', kind: 'pocket' }];
	p.objects = [{ id: 'tool', profile: 'shape', size: [28, 12, 14], name: 'Tool' }];
	p.profiles = [{ id: 'shape', kind: 'rectangle', width: 28, depth: 12 }];
	p.placements = [{ ...p.placements[0]!, object: 'tool', position: [0, 0], pocketDepth: 10 }];
	return p;
}

it('limits Bambu exports to the target nozzle and build volume', async () => {
	const p = single();
	p.printer.nozzle = 0.6;
	expect(() => organizer3MF(p)).toThrow(/nozzle/);
	p.printer.nozzle = 0.4;
	p.printer.bed = [350,350,350];
	p.bin.grid = [7,1];
	await expect(organizer3MF(p)).rejects.toThrow(/build volume/);
});

it('fills unused space up to the rim while preserving four independent seats', async () => {
	const p = example('upright-drives');
	expect(new Set(p.placements.map(v => v.object)).size).toBe(4);
	const { items, rimZ } = planProject(p);
	const { bin } = buildOrganizerManifold(p);
	const overlays = buildObjectOverlays(p);
	expect(overlays).toHaveLength(4);
	for (const [i, item] of items.entries()) {
		const y = item.position[1];
		expect(material(bin, 0, y, rimZ - 34.9)).toBe(false);
		expect(material(bin, 0, y, rimZ - 35.1)).toBe(true);
		expect(bin.intersect(overlays[i]!.solid).volume()).toBeCloseTo(0);
	}
	expect(material(bin, 36, -34, rimZ - 1)).toBe(true);
	expect(material(bin, 0, -26, rimZ - 1)).toBe(true);
	await roundTrip(bin, buildOrganizerOCCT(p).bin);
	p.bin.solidFill = false;
	expect(material(buildOrganizerManifold(p).bin, 36, -34, rimZ - 1)).toBe(false);
}, 60000);

it('matches a compensated, rotated pocket in the coupon, planner and both bin kernels', async () => {
	const p = single();
	p.placements[0]!.rotation = 90;
	p.printer.compensation = { x: { designed: 13, measured: 12.6 }, y: -0.1 };
	const plan = planProject(p);
	expect(plan.items[0]!.clearance.max[0]).toBeCloseTo(6.7);
	const coupon = buildCoupon(p, 'slot-0');
	const { bin } = buildOrganizerManifold(p);
	for (const [solid,z] of [[coupon,1], [bin,plan.rimZ - 1]] as const) {
		expect(material(solid, 6.6, 0, z)).toBe(false);
		expect(material(solid, 6.8, 0, z)).toBe(true);
		expect(material(solid, 0, 14.3, z)).toBe(false);
		expect(material(solid, 0, 14.5, z)).toBe(true);
	}
	expect(coupon.boundingBox().min[2]).toBe(0);
	expect(coupon.decompose()).toHaveLength(1);
	expect(coupon.volume()).toBeLessThan(bin.volume() / 10);
	expect(p.placements[0]!.clearance).toEqual([0.5,0.5,0.25]);
	await roundTrip(bin, buildOrganizerOCCT(p).bin);
	coupon.delete();
	bin.delete();
});

it.each(['long-edge','short-edge'] as const)('samples one compensated %s rack slot with a floor', kind => {
	const p = example('four-drives');
	delete p.drawer;
	const row = p.placements[0]!;
	row.pose = { kind };
	if (kind === 'short-edge') row.rotation = 90;
	p.printer.compensation = { y: 0.1 };
	const coupon = buildCoupon(p,'row');
	expect(coupon.status()).toBe('NoError');
	expect(coupon.decompose()).toHaveLength(1);
	expect(coupon.boundingBox().max[0]).toBeLessThan(12);
	expect(material(coupon,0,0,0.5)).toBe(true);
	expect(material(coupon,0,6.8,3)).toBe(false);
	expect(material(coupon,0,7,3)).toBe(true);
	coupon.delete();
});

it('samples only the engaged irregular outline and rejects unavailable seats', () => {
	const p = example('stepped-pliers');
	const coupon = buildCoupon(p,'slot-0');
	expect(material(coupon,-60,0,1)).toBe(false);
	expect(material(coupon,-60,5.8,1)).toBe(true);
	expect(material(coupon,-60,14,1)).toBe(false);
	expect(coupon.decompose()).toHaveLength(1);
	coupon.delete();
	expect(() => buildCoupon(p,'missing')).toThrow(/placement/);
	p.supports[0]!.kind = 'cradle';
	expect(() => buildCoupon(p,'slot-0')).toThrow(/support/);
});

it('keeps inserts independent from the bin, adjacent contour and relieved pocket', async () => {
	const p = example('mixed');
	p.supports.push({ id: 'loose', kind: 'insert' }, { id: 'wall', kind: 'contour' });
	p.placements[1]!.support = 'loose';
	p.placements[2]!.support = 'wall';
	const { bin, inserts } = buildOrganizerManifold(p);
	const { rimZ, floorZ } = planProject(p);
	const insert = inserts[0]!.solid;
	expect(inserts).toHaveLength(1);
	expect(insert.boundingBox().min[2]).toBeCloseTo(floorZ);
	expect(insert.intersect(bin).volume()).toBeCloseTo(0);
	expect(insert.translate(0.2, 0, 5).intersect(bin).volume()).toBeCloseTo(0);
	expect(insert.translate(0.5, 0, 5).intersect(bin).volume()).toBeGreaterThan(0);
	expect(material(bin, -34, -8, rimZ - 1)).toBe(false);
	expect(material(bin, -14, -8, rimZ - 1)).toBe(true);
	expect(material(bin, 65, 30, rimZ - 1)).toBe(true);
	expect(material(bin, 65, 27, rimZ - 1)).toBe(false);
	const step = buildOrganizerOCCT(p);
	await roundTrip(bin, step.bin);
	await roundTrip(insert, step.inserts[0]!.solid);
}, 60000);

it('supports a tilted rack and clears the oblique extraction path', async () => {
	const p = single();
	p.supports[0] = { id: 'tray', kind: 'rack' };
	const seat = p.placements[0]!;
	seat.pose = { kind: 'tilted', axis: 'x', degrees: 70 };
	seat.insertion = [0, 0.3, -1];
	const { bin } = buildOrganizerManifold(p);
	const object = buildObjectOverlays(p)[0]!.solid;
	for (const rise of [0, 3, 6, 9]) {
		expect(object.translate(0, -0.3 * rise, rise).intersect(bin).volume()).toBeCloseTo(0);
	}
	await roundTrip(bin, buildOrganizerOCCT(p).bin);
}, 60000);

it.each(['cradle', 'v-groove'] as const)('seats a 12 mm rod on two spaced %s supports', async kind => {
	const p = single();
	p.supports[0] = { id: 'tray', kind };
	p.profiles = [{ id: 'shape', kind: 'circle', radius: 6 }];
	p.objects[0]!.size = [12, 12, 40];
	p.placements[0] = { ...p.placements[0]!, pose: { kind: 'long-edge' },
		clearance: [0.25, 0.25, 0.25], pocketDepth: 8 };
	const { rimZ } = planProject(p);
	const { bin } = buildOrganizerManifold(p);
	const rod = buildObjectOverlays(p)[0]!.solid;
	expect(material(bin, 0, 0, rimZ - 9)).toBe(false);
	for (const y of [-12, 12]) {
		expect(material(bin, 0, y, rimZ - 8.3)).toBe(true);
		expect(material(bin, 0, y, rimZ - 8.2)).toBe(false);
	}
	expect(rod.translate(0, 0, -0.25).intersect(bin).volume()).toBeCloseTo(0);
	expect(rod.translate(0, 0, -0.35).intersect(bin).volume()).toBeGreaterThan(0);
	await roundTrip(bin, buildOrganizerOCCT(p).bin);
}, 60000);

it.each([0, 0.25])('keeps pocket stock and edge contacts out of adjacent seats at %s clearance', async gap => {
	const p = single();
	p.supports.push({ id: 'posts', kind: 'points', points: [[-9, -6, 0], [9, -6, 0], [0, 6, 0]] });
	const pocket = p.placements[0]!;
	pocket.clearance = [gap, gap, gap];
	pocket.grip = [0, 0, 0];
	pocket.position = [0, -10];
	p.placements.push({ ...pocket, id: 'adjacent', support: 'posts', pocketDepth: 5,
		position: [0, 3.2 + 2 * gap] });
	const plan = planProject(p);
	expect(plan.fit).toBe('fits');
	const { bin } = buildOrganizerManifold(p);
	for (const { solid } of buildObjectOverlays(p)) expect(solid.intersect(bin).volume()).toBeCloseTo(0);
	for (const item of plan.items) {
		const { min, max } = item.clearance;
		const channel = M.Manifold.cube([max[0] - min[0], max[1] - min[1], plan.rimZ - min[2]]).translate(min);
		// Posts touch the object itself, above the bottom of its clearance box.
		const cut = item.support === 'posts' ? channel.translate(0, 0, gap) : channel;
		expect(cut.intersect(bin).volume()).toBeCloseTo(0);
	}
	await roundTrip(bin, buildOrganizerOCCT(p).bin);
}, 60000);

it('allows separate loose inserts only when their sockets fit', () => {
	const p = single();
	p.bin.lip = false;
	p.bin.grid = [2, 2];
	p.supports = [{ id: 'tray', kind: 'insert' }];
	p.placements[0] = { ...p.placements[0]!, quantity: 2, position: [0, -8], step: [0, 16], grip: [0, 0, 0] };
	expect(() => buildOrganizerManifold(p)).toThrow('insert socket');
	p.placements[0].position = [0, -11];
	p.placements[0].step = [0, 22];
	const { bin, inserts } = buildOrganizerManifold(p);
	expect(inserts).toHaveLength(2);
	for (const { solid } of inserts) expect(solid.intersect(bin).volume()).toBeCloseTo(0);
});

it('places individual posts at transformed contacts above a custom floor and screw holes', async () => {
	const p = single();
	p.bin.floor = 3;
	p.placements[0]!.rotation = 90;
	p.supports[0] = { id: 'tray', kind: 'points', points: [[-9, -4, 0], [9, -4, 0], [0, 4, 0]] };
	const options = { magnetHoles: true, screwHoles: true };
	const { floorZ, rimZ } = planProject(p);
	const { bin } = buildOrganizerManifold(p, options);
	expect(material(bin, 4, -9, rimZ - 10.1)).toBe(true);
	expect(material(bin, 4, -9, rimZ - 9.9)).toBe(false);
	expect(material(bin, 0, 0, floorZ - 0.1)).toBe(true);
	expect(material(bin, 0, 0, floorZ + 0.1)).toBe(false);
	expect(material(bin, 13, 13, 5)).toBe(false);
	expect(material(bin, 15, 13, 1)).toBe(false);
	await roundTrip(bin, buildOrganizerOCCT(p, options).bin);
}, 60000);

it('preserves profile holes through planar operations and extrusion', async () => {
	const p = single();
	p.profiles = [
		{ id: 'slot', kind: 'slot', length: 26, width: 10 },
		{ id: 'rim', kind: 'offset', input: 'slot', distance: 1 },
		{ id: 'hex', kind: 'hexagon', radius: 3 },
		{ id: 'hole', kind: 'circle', radius: 2, center: [8, 0] },
		{ id: 'voids', kind: 'union', inputs: ['hex', 'hole'] },
		{ id: 'cut', kind: 'subtract', inputs: ['rim', 'voids'] },
		{ id: 'frame', kind: 'polygon', rings: [[[-14, -6], [14, -6], [14, 6], [-14, 6]],
			[[-10, -2], [-10, 2], [-6, 2], [-6, -2]]] },
		{ id: 'face', kind: 'intersect', inputs: ['cut', 'frame'] },
		{ id: 'shape', kind: 'extrude', input: 'face', height: 14 }
	];
	const { bin } = buildOrganizerManifold(p);
	const { rimZ } = planProject(p);
	for (const x of [-8, 0, 8]) expect(material(bin, x, 0, rimZ - 1)).toBe(true);
	expect(material(bin, 4, 0, rimZ - 1)).toBe(false);
	await roundTrip(bin, buildOrganizerOCCT(p).bin);
}, 60000);

it('interpolates a loft and allows its widest section to lift out', async () => {
	const p = single();
	p.profiles = [
		{ id: 'small', kind: 'rectangle', width: 10, depth: 6 },
		{ id: 'large', kind: 'rectangle', width: 28, depth: 12 },
		{ id: 'shape', kind: 'loft', sections: [{ z: 0, profile: 'small' }, { z: 14, profile: 'large' }] }
	];
	const { rimZ } = planProject(p);
	const { bin } = buildOrganizerManifold(p);
	const object = buildObjectOverlays(p)[0]!.solid;
	expect(object.slice(rimZ - 3).area()).toBeCloseTo(19 * 9);
	expect(material(bin, 9, 0, rimZ - 8)).toBe(true);
	expect(material(bin, 9, 0, rimZ - 2)).toBe(false);
	await roundTrip(bin, buildOrganizerOCCT(p).bin);
}, 60000);

it('exports only the shell and loose insert as separate printable files', async () => {
	const p = single();
	p.bin.grid = [2, 1];
	p.supports = [{ id: 'tray', kind: 'insert' }];
	const preview = previewOrganizer(p);
	expect(preview.inserts[0]!.id).toBe('slot-0:0');
	expect(preview.objects[0]!.mesh.vertices.length).toBeGreaterThan(0);
	for (const [exporter, extension] of [[organizerSTL, 'stl'], [organizerSTEP, 'step'], [organizer3MF, '3mf']] as const) {
		const { filename, blob } = await exporter(p);
		expect(filename).toBe('organizer.zip');
		const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
		expect(Object.keys(files)).toEqual(['organizer.' + extension, 'insert-slot-0-0.' + extension]);
	}
}, 30000);

it('rejects blocked layouts, empty cuts and inserts that cannot pass the lip', () => {
	const p = single();
	p.placements[0]!.pocketDepth = 35;
	expect(() => buildOrganizerManifold(p)).toThrow('floor');
	p.placements[0]!.pocketDepth = 10;
	p.profiles.push({ kind: 'subtract', id: 'empty', inputs: ['shape', 'shape'] });
	p.objects[0]!.profile = 'empty';
	expect(() => buildOrganizerOCCT(p)).toThrow('empty seat');
	p.objects[0]!.profile = 'shape';
	p.placements[0]!.position = [2, 0];
	p.supports = [{ id: 'tray', kind: 'insert' }];
	expect(() => buildOrganizerManifold(p)).toThrow('insert');
});
