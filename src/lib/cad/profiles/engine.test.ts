import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import init, { type ManifoldToplevel } from 'manifold-3d';
import initOC from 'replicad-opencascadejs';
import { makeBaseBox, setOC } from 'replicad';
import { loadProfile, readStep } from './engine';
import { MAX_BYTES, MAX_TRIANGLES, profileSvg, type Ring } from './profile';

let M: ManifoldToplevel;
beforeAll(async () => {
	M = await init();
	M.setup();
	setOC(await initOC());
}, 30000);

function fixture(name: string) {
	return new File([new Uint8Array(readFileSync('e2e/fixtures/' + name))], name);
}

function area(rings: Ring[]) {
	return rings.reduce((sum, ring) => sum + ring.reduce((a, [x, y], i) => {
		const [u, v] = ring[(i + 1) % ring.length]!;
		return a + (x * v - y * u) / 2;
	}, 0), 0);
}

describe('CAD profiles', () => {
	it.each(['step-block.stl', 'step-block.step'])('aligns the projection and sections of %s', async (name) => {
		const model = await loadProfile(M, fixture(name));
		try {
			const view = model.orient('Z', 'mm');
			expect(view.size).toEqual([20, 10, 9]);
			expect(area(view.outline)).toBeCloseTo(200);
			expect(area(model.slice(2))).toBeCloseTo(200);
			const upper = model.slice(4);
			expect(area(upper)).toBeCloseTo(48);
			expect(Math.min(...upper.flat().map(([x]) => x))).toBeCloseTo(6);
			expect(() => model.slice(10)).toThrow('height');
			expect(model.orient('-Z', 'mm').size).toEqual(view.size);
			expect(area(model.slice(1))).toBeCloseTo(48);
		} finally {
			model.dispose();
		}
	}, 30000);

	it('keeps disjoint components and holes in both binary STL profiles and SVG', async () => {
		const file = fixture('frame.stl');
		const bytes = new Uint8Array(await file.arrayBuffer());
		bytes.set(new TextEncoder().encode('solid binary'));
		const model = await loadProfile(M, new File([bytes], 'frame.STL'));
		try {
			const view = model.orient('Z', 'mm');
			expect(view.size).toEqual([26, 12, 8]);
			for (const rings of [view.outline, model.slice(4)]) {
				expect(rings).toHaveLength(3);
				expect(area(rings)).toBeCloseTo(188);
				const svg = profileSvg(view, rings);
				expect(svg).toContain('width="26mm" height="12mm"');
				expect(svg).toContain('fill-rule="evenodd"');
				expect(svg.match(/M/g)).toHaveLength(3);
			}
		} finally {
			model.dispose();
		}
	});

	it('applies STL units once and takes heights along the selected axis', async () => {
		const model = await loadProfile(M, fixture('step-block.stl'));
		try {
			const view = model.orient('X', 'in');
			expect(view.size[2]).toBeCloseTo(508);
			expect(area(model.slice(254))).toBeCloseTo((10 * 3 + 6 * 6) * 25.4 ** 2);
			expect(model.orient('Y', 'cm').size).toEqual([200, 90, 100]);
			expect(model.orient('Z', 'mm').size).toEqual([20, 10, 9]);
		} finally {
			model.dispose();
		}
	});

	it('bounds STEP dimensions before tessellation, even for simple solids', async () => {
		const box = makeBaseBox(1200, 5, 5);
		try {
			const file = new File([box.blobSTEP()], 'long.step');
			await expect(readStep(file)).rejects.toThrow('complex');
		} finally {
			box.delete();
		}
	});

	it('reads padded binary and whitespace-separated ASCII facets', async () => {
		const ascii = await fixture('step-block.stl').text();
		for (const file of [
			new File([fixture('frame.stl'), '\r\n'], 'padded.stl'),
			new File([ascii.replaceAll('\n', ' ')], 'compact.stl')
		]) {
			const model = await loadProfile(M, file);
			try {
				expect(model.orient('Z', 'mm').outline.length).toBeGreaterThan(0);
			} finally {
				model.dispose();
			}
		}
	});

	it('rejects broken, truncated, unsupported and excessive input', async () => {
		const text = await fixture('step-block.stl').text();
		const open = text.replace(/facet normal[\s\S]*?endfacet/, '');
		const binary = await fixture('frame.stl').arrayBuffer();
		const large = new ArrayBuffer(84 + 50 * (MAX_TRIANGLES + 1));
		new DataView(large).setUint32(80, MAX_TRIANGLES + 1, true);
		const bad = binary.slice(0);
		new DataView(bad).setFloat32(96, NaN, true);
		for (const [file, message] of [
			[new File([open], 'open.stl'), /mesh/],
			[new File([binary.slice(0, -1)], 'broken.stl'), /STL/],
			[new File([bad], 'bad.stl'), /mesh/],
			[new File([text], 'bad.obj'), /format/],
			[new File([text], 'bad.stp'), /STEP/],
			[new File([large], 'large.stl'), /complex/],
			[new File([new ArrayBuffer(MAX_BYTES + 1)], 'huge.step'), /size/]
		] as const) {
			await expect(loadProfile(M, file)).rejects.toThrow(message);
		}
	});
});
