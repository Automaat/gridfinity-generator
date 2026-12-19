import { Worker } from 'node:worker_threads';
import { z } from 'zod';
import { optimizeProject, optionsSchema } from '../lib/organizer/optimize.ts';
import { planProject } from '../lib/organizer/plan.ts';
import { parseProject, type Project } from '../lib/organizer/project.ts';
import { projectSchema } from '../lib/organizer/schema.ts';
import { link, load, save } from './files.ts';
import { capture, photoSchema } from './trace.ts';
import type { Job, Result } from './cad.ts';

const source = {
	project: z.unknown().optional().describe('Editable organizer v1 JSON object in mm'),
	file: z.string().optional().describe('Project JSON basename'),
	link: z.string().max(1400000).optional().describe('/organizer#project= followed by unpadded base64url')
};
const output = z.string().describe('New filename in the workspace, without directories');
const inputs = z.strictObject(source);

function summary(project: Project) {
	const { fit, binSize, occupiedHeight, diagnostics, grid, items } = planProject(project);
	return { fit, binSize, occupiedHeight, diagnostics, grid, instances: items.length };
}

async function editable(dir: string, project: Project, file?: string) {
	const plan = summary(project);
	const json = JSON.stringify(project);
	const saved = file === undefined ? {} : await save(dir, file, 'json', json);
	return { ...plan, ...saved, project, link: link(json) };
}

async function cad(dir: string, input: z.infer<typeof inputs>, format: Job['format'], file?: string) {
	const project = await load(dir, input);
	const plan = summary(project);
	if (plan.fit === 'blocked') return { ...plan, ok: false, error: { code: 'blocked', message: 'Resolve layout errors before building' } };
	if (plan.grid[0] * plan.grid[1] > 256) throw new RangeError('Local CAD limit is 256 grid cells');
	// Contain WASM memory per job and keep OpenCascade progress off protocol stdout.
	const worker = new Worker(new URL('./cad.ts', import.meta.url), {
		workerData: { project, format } satisfies Job, stdout: true
	});
	worker.stdout.resume();
	const timer = setTimeout(() => { void worker.terminate(); }, 120000);
	try {
		const result = await new Promise<Result>((resolve, reject) => {
			worker.once('message', resolve);
			worker.once('error', reject);
			worker.once('exit', () => reject(new Error('CAD worker exited without a result or exceeded 120 seconds')));
		});
		if ('estimate' in result) return { ...plan, ...result.estimate };
		return { ...plan, ...await save(dir, file!, result.extension, result.data) };
	} finally {
		clearTimeout(timer);
		await worker.terminate();
	}
}

function command<S extends z.ZodObject>(description: string, schema: S,
	run: (dir: string, input: z.output<S>) => Promise<object>) {
	return { description, schema, execute: (dir: string, input: unknown) => run(dir, schema.parse(input)) };
}

const fields = projectSchema.shape;
const edit = z.strictObject({ ...source, output: output.optional() });
const commands = {
	design: command('Create or revise an editable v1 project and optionally save JSON.',
		z.strictObject({ project: projectSchema, output: output.optional() }),
		async (dir, input) => editable(dir, await load(dir, input), input.output)),
	open: command('Open a file, editor link or project and return editable JSON and a link.', edit,
		async (dir, input) => editable(dir, await load(dir, input), input.output)),
	add_object: command('Append an object and its placement, optionally defining new profiles and support.',
		edit.extend({
			object: fields.objects.element, placement: fields.placements.element,
			profiles: fields.profiles.optional(), support: fields.supports.element.optional()
		}), async (dir, input) => {
			const project = await load(dir, input);
			if (input.placement.object !== input.object.id) throw new Error('Placement must reference the new object');
			project.objects.push(input.object);
			project.placements.push(input.placement);
			if (input.support && input.support.id !== input.placement.support) throw new Error('Placement must reference the new support');
			if (input.support) project.supports.push(input.support);
			if (input.profiles) project.profiles.push(...input.profiles);
			return editable(dir, parseProject(JSON.stringify(project)), input.output);
		}),
	trace: command('Trace a local PNG or JPEG with portrait A4 or a measured pixel reference. Returns centered polygon profiles in mm.',
		photoSchema, capture),
	validate: command('Check project structure, drawer fit and removal. Inspect fit and diagnostics.', inputs,
		async (dir, input) => summary(await load(dir, input))),
	optimize: command('Rank editable layout variants with the requested objective and locks.',
		inputs.extend({ options: optionsSchema.optional() }),
		async (dir, input) => optimizeProject(await load(dir, input), input.options)),
	estimate: command('Estimate solid PLA mass, filament length and time from printable CAD.', inputs,
		(dir, input) => cad(dir, input, 'estimate')),
	preview: command('Render a PNG of the bin, inserts and objects.', inputs.extend({ output }),
		(dir, input) => cad(dir, input, 'png', input.output)),
	export: command('Export printable solids only. Use .zip for designs with loose inserts.',
		inputs.extend({ output, format: z.enum(['stl', 'step']) }),
		(dir, input) => cad(dir, input, input.format, input.output))
};

export function tools() {
	return Object.entries(commands).map(([name, { description, schema }]) => ({
		name, description,
		inputSchema: { ...z.toJSONSchema(schema, { io: 'input', reused: 'ref' }), type: 'object' as const }
	}));
}

export function failure(e: unknown) {
	if (e instanceof z.ZodError) {
		const issues = e.issues.slice(0, 32).map(({ path, message }) => ({ path, message }));
		return { ok: false, error: { code: 'validation', message: 'Invalid input', issues } };
	}
	const code = e instanceof Error && 'code' in e ? String(e.code) : 'invalid_request';
	return { ok: false, error: { code, message: e instanceof Error ? e.message : 'Operation failed' } };
}

export async function execute(dir: string, name: string, input: unknown) {
	try {
		if (!Object.hasOwn(commands, name)) throw new Error('Unknown command. Run --help for the list.');
		const result = await commands[name as keyof typeof commands].execute(dir, input);
		return { ok: true, units: 'mm', ...result };
	} catch (e) {
		return failure(e);
	}
}
