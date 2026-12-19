import init from 'manifold-3d';
import wasm from 'manifold-3d/manifold.wasm?url';
import { loadProfile, readStep } from './engine';
import type { Request, Reply } from './profile';

let model: Awaited<ReturnType<typeof loadProfile>> | undefined;

async function convertStep(file: File) {
	const [{ default: opencascade }, { default: url }, { setOC }] = await Promise.all([
		import('replicad-opencascadejs'),
		import('replicad-opencascadejs/wasm?url'),
		import('replicad')
	]);
	setOC(await opencascade({ locateFile: () => url }));
	return readStep(file);
}

async function handle(request: Request): Promise<Reply> {
	if ('file' in request) {
		model?.dispose();
		const M = await init({ locateFile: () => wasm });
		M.setup();
		model = await loadProfile(M, request.file, convertStep);
	}
	if (!model) throw new Error('mesh');
	if ('height' in request) {
		return { height: request.height, rings: model.slice(request.height) };
	}
	return model.orient(request.axis, request.unit);
}

self.addEventListener('message', async ({ data }: MessageEvent<Request>) => {
	try {
		self.postMessage(await handle(data));
	} catch (error) {
		const message = error instanceof Error ? error.message : 'mesh';
		self.postMessage('height' in data ? { error: message, height: data.height } : { error: message });
	}
});
