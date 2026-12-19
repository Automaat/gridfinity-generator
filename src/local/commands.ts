import { Worker } from 'node:worker_threads';
import { z } from 'zod';
import { optimizeProject, optionsSchema } from '../lib/organizer/optimize.ts';
import { planProject } from '../lib/organizer/plan.ts';
import { parseProject, type Project } from '../lib/organizer/project.ts';
import { projectSchema } from '../lib/organizer/schema.ts';
import { perSide } from '../lib/organizer/fit.ts';
import { checkOutput, link, load, save } from './files.ts';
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
	const correction = project.printer.compensation;
	return { fit, binSize, occupiedHeight, diagnostics, grid, instances: items.length,
		compensationPerSide: [perSide(correction?.x), perSide(correction?.y)] };
}

async function editable(dir: string, project: Project, file?: string, signal?: AbortSignal) {
	signal?.throwIfAborted();
	const plan = summary(project);
	const json = JSON.stringify(project);
	const saved = file === undefined ? {} : await save(dir, file, 'json', json, signal);
	return { ...plan, ...saved, project, link: link(json) };
}

async function cad(dir: string, input: z.infer<typeof inputs>, format: Job['format'], signal?: AbortSignal,
	file?: string, coupon?: string) {
	const project = await load(dir, input);
	const plan = summary(project);
	if (plan.fit === 'blocked') return { ...plan, ok: false, error: { code: 'blocked', message: 'Resolve layout errors before building' } };
	if (plan.grid[0] * plan.grid[1] > 256) throw new RangeError('Local CAD limit is 256 grid cells');
	if (file !== undefined) {
		const loose = project.placements.some(p => project.supports.some(s => s.id === p.support && s.kind === 'insert'));
		await checkOutput(dir, file, !coupon && loose && format !== 'png' ? 'zip' : format);
	}
	signal?.throwIfAborted();
	// Contain WASM memory per job and keep OpenCascade progress off protocol stdout.
	const worker = new Worker(new URL('./cad.ts', import.meta.url), {
		workerData: { project, format, coupon } satisfies Job, stdout: true
	});
	worker.stdout.resume();
	const stop = () => { void worker.terminate(); };
	signal?.addEventListener('abort', stop, { once: true });
	const timer = setTimeout(stop, 120000);
	let result: Result;
	try {
		result = await new Promise<Result>((resolve, reject) => {
			worker.once('message', resolve);
			worker.once('error', reject);
			worker.once('exit', () => reject(new Error('CAD worker exited without a result or exceeded 120 seconds')));
		});
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener('abort', stop);
		await worker.terminate();
	}
	signal?.throwIfAborted();
	if ('estimate' in result) return { ...plan, ...result.estimate };
	return { ...plan, ...await save(dir, file!, result.extension, result.data, signal) };
}

function command<S extends z.ZodObject>(description: string, schema: S,
	run: (dir: string, input: z.output<S>, signal?: AbortSignal) => Promise<object>) {
	return { description, schema, execute: (dir: string, input: unknown, signal?: AbortSignal) => run(dir, schema.parse(input), signal) };
}

const fields = projectSchema.shape;
const edit = z.strictObject({ ...source, output: output.optional() });
const commands = {
	design: command('Create or revise an editable v1 project and optionally save JSON.',
		z.strictObject({ project: projectSchema, output: output.optional() }),
		async (dir, input, signal) => editable(dir, await load(dir, input), input.output, signal)),
	open: command('Open a file, editor link or project and return editable JSON and a link.', edit,
		async (dir, input, signal) => editable(dir, await load(dir, input), input.output, signal)),
	add_object: command('Append an object and its placement, optionally defining new profiles and support.',
		edit.extend({
			object: fields.objects.element, placement: fields.placements.element,
			profiles: fields.profiles.optional(), support: fields.supports.element.optional()
		}), async (dir, input, signal) => {
			const project = await load(dir, input);
			if (input.placement.object !== input.object.id) throw new Error('Placement must reference the new object');
			project.objects.push(input.object);
			project.placements.push(input.placement);
			if (input.support && input.support.id !== input.placement.support) throw new Error('Placement must reference the new support');
			if (input.support) project.supports.push(input.support);
			if (input.profiles) project.profiles.push(...input.profiles);
			return editable(dir, parseProject(JSON.stringify(project)), input.output, signal);
		}),
	trace: command('Trace a local PNG or JPEG with portrait A4 or a measured pixel reference. Returns centered polygon profiles in mm.',
		photoSchema, capture),
	validate: command('Check project structure, drawer fit and removal. Inspect fit and diagnostics.', inputs,
		async (dir, input) => summary(await load(dir, input))),
	optimize: command('Rank editable layout variants with the requested objective and locks.',
		inputs.extend({ options: optionsSchema.optional() }),
		async (dir, input) => optimizeProject(await load(dir, input), input.options)),
	estimate: command('Estimate solid PLA mass, filament length and time from printable CAD.', inputs,
		(dir, input, signal) => cad(dir, input, 'estimate', signal)),
	preview: command('Render a PNG of the bin, inserts and objects.', inputs.extend({ output }),
		(dir, input, signal) => cad(dir, input, 'png', signal, input.output)),
	coupon: command('Export one placement as a pocket outline or short rack slot STL.',
		inputs.extend({ placement: fields.placements.element.shape.id, output }),
		(dir, input, signal) => cad(dir, input, 'stl', signal, input.output, input.placement)),
	calibrate: command('Set printer X/Y correction in mm per side or give designed and measured opening widths.',
		edit.extend({ compensation: fields.printer.shape.compensation.unwrap() }),
		async (dir, input, signal) => {
			const project = await load(dir, input);
			const { x, y } = input.compensation;
			if (x === undefined && y === undefined) throw new RangeError('Specify x or y compensation');
			project.printer.compensation = { ...project.printer.compensation, ...input.compensation };
			return editable(dir, parseProject(JSON.stringify(project)), input.output, signal);
		}),
	export: command('Export printable solids only. 3MF targets Bambu X2D, 0.4 mm, PLA Basic. Use .zip for designs with loose inserts.',
		inputs.extend({ output, format: z.enum(['stl', 'step', '3mf']) }),
		(dir, input, signal) => cad(dir, input, input.format, signal, input.output))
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

export async function execute(dir: string, name: string, input: unknown, signal?: AbortSignal) {
	try {
		if (!Object.hasOwn(commands, name)) throw new Error('Unknown command. Run --help for the list.');
		const result = await commands[name as keyof typeof commands].execute(dir, input, signal);
		return { ok: true, units: 'mm', ...result };
	} catch (e) {
		return failure(e);
	}
}
