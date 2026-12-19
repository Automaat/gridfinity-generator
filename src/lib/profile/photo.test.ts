import { describe, expect, it } from 'vitest';
import { detectPaper, rectify, trace, type Raster } from './photo';
import { bounds, measure, referenceScale, svg, type Ring } from './profile';
import { readSvg } from './svg';

function fixture(width: number, height: number, pixel: (x: number, y: number) => number): Raster {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let i = 0; i < width * height; i++) {
		const value = pixel(i % width, Math.floor(i / width));
		data.set([value, value, value, 255], i * 4);
	}
	return { width, height, data };
}

describe('photo capture', () => {
	it('keeps a large grey body around a darker label', () => {
		const image = fixture(840, 1188, (x, y) => {
			if (x >= 380 && x < 460 && y >= 550 && y < 630) return 20;
			if (x >= 120 && x < 720 && y >= 134 && y < 1054) return 170;
			return 245;
		});
		const outlines = measure(trace(image), 0.25);
		expect(outlines).toHaveLength(1);
		expect(bounds(outlines)).toMatchObject({ width: 150, height: 230 });
	});

	it.each([0, 6, 8])('keeps a small object separate from ±%i levels of paper noise', noise => {
		let seed = 12345;
		const image = fixture(420, 594, (x, y) => {
			if (x >= 160 && x < 240 && y >= 240 && y < 270) return 30;
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			return 245 + noise * (2 * seed / 2 ** 32 - 1);
		});
		const outlines = measure(trace(image), 0.5);
		expect(outlines).toHaveLength(1);
		expect(bounds(outlines)).toMatchObject({ width: 40, height: 15 });
	});

	it('isolates two objects from paper and an attached shadow at known scale', () => {
		const image = fixture(250, 337, (x, y) => {
			if (x < 20 || x >= 230 || y < 20 || y >= 317) return 50;
			if (x >= 40 && x < 90 && y >= 60 && y < 95) return 30;
			if (x >= 45 && x < 99 && y >= 64 && y < 103) return 205;
			if (x >= 130 && x < 180 && y >= 180 && y < 230) return 90;
			return 245;
		});
		const corners = detectPaper(image)!;
		expect(corners).toHaveLength(4);
		const page = rectify(image, corners);
		const profiles = trace(page);
		expect(profiles).toHaveLength(2);
		const measured = measure(profiles, page.scale);
		expect(measured.map(r => Math.round(bounds([r]).height)).toSorted((a, b) => a - b)).toEqual([35, 50]);
		expect(measured.every(r => Math.abs(bounds([r]).width - 50) < 1)).toBe(true);
	});

	it('rectifies a trapezoid instead of just cropping it', () => {
		const image = fixture(960, 960, (x, y) => {
			const u = (x + 0.5 - 480) / (540 + (y + 0.5) / 4);
			return Math.abs(u) < 0.25 && y >= 135 && y < 795 ? 40 : 240;
		});
		const page = rectify(image, [[210, 0], [750, 0], [870, 960], [90, 960]]);
		const [ring] = measure(trace(page), page.scale);
		expect(Math.abs(bounds([ring!]).width - 105)).toBeLessThanOrEqual(2 * page.scale);
		expect(ring!.length).toBeLessThan(12);
	});

	it('traces low-contrast rotated objects without a detected sheet', () => {
		const image = fixture(150, 150, (x, y) => Math.abs(x - 75) + Math.abs(y - 75) < 40 ? 210 : 232);
		expect(detectPaper(image)).toBeNull();
		const [ring] = trace(image);
		expect(ring!.length).toBeLessThan(9);
		expect(bounds([ring!]).width).toBeCloseTo(79, 0);
		expect(trace(fixture(100, 100, () => 231))).toEqual([]);
	});

	it('rejects invalid corners and incomplete rasters', () => {
		expect(() => rectify(fixture(20, 20, () => 0), [[1, 1], [1, 1], [5, 5], [2, 8]])).toThrow(Error);
		expect(() => trace({ width: 10, height: 10, data: new Uint8ClampedArray(1) })).toThrow(Error);
	});
});

describe('metric profiles', () => {
	const ring: Ring = [[-3, 5], [27, 5], [27, 25], [-3, 25]];
	it('scales measured axes, keeps thickness and round-trips geometry', () => {
		const rings = measure([ring], referenceScale([[0, 0], [3, 4]], 10), 50, 25);
		const output = svg(rings, 7);
		expect(output).toContain('width="50mm" height="25mm"');
		expect(output).toContain('data-thickness-mm="7"');
		expect(readSvg(output)).toEqual(rings);
	});
	it('requires valid measurements before export', () => {
		for (const n of [0, -1, NaN, Infinity]) {
			expect(() => measure([ring], n)).toThrow(Error);
			expect(() => measure([ring], 1, n)).toThrow(Error);
			expect(() => referenceScale([[0, 0], [2, 2]], n)).toThrow(Error);
		}
		expect(() => measure([[[0, 0], [1, 1], [2, 2]]], 1)).toThrow(Error);
		expect(() => measure([[[0, 0], [2, 2], [0, 2], [3, 0]]], 1)).toThrow('Crossing edges');
		expect(() => referenceScale([[1, 1], [1, 1]], 5)).toThrow(Error);
	});
	it('reads only inert SVG geometry and treats coordinates as unscaled', () => {
		const shapes = readSvg('<svg width="30mm"><path d="M1 1h10v20H1z"/><rect x="20" width="10" height="8"/></svg>');
		expect(shapes).toHaveLength(2);
		expect(bounds(shapes).width).toBe(29);
	});
	it('extracts only geometry from a plain Inkscape SVG', () => {
		const shapes = readSvg(`<?xml version="1.0" encoding="UTF-8" standalone="no"?>
			<svg version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg">
				<defs id="defs1" />
				<g id="layer1"><rect style="fill:#000000;stroke:none" width="50" height="30" x="20" y="20"/></g>
			</svg>`);
		expect(shapes).toEqual([[[20, 20], [70, 20], [70, 50], [20, 50]]]);
	});

	it.each(['', '<!DOCTYPE svg><svg/>', '<svg><script/></svg>', '<svg><image href="https://invalid"/></svg>',
		'<svg><rect style="fill:url(https://invalid)" width="50" height="30"/></svg>',
		'<svg><defs><circle r="8"/></defs><circle r="2"/></svg>',
		'<svg><rect style="transform:scale(2)" width="50" height="30"/></svg>',
		'<svg xmlns:svg="https://invalid"><circle r="2"/></svg>',
		'<svg onload="bad()"><circle r="1"/></svg>', '<svg><rect width="0" height="5"/></svg>',
		'<svg><polygon points="0,0 1,1"/></svg>', '<svg><path d="M0 0 L1 5 5 7"/></svg>',
		'<svg><path d="M0 0L10 0 1 1e500Z"/></svg>', '<svg><circle r="1"/>'
	])('rejects malformed or active content %s', (s) => expect(() => readSvg(s)).toThrow(Error));
});
