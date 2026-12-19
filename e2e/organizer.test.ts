import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import init from 'manifold-3d';
import { manifoldToStlBytes } from '../src/lib/cad/mesh-util';
import { parseProject } from '../src/lib/organizer/project';
import { readStl } from '../src/lib/cad/profiles/stl';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function save(page: Page, name = 'Save JSON') {
	const pending = page.waitForEvent('download');
	await button(page,name).click();
	return readFile(await (await pending).path());
}

async function printable(data: Buffer) {
	const m = await init();
	m.setup();
	const { vertices, triangles } = await readStl(new File([Uint8Array.from(data)],'sample.stl'));
	const mesh = new m.Mesh({ numProp:3,vertProperties:vertices,triVerts:triangles });
	const solid = new m.Manifold(mesh.merge());
	expect(solid.status()).toBe('NoError');
	expect(solid.volume()).toBeGreaterThan(0);
	const parts = solid.decompose();
	expect(parts).toHaveLength(1);
	for (const part of parts) part.delete();
	const box = solid.boundingBox();
	solid.delete();
	return box;
}

async function agentRoundTrip(page: Page) {
	await page.getByLabel('Name',{exact:true}).fill('Measured tool');
	await page.getByLabel('Name',{exact:true}).blur();
	const project = parseProject((await save(page)).toString());
	const response = JSON.parse(execFileSync(process.execPath,['src/local/main.ts','calibrate'],{
		input:JSON.stringify({ project,compensation:{x:0.1} }),encoding:'utf8'
	}));
	expect(response.project).toEqual({ ...project,printer:{ ...project.printer,compensation:{x:0.1} } });
	await page.goto(response.link);
	await expect(page.getByRole('button',{name:/Measured tool ×/})).toBeVisible();
	expect(parseProject((await save(page)).toString())).toEqual(response.project);
	const bin = await printable(await save(page,'STL'));
	expect(bin.max[2]).toBeCloseTo(response.binSize[2],2);
}

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('gridfinity-language','en'));
	await page.goto('/organizer');
	await expect(page.getByRole('heading', { name: 'Object organizer' })).toBeVisible();
});

test('edits independent drive slots and exports the solid organizer to Bambu Studio', async ({ page }) => {
	await page.getByLabel('Examples').selectOption({ label: 'Four upright drives' });
	const fill = page.getByLabel('Solid body');
	await expect(fill).toBeChecked();
	await fill.uncheck();
	expect(parseProject((await save(page)).toString()).bin.solidFill).toBe(false);
	await fill.check();
	await page.getByLabel('Name',{exact:true}).fill('First drive');
	await page.getByLabel('Name',{exact:true}).blur();
	const p = parseProject((await save(page)).toString());
	expect(p.objects.map(o => o.name).slice(0,2)).toEqual(['First drive','Samsung T7 #2']);
	expect(p.bin.solidFill).toBe(true);
	expect(p.printer.bambuProfile).toBe('fast');
	const files = unzipSync(await save(page,'Bambu 3MF'));
	expect(JSON.parse(Buffer.from(files['Metadata/project_settings.config']!).toString())).toMatchObject({
		print_settings_id: '0.24mm Standard @BBL X2D', wall_loops: '2', layer_height: '0.24',
		sparse_infill_pattern: 'adaptivecubic', sparse_infill_density: '8%'
	});
	await page.getByLabel('Bambu profile').selectOption('balanced');
	expect(parseProject((await save(page)).toString()).printer.bambuProfile).toBe('balanced');
});

