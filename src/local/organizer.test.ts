import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { unzipSync } from 'fflate';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseProject } from '../lib/organizer/project.ts';
import { save } from './files.ts';

const entry = fileURLToPath(new URL('./main.ts', import.meta.url));

async function example(name: string) {
	return parseProject(await readFile('examples/organizers/' + name + '.json', 'utf8'));
}

it('discards an in-flight save on cancellation and keeps the filename reusable', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'organizer-save-'));
	try {
		const controller = new AbortController();
		const pending = save(dir, 'part.stl', 'stl', Buffer.alloc(1024 * 1024), controller.signal);
		controller.abort();
		await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
		expect(await readdir(dir)).toEqual([]);
		await save(dir, 'part.stl', 'stl', 'original');
		await expect(save(dir, 'part.stl', 'stl', 'replacement')).rejects.toMatchObject({ code: 'EEXIST' });
		expect(await readFile(join(dir, 'part.stl'), 'utf8')).toBe('original');
		expect(await readdir(dir)).toEqual(['part.stl']);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

it('cancels a timed-out MCP STEP build without creating its output', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'organizer-abort-'));
	const client = new Client({ name: 'abort-test', version: '1' });
	try {
		await client.connect(new StdioClientTransport({
			command: process.execPath, args: [entry, 'mcp', '--dir', dir]
		}));
		const project = await example('four-drives');
		const args = { project, format: 'step', output: 'abort.step' };
		await expect(client.callTool({ name: 'export', arguments: args }, undefined, { timeout: 150 }))
			.rejects.toMatchObject({ code: -32001 });
		await vi.waitFor(async () => {
			const result = await client.callTool({ name: 'validate', arguments: { project } });
			expect(result.structuredContent).toMatchObject({ fit: 'fits' });
		}, { timeout: 10000 });
		await expect(stat(join(dir, 'abort.step'))).rejects.toMatchObject({ code: 'ENOENT' });
	} finally {
		await client.close();
		await rm(dir, { recursive: true, force: true });
	}
}, 15000);

