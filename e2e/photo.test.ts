import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('gridfinity-language', 'en'));
	await page.goto('/photo');
	await expect(page.getByRole('heading', { name: 'Profile capture' })).toBeVisible();
});

async function photo(page: Page, blank = false) {
	const url = await page.evaluate(empty => {
		const canvas = document.createElement('canvas');
		canvas.width = 250;
		canvas.height = 337;
		const ctx = canvas.getContext('2d')!;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.fillStyle = 'white';
		ctx.fillRect(20, 20, 210, 297);
		if (!empty) {
			ctx.fillStyle = 'black';
			ctx.fillRect(45, 70, 50, 35);
			ctx.fillRect(120, 160, 30, 40);
		}
		return canvas.toDataURL();
	}, blank);
	await page.locator('input[type=file]:visible').setInputFiles({
		name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(url.split(',')[1]!, 'base64')
	});
}

async function vector(page: Page, xml: string) {
	await page.locator('input[type=file]:visible').setInputFiles({
		name: 'drawing.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(xml)
	});
}

async function save(page: Page, name: RegExp) {
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name }).click();
	return readFile(await (await download).path(), 'utf8');
}

test('detects an A4 sheet, edits one outline and exports measured sizes locally', async ({ page }) => {
	const uploads: string[] = [];
	page.on('request', request => {
		if (request.method() !== 'GET' || request.url().startsWith('https://')) uploads.push(request.url());
	});
	await photo(page);
	await expect(page.getByRole('button', { name: /Download outline/ })).toBeDisabled();
	await page.getByText('Rectify and trace').click();
	await expect(page.locator('polygon')).toHaveCount(2);
	await expect(page.locator('output')).toHaveText('105.00 × 130.00 mm');
	await page.getByText('Remove', { exact: true }).click();
	await expect(page.locator('output')).toHaveText('30.00 × 40.00 mm');
	await page.getByLabel('Width (mm)').fill('33');
	await page.getByLabel('Thickness (mm)').fill('12');
	const svg = await save(page, /Download outline/);
	expect(svg).toContain('width="33mm" height="40mm"');
	expect(svg).toContain('data-thickness-mm="12"');
	expect(uploads).toEqual([]);
});

test('rejects unsafe markup, requires explicit SVG scale and retains a side profile', async ({ page }) => {
	await vector(page, '<svg onload="alert(1)"><image href="x"/></svg>');
	await expect(page.getByRole('alert')).toBeVisible();
	await vector(page, '<svg><polygon points="0,0 40,0 40,20 0,20"/></svg>');
	await expect(page.getByRole('button', { name: /Download outline/ })).toBeDisabled();
	await page.getByRole('spinbutton', { name: 'SVG outline width' }).fill('80');
	await expect(page.locator('output')).toHaveText('80.00 × 40.00 mm');
	await page.getByText(/Side view/).click();
	await vector(page, '<svg><rect width="10" height="5"/></svg>');
	await page.getByRole('spinbutton', { name: 'SVG outline width' }).fill('14');
	const json = JSON.parse(await save(page, /Save profiles/));
	expect(json.units).toBe('mm');
	expect(json.rings[0][2]).toEqual([80, 40]);
	expect(json.side[0][2]).toEqual([14, 7]);
});

test('clearing optional measurements restores calibrated exports', async ({ page }) => {
	await vector(page, '<svg><rect width="40" height="20"/></svg>');
	await page.getByRole('spinbutton', { name: 'SVG outline width' }).fill('80');
	const width = page.getByRole('spinbutton', { name: 'Width (mm)', exact: true });
	const height = page.getByRole('spinbutton', { name: 'Height (mm)', exact: true });
	const thickness = page.getByLabel('Thickness (mm)');
	await width.fill('90');
	await height.fill('45');
	await thickness.fill('12');
	await expect(page.locator('output')).toHaveText('90.00 × 45.00 mm');
	await width.clear();
	await height.clear();
	await thickness.clear();
	await expect(page.locator('output')).toHaveText('80.00 × 40.00 mm');
	const svg = await save(page, /Download outline/);
	expect(svg).toContain('width="80mm" height="40mm"');
	expect(svg).not.toContain('data-thickness-mm');
	expect(JSON.parse(await save(page, /Save profiles/))).not.toHaveProperty('thickness');
});

test.describe('touch', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
	test('drags a paper corner and taps to switch calibration', async ({ page }) => {
		await photo(page, true);
		const editor = page.getByRole('img', { name: 'Outline editor' });
		const handle = editor.locator('circle').first();
		await expect(handle).toBeInViewport();
		const position = await handle.boundingBox();
		const x = position!.x + position!.width / 2, y = position!.y + position!.height / 2;
		const session = await page.context().newCDPSession(page);
		await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
		// Slow down before release so Chromium doesn't interpret the drag as a fling.
		for (let step = 1; step <= 12; step++) {
			await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
			const fraction = 1 - (1 - step / 12) ** 2;
			await session.send('Input.dispatchTouchEvent', {
				type: 'touchMove', touchPoints: [{ x: x + 24 * fraction, y: y + 20 * fraction }]
			});
		}
		await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await expect.poll(async () => (await handle.boundingBox())!.x).toBeGreaterThan(position!.x + 15);
		await page.getByRole('button', { name: 'Reference line' }).tap();
		await expect(page.getByLabel('Reference length')).toBeVisible();
	});

	test('draws a manual outline with a known reference', async ({ page }) => {
		await photo(page, true);
		await page.getByRole('button', { name: 'Reference line' }).tap();
		await page.getByLabel('Reference length').fill('125');
		await page.getByText('Apply scale').tap();
		await page.getByText('Draw outline').tap();
		const editor = page.getByRole('img', { name: 'Outline editor' });
		for (const [px, py] of [[120, 100], [210, 100], [210, 200], [120, 200]] as const) {
			await editor.tap({ position: { x: px, y: py } });
		}
		await page.getByText('Finish outline').tap();
		await expect(page.locator('polygon')).toHaveCount(1);
		await expect(page.getByRole('button', { name: /Download outline/ })).toBeEnabled();
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
	});
});