test('round trips editable agent files and UTF-8 links, rejects invalid imports without replacing edits', async ({ page }) => {
	await page.locator('input[accept^=".json"]').setInputFiles('examples/organizers/mixed.json');
	await expect(page.getByText('Items · 3')).toBeVisible();
	await page.getByLabel('Name',{exact:true}).fill('Dysk Łódź');
	await page.getByLabel('Name',{exact:true}).blur();
	const buffer = await save(page);
	const design = parseProject(buffer.toString());
	expect(design.objects[0]!.name).toBe('Dysk Łódź');
	await button(page,'Copy link').click();
	const url = await page.getByLabel(/Link includes/).inputValue();
	expect(url).toMatch(/\/organizer#project=[a-zA-Z0-9_-]+$/);
	await page.goto('/');
	await page.goto(url);
	await expect(page.getByLabel('Name',{exact:true})).toHaveValue('Dysk Łódź');
	expect(parseProject((await save(page)).toString())).toEqual(design);
	await button(page,'↻ 90°').click();
	await expect(page).toHaveURL(/\/organizer$/);
	await button(page,'↶ Undo').click();
	await page.locator('input[accept^=".json"]').setInputFiles({ name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{}') });
	await expect(page.getByRole('alert')).toBeVisible();
	expect(parseProject((await save(page)).toString())).toEqual(design);
	await page.goto('/?w=4&l=3&h=5');
	await expect(page.locator('input[type=number]').first()).toHaveValue('4');
});

test('samples dimensions and reloads a measured printer profile on a different rack', async ({page}) => {
	await page.getByLabel('Dimensions X').fill('59');
	await page.getByLabel('Dimensions X').blur();
	await page.getByRole('complementary').getByText('Printer',{exact:true}).click();
	await expect(page.getByLabel('Designed Y')).toHaveValue('28.8');
	await page.getByLabel('Measured Y').fill('28.6');
	await button(page,'Apply measurement Y').click();
	await expect(page.getByLabel('Correction per side Y')).toHaveValue('0.1');
	await expect(page.getByLabel('Designed Y')).toHaveValue('29');
	await expect(page.getByLabel('Measured Y')).toHaveValue('');
	const outline = await printable(await save(page,'Fit sample STL · Case'));
	expect(outline.max[1]-outline.min[1]).toBeCloseTo(28+2*(0.4+0.1+1.6),3);
	await button(page,'Save printer profile').click();
	await page.getByLabel('Entry name').fill('PLA 0.4');
	await button(page,'Save').click();
	await button(page,'Close').click();
	await page.getByLabel('Examples').selectOption({label:'Four drives'});
	await button(page,'Library').click();
	await button(page,'Load').click();
	await expect(page.getByText('Last reading Y · 28.8 → 28.6 mm')).toBeVisible();
	await expect(page.getByLabel('Designed Y')).toHaveValue('13.8');
	await expect(page.getByLabel('Designed X')).toHaveValue('');
	const slot = await printable(await save(page,'Fit sample STL · Portable HDD'));
	expect(slot.max[1]-slot.min[1]).toBeCloseTo(12.6+2*(0.5+0.1+1.6),3);
	await page.getByLabel('Measured Y').fill('13.6');
	await button(page,'Apply measurement Y').click();
	await expect(page.getByLabel('Correction per side Y')).toHaveValue('0.1');
	expect(parseProject((await save(page)).toString()).printer.compensation?.y).toEqual({designed:13.8,measured:13.6});
	await page.getByLabel('Examples').selectOption({label:'New project'});
	await page.getByLabel('Dimensions X').fill('61');
	await agentRoundTrip(page);
});

test('reports edit cancellation while a STEP worker is running', async ({page}) => {
	await page.route('**/*.wasm', async route => {
		await page.getByRole('alert').waitFor();
		await route.abort();
	});
	await button(page,'STEP').click();
	await expect(button(page,'Cancel · step…')).toBeVisible();
	await button(page,'↻ 90°').click();
	await expect(page.getByRole('alert')).toContainText('STEP export cancelled');
	await expect(button(page,'STEP')).toBeEnabled();
});

test('three added cases fit the default bed and dense STL projections remain editable', async ({page}) => {
	await button(page,'+ Dimensions').click();
	await button(page,'Duplicate').click();
	await expect(page.getByText('5 × 1 U')).toBeVisible();
	await expect(button(page,'STL')).toBeEnabled();
	const m = await init();
	m.setup();
	const cylinder = m.Manifold.cylinder(12,25,25,2500);
	const buffer = Buffer.from(manifoldToStlBytes(cylinder));
	cylinder.delete();
	await button(page,'STL / STEP').click();
	await page.getByLabel('Local model').setInputFiles({ name:'dense.stl',mimeType:'model/stl',buffer });
	await page.getByLabel('Model units').selectOption('mm');
	await button(page,'Import in mm').click();
	await button(page,'Use outline in organizer').click();
	await expect(button(page,'Edit curves')).toBeVisible();
	const design = parseProject((await save(page)).toString());
	expect(design.objects.at(-1)?.size).toEqual([50,50,12]);
});

test('edits both drive orientations, shows collisions and restores a printable layout', async ({ page }) => {
	await page.getByLabel('Examples').selectOption({ label:'Four drives' });
	await expect(page.getByRole('combobox',{name:'Pose',exact:true})).toHaveValue('long-edge');
	await page.getByRole('combobox',{name:'Pose',exact:true}).selectOption('short-edge');
	await expect(button(page,'STL')).toBeDisabled();
	await expect(button(page,'Fit sample STL · Portable HDD')).toBeDisabled();
	await button(page,'↻ 90°').click();
	await page.getByText('Bin and drawer').click();
	await page.getByLabel('Constrain to drawer').uncheck();
	await expect(button(page,'STL')).toBeEnabled();
	await button(page,'3D').click();
	await page.getByLabel('Removal paths').check();
	await expect(page.locator('canvas')).toBeVisible();
	await expect(page.getByText(/check tipping resistance/)).toHaveCount(4);
	await expect(page.getByText('Bounds preview')).toHaveCount(0, { timeout:15000 });
	await expect(button(page,'STL')).toBeEnabled({timeout:15000});
	const stl = await save(page,'STL');
	expect(stl.length).toBe(84+50*stl.readUInt32LE(80));
	await page.getByLabel('Examples').selectOption({ label:'Stepped pliers' });
	await expect(page.getByRole('combobox',{name:'Support',exact:true})).toHaveValue('stepped');
	await expect(button(page,'STEP')).toBeEnabled({timeout:15000});
	expect((await save(page,'STEP')).toString()).toContain('ISO-10303-21');
});

test('edits objects, ranks variants, saves the local library and reloads offline on mobile', async ({ page,context }) => {
	await page.setViewportSize({width:375,height:812});
	await button(page,'Duplicate').click();
	await expect(page.getByText('Items · 2')).toBeVisible();
	await button(page,'Rank layouts').click();
	await page.getByRole('button',{name:/^#1 ·/}).click();
	await button(page,'↶ Undo').click();
	await button(page,'Library').click();
	await button(page,'Save').click();
	await button(page,'Close').click();
	await page.evaluate(async () => { await navigator.serviceWorker.ready; });
	await page.reload();
	await button(page,'3D').click();
	await expect(page.getByText('✓ Fits')).toBeVisible();
	await expect(page.getByRole('alert')).toHaveCount(0);
	await context.setOffline(true);
	await page.reload();
	await button(page,'Rank layouts').click();
	await expect(page.getByRole('button',{name:/^#1 ·/})).toBeVisible();
	const stl = await save(page,'STL');
	expect(stl.length).toBe(84+50*stl.readUInt32LE(80));
	await button(page,'Library').click();
	await button(page,'Add').click();
	await expect(page.getByText('Items · 2')).toBeVisible();
	await page.getByLabel('Language').selectOption('pl');
	await expect(page.getByText('Przedmioty · 2')).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

for (const ext of ['stl','step']) {
	test('adds the local ' + ext + ' projection',async ({page}) => {
		await button(page,'STL / STEP').click();
		await page.getByLabel('Local model').setInputFiles('e2e/fixtures/step-block.'+ext);
		if (ext === 'stl') await page.getByLabel('Model units').selectOption('mm');
		await button(page,'Import in mm').click();
		await button(page,'Use outline in organizer').click();
		await expect(page.getByText('Items · 2')).toBeVisible();
		const data = parseProject((await save(page)).toString());
		expect(data.profiles.at(-1)?.kind).toBe('polygon');
		await agentRoundTrip(page);
	});
}

test('creates a measured outline and edits a curve', async ({page}) => {
	await button(page,'Photo or SVG').click();
	await page.locator('dialog input[type=file]').setInputFiles({
		name:'shape.svg',mimeType:'image/svg+xml',buffer:Buffer.from('<svg><rect width="40" height="20"/></svg>')
	});
	await page.getByRole('spinbutton',{name:'SVG outline width'}).fill('60');
	await button(page,'Add outline').click();
	await expect(page.getByLabel('Dimensions X')).toHaveValue('60');
	await button(page,'Edit curves').click();
	const handle = await page.getByLabel('Sketch').locator('circle').nth(1).boundingBox();
	await page.mouse.move(handle!.x+handle!.width/2,handle!.y+handle!.height/2);
	await page.mouse.down();
	await page.mouse.move(handle!.x,handle!.y-20);
	await page.mouse.up();
	await button(page,'Apply outline').click();
	const shape = parseProject((await save(page)).toString()).profiles.at(-1)!;
	expect(shape.kind === 'polygon' && shape.rings[0]!.length).toBeGreaterThan(4);
});

test('adds a calibrated local photograph without uploading it', async ({page}) => {
	const uploads: string[] = [];
	page.on('request', r => { if (r.method() !== 'GET' || r.url().startsWith('https:')) uploads.push(r.url()); });
	await button(page,'Photo or SVG').click();
	const photo = await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = 250;
		canvas.height = 337;
		const ctx = canvas.getContext('2d')!;
		ctx.fillRect(0,0,250,337);
		ctx.fillStyle = 'white';
		ctx.fillRect(20,20,210,297);
		ctx.fillStyle = 'black';
		ctx.fillRect(45,70,50,35);
		return canvas.toDataURL().split(',')[1]!;
	});
	await page.locator('dialog input[type=file]').setInputFiles({
		name:'photo.png',mimeType:'image/png',buffer:Buffer.from(photo,'base64')
	});
	await button(page,'Rectify and trace').click();
	await button(page,'Add outline').click();
	await expect(page.getByLabel('Dimensions X')).toHaveValue('50');
	await agentRoundTrip(page);
	expect(uploads).toEqual([]);
});

test('draws a freehand part, moves it and restores its position', async ({page}) => {
	await button(page,'Freehand').click();
	const box = (await page.getByLabel('Sketch').boundingBox())!;
	const x = box.x+box.width/2, y = box.y+box.height/2;
	await page.mouse.move(x-60,y-40);
	await page.mouse.down();
	for (const [dx,dy] of [[60,-40],[40,20],[-60,40]] as const) await page.mouse.move(x+dx,y+dy);
	await page.mouse.up();
	await button(page,'Apply outline').click();
	const position = page.getByLabel('Position X');
	const before = await position.inputValue();
	const part = (await page.getByRole('button',{name:'Sketch 2'}).boundingBox())!;
	await page.mouse.move(part.x+part.width/2,part.y+part.height/2);
	await page.mouse.down();
	await page.mouse.move(part.x+part.width/2+25,part.y+part.height/2);
	await page.mouse.up();
	await expect(position).not.toHaveValue(before);
	await button(page,'↶ Undo').click();
	await expect(position).toHaveValue(before);
});
