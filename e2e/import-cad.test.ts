import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import init from 'manifold-3d';
import { manifoldToStlBytes } from '../src/lib/cad/mesh-util';

async function download(page: Page, name: string) {
	const pending = page.waitForEvent('download');
	await page.getByRole('button', { name }).click();
	return readFile(await (await pending).path(), 'utf8');
}

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('gridfinity-language', 'en'));
	await page.goto('/import-cad');
});

test('a complex section preserves the projection and kept cuts', async ({ page }) => {
	const M = await init();
	M.setup();
	const { Manifold } = M;
	const block = Manifold.cube([100, 100, 10]);
	const tool = Manifold.cylinder(8, 10, 10, 4096);
	const holes = [20, 50, 80].map(x => tool.translate(x, 50, 6));
	const cutters = Manifold.union(holes);
	const part = block.subtract(cutters);
	const buffer = Buffer.from(manifoldToStlBytes(part));
	for (const solid of [part, cutters, ...holes, tool, block]) solid.delete();
	await page.getByLabel('Local model').setInputFiles({ name: 'cuts.stl', mimeType: 'model/stl', buffer });
	await page.getByLabel('Model units').selectOption('mm');
	await page.getByRole('button', { name: 'Import in mm' }).click();
	await page.getByRole('button', { name: /Keep section/ }).click();
	const z = page.getByLabel('Section height (mm)');
	await z.fill('8');
	await expect(page.getByRole('alert')).toContainText('complex');
	await expect(page.getByText('100 × 100 × 10 mm')).toBeVisible();
	await expect(page.getByLabel('Remove 5 mm')).toBeVisible();
	const saved = JSON.parse(await download(page, 'Profiles JSON'));
	expect(saved.sections).toMatchObject([{ height: 5 }]);
	await z.fill('1');
	const data = JSON.parse(await download(page, 'Profiles JSON'));
	expect(data.sections).toMatchObject([{ height: 1 }, { height: 5 }]);
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('STL import stays local and exports aligned sections and a cut-out SVG', async ({ page }) => {
	const requests: string[] = [];
	page.on('request', request => requests.push(request.method() + ' ' + request.url()));
	const file = page.getByLabel('Local model');
	const load = page.getByRole('button', { name: 'Import in mm' });
	await file.setInputFiles('e2e/fixtures/step-block.stl');
	await expect(load).toBeDisabled();
	await page.getByLabel('Model units').selectOption('mm');
	await load.click();
	await expect(page.getByText('20 × 10 × 9 mm')).toBeVisible();
	const z = page.getByLabel('Section height (mm)');
	await z.fill('2');
	await page.getByRole('button', { name: /Keep section/ }).click();
	await z.fill('5');
	const data = JSON.parse(await download(page, 'Profiles JSON'));
	expect(data).toMatchObject({ units: 'mm', axis: 'Z', size: [20, 10, 9], sections: [{ height: 2 }, { height: 5 }] });
	expect(data.sections[1].rings[0].every(([x]: number[]) => x! >= 6 && x! <= 14)).toBe(true);
	await z.fill('9');
	await expect(page.getByRole('alert')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Profiles JSON' })).toBeDisabled();

	await file.setInputFiles('e2e/fixtures/frame.stl');
	await page.getByLabel('Model units').selectOption('cm');
	await load.click();
	await expect(page.getByText('260 × 120 × 80 mm')).toBeVisible();
	await expect(page.getByText('Contours · 3')).toBeVisible();
	const svg = await download(page, 'Download SVG');
	expect(svg).toContain('width="260mm"');
	expect(svg.match(/M/g)).toHaveLength(3);
	expect(requests.filter(r => !r.startsWith('GET ') || /replicad.*\.wasm/.test(r))).toEqual([]);
});

test('recovers from bad STL and reads a STEP file on a narrow screen', async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 760 });
	const file = page.getByLabel('Local model');
	const load = page.getByRole('button', { name: 'Import in mm' });
	await file.setInputFiles({ name: 'broken.stl', mimeType: 'model/stl', buffer: Buffer.from('broken') });
	await page.getByLabel('Model units').selectOption('mm');
	await load.click();
	await expect(page.getByRole('alert')).toContainText('Invalid or truncated STL');
	await file.setInputFiles('e2e/fixtures/step-block.step');
	await expect(page.getByLabel('Model units')).toBeDisabled();
	await page.getByLabel('Up axis').selectOption('Y');
	await load.click();
	await expect(page.getByText('20 × 9 × 10 mm')).toBeVisible({ timeout: 15000 });
	await page.getByRole('button', { name: 'Section', exact: true }).click();
	await expect(page.getByText('Contours · 1')).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