describe.each(['cli', 'mcp'])('%s organizer', transport => {
	let dir: string;
	const client = new Client({ name: 'integration', version: '1' });
	beforeAll(async () => {
		dir = await mkdtemp(join(tmpdir(), 'organizer-'));
		if (transport === 'mcp') {
			await client.connect(new StdioClientTransport({
				command: process.execPath, args: [entry, 'mcp', '--dir', dir]
			}));
			const { tools } = await client.listTools();
			for (const name of ['add_object','calibrate','coupon']) {
				if (!tools.some(t => t.name === name)) throw new Error('Missing tool ' + name);
			}
		}
	});

	afterAll(async () => {
		await client.close();
		await rm(dir, { recursive: true, force: true });
	});

	async function call(name: string, args: Record<string, unknown>, success = true) {
		if (transport === 'mcp') {
			const result = await client.callTool({ name, arguments: args });
			const body = result.structuredContent as Record<string, unknown> | undefined;
			if (Boolean(result.isError) === success || body?.ok !== success) {
				throw new Error(JSON.stringify(result.content).slice(0, 500));
			}
			return body;
		}
		const child = spawn(process.execPath, [entry, name, '--dir', dir], { stdio: ['pipe', 'pipe', 'inherit'] });
		const exit = once(child, 'close');
		child.stdin.end(JSON.stringify(args));
		let output = '';
		child.stdout.setEncoding('utf8');
		for await (const chunk of child.stdout) output += chunk;
		const result = JSON.parse(output) as Record<string, unknown>;
		const [code] = await exit;
		if (result.ok !== success || code !== (success ? 0 : 1)) throw new Error(output.slice(0, 500));
		return result;
	}

	it('hands off the complete UTF-8 project by file and independently by link', async () => {
		const project = await example('mixed');
		project.objects[0]!.name = 'Dysk 🛠 Łódź';
		await call('design', { project, output: 'editable.json' });
		expect(parseProject(await readFile(join(dir, 'editable.json'), 'utf8'))).toEqual(project);
		expect((await call('open', { file: 'editable.json' })).project).toEqual(project);
		const link = '/organizer#project=' + Buffer.from(JSON.stringify(project)).toString('base64url');
		expect(await call('open', { link })).toMatchObject({ project, link, units: 'mm' });
		await call('open', { link: link + '=' }, false);
		await call('open', { link: '/organizer#project=e30' }, false);
	}, 15000);

	it('saves measurements with the printer, reuses them by link and file and exports selected coupons', async () => {
		const project = await example('mixed');
		const compensation = { x: 0.1, y: { designed: 49, measured: 48.8 } };
		const first = await call('calibrate', { project, compensation, output: 'calibrated.json' });
		expect(first.compensationPerSide).toEqual([0.1,expect.closeTo(0.1,6)]);
		expect((await call('open',{ file: 'calibrated.json' })).project).toEqual({
			...project,printer:{ ...project.printer, compensation }
		});
		await call('coupon', { link:first.link, placement:'slot-1', output:'outline.stl' });
		const drives = await example('four-drives');
		drives.printer.compensation = compensation;
		await call('coupon', { project:drives, placement:'row', output:'rack.stl' });
		for (const file of ['outline.stl','rack.stl']) {
			const data = await readFile(join(dir,file));
			expect(data.length).toBe(84 + data.readUInt32LE(80)*50);
			expect(data.length).toBeGreaterThan(600);
		}
		await call('calibrate',{ project,compensation:{x:{designed:10,measured:0}} },false);
		const bad = await call('calibrate',{ project,compensation:{x:-1} });
		expect(bad.fit).toBe('blocked');
		await call('coupon',{ link:bad.link, placement:'slot-1',output:'bad.stl' },false);
		await call('coupon',{ project, placement:'missing', output:'bad.stl' },false);
		drives.placements[0]!.insertion = [0,0,1];
		const failure = await call('coupon',{ project:drives, placement:'row',output:'bad.stl' },false);
		expect(failure.diagnostics).toContainEqual(expect.objectContaining({ code:'withdrawal' }));
		expect(await readdir(dir)).not.toContain('bad.stl');
	},30000);

	it('diagnoses a short-edge drawer clash, corrects it and ranks editable variants', async () => {
		const project = await example('four-drives');
		const row = project.placements[0]!;
		row.pose.kind = 'short-edge';
		row.rotation = 90;
		expect(await call('validate', { project })).toMatchObject({
			fit: 'blocked', diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'drawer-height' })])
		});
		await call('preview', { project, output: 'short.png' }, false);
		await call('coupon', { project, placement:'row', output:'short.stl' }, false);
		project.drawer![2] = 135;
		await call('coupon', { project, placement:'row', output:'short.stl' });
		expect(await call('preview', { project, output: 'short.png' })).toMatchObject({ instances: 4 });
		const result = await call('optimize', { project, options: { limit: 3 } });
		const choices = result.alternatives as { project: unknown }[];
		expect(choices.length).toBeGreaterThan(1);
		for (const choice of choices) expect(parseProject(JSON.stringify(choice.project)).objects).toEqual(project.objects);
	}, 30000);

	it.each(['four-drives', 'mixed', 'stepped-pliers'])('builds printable %s geometry and a shaded PNG', async name => {
		const project = await example(name);
		const result = await call('estimate', { project });
		expect(result.filamentGrams).toBeGreaterThan(0);
		expect(result.printTimeMinutes).toBeGreaterThan(0);
		const output = name + '.png';
		await call('preview', { project, output });
		const stats = await sharp(join(dir, output)).stats();
		expect(stats.channels[0]!.stdev).toBeGreaterThan(10);
		await call('export', { project, format: 'stl', output: name + '.stl' });
		const stl = await readFile(join(dir, name + '.stl'));
		const count = stl.readUInt32LE(80);
		expect(count).toBeGreaterThan(100);
		expect(stl.length).toBe(84 + 50 * count);
		const max = [-Infinity, -Infinity, -Infinity];
		const min = [Infinity, Infinity, Infinity];
		for (let i = 0; i < count; i++) {
			for (let j = 0; j < 9; j++) {
				const v = stl.readFloatLE(96 + 50 * i + j * 4);
				max[j % 3] = Math.max(max[j % 3]!, v);
				min[j % 3] = Math.min(min[j % 3]!, v);
			}
		}
		// Compare nominal dimensions to the tessellated lip at 0.01 mm precision.
		for (const [i, mm] of (result.binSize as number[]).entries()) expect(max[i]! - min[i]!).toBeCloseTo(mm, 2);
	}, 60000);

	it('exports a Bambu project with one printable solid and sparse infill', async () => {
		const project = await example('four-drives');
		const args = { project, format: '3mf', output: 'rack.3mf' };
		await call('export', args);
		const files = unzipSync(await readFile(join(dir, args.output)));
		const xml = Buffer.from(files['3D/3dmodel.model']!).toString();
		expect(xml.match(/<mesh>/g)).toHaveLength(1);
		expect(xml).toContain('unit="millimeter"');
		expect(xml).toContain('<triangle ');
		expect(JSON.parse(Buffer.from(files['Metadata/project_settings.config']!).toString())).toMatchObject({
			printer_settings_id: 'Bambu Lab X2D 0.4 nozzle', wall_loops: '3', sparse_infill_pattern: 'gyroid',
			sparse_infill_density: '12%', top_shell_layers: '5', bottom_shell_layers: '4'
		});
		expect(Object.keys(files).some(key => key.includes('gcode'))).toBe(false);
		const fast = await example('upright-drives');
		await call('export', { project: fast, format: '3mf', output: 'fast.3mf' });
		const parts = unzipSync(await readFile(join(dir, 'fast.3mf')));
		expect(JSON.parse(Buffer.from(parts['Metadata/project_settings.config']!).toString())).toMatchObject({
			wall_loops: '2', layer_height: '0.24', sparse_infill_pattern: 'adaptivecubic', sparse_infill_density: '8%',
			top_shell_layers: '4', bottom_shell_layers: '4'
		});
	});

	it('exports a STEP solid without mixing kernel logs into the protocol', async () => {
		const project = await example('stepped-pliers');
		await call('export', { project, format: 'step', output: 'tool.step' });
		const step = await readFile(join(dir, 'tool.step'), 'utf8');
		expect(step).toContain('MANIFOLD_SOLID_BREP');
		expect(step.trimEnd()).toMatch(/END-ISO-10303-21;$/);
	}, 60000);

	it('keeps loose inserts separate and never saves ZIP data as an STL', async () => {
		const project = await example('mixed');
		project.supports.push({ id: 'loose', kind: 'insert' });
		project.placements[1]!.support = 'loose';
		const args = { project, format: 'stl' };
		await call('export', { ...args, output: 'parts.stl' }, false);
		await expect(readFile(join(dir, 'parts.stl'))).rejects.toMatchObject({ code: 'ENOENT' });
		await call('export', { ...args, output: 'parts.zip' });
		const parts = unzipSync(await readFile(join(dir, 'parts.zip')));
		expect(Object.keys(parts)).toEqual(['organizer.stl', 'insert-slot-1-0.stl']);
	}, 30000);

	it('traces a calibrated photo and adds its centered profile to a project', async () => {
		const data = Buffer.alloc(100 * 100, 255);
		for (let y = 30; y < 70; y++) data.fill(0, y * 100 + 20, y * 100 + 80);
		await sharp(data, { raw: { width: 100, height: 100, channels: 1 } }).png().toFile(join(dir, 'part.png'));
		const result = await call('trace', { file: 'part.png', reference: { points: [[0, 0], [50, 0]], mm: 25 } });
		const [profile] = result.profiles as { id: string }[];
		expect(result.sizes).toEqual([[30, 20]]);
		const project = await example('mixed');
		const added = await call('add_object', {
			project, profiles: [profile],
			object: { id: 'tool', name: 'Key', size: [30, 20, 12], profile: profile!.id },
			placement: { ...project.placements[0], id: 'key', object: 'tool', position: [60, 75] }
		});
		expect(parseProject(JSON.stringify(added.project)).objects).toHaveLength(4);
		const second = await call('trace', {
			file: 'part.png', prefix: 'other', reference: { points: [[0, 0], [50, 0]], mm: 25 }
		});
		expect(second.profiles).toMatchObject([{ id: 'other0' }]);
	}, 15000);

	it('rejects unsafe paths, overwrites, invalid references and extra actions', async () => {
		const project = await example('mixed');
		await writeFile(join(dir, 'taken.json'), 'keep');
		await writeFile(join(dir, 'taken.step'), 'keep');
		const existing = await call('export', { project, format: 'step', output: 'taken.step' }, false);
		expect(existing.error).toMatchObject({ code: 'EEXIST' });
		expect(await readFile(join(dir, 'taken.step'), 'utf8')).toBe('keep');
		await symlink('taken.json', join(dir, 'alias.json'));
		for (const output of ['../escape.json', 'taken.json', 'alias.json', 'code.js']) {
			await call('design', { project, output }, false);
		}
		expect(await readFile(join(dir, 'taken.json'), 'utf8')).toBe('keep');
		await call('open', { file: 'alias.json' }, false);
		await call('design', { project, command: 'ignored' }, false);
		project.objects[0]!.profile = 'missing';
		const result = await call('validate', { project }, false);
		expect(result.error).toMatchObject({ issues: expect.arrayContaining([expect.objectContaining({ path: ['objects', 0, 'profile'] })]) });
	}, 20000);
});
