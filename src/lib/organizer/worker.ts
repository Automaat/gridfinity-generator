import manifoldModule from 'manifold-3d';
import wasm from 'manifold-3d/manifold.wasm?url';
import { setBinManifold } from '../cad/manifold-bin';
import { couponSTL, organizer3MF, organizerSTEP, organizerSTL, previewOrganizer } from '../cad/organizer-export';
import { optimizeProject, type Objective } from './optimize';
import type { Project } from './project';

export type Preview = ReturnType<typeof previewOrganizer>;
export type Job = { project: Project } & (
	{ kind: 'preview' | 'stl' | 'step' | '3mf' } | { kind: 'coupon'; placement: string }
	| { kind: 'optimize'; objective: Objective; locked: string[] }
);
export type Reply = { preview: Preview } | { error: string } | { filename: string; blob: Blob }
	| ReturnType<typeof optimizeProject>;

self.addEventListener('message', async ({ data }: MessageEvent<Job>) => {
	try {
		const { project, kind } = data;
		if (data.kind === 'optimize') {
			self.postMessage(optimizeProject(project, { objective: data.objective, locked: data.locked }));
			return;
		}
		const m = await manifoldModule({ locateFile: () => wasm });
		m.setup();
		setBinManifold(m);
		if (kind === 'coupon') {
			self.postMessage(couponSTL(project, data.placement));
		} else if (kind === 'preview') {
			const preview = previewOrganizer(project);
			const meshes = [preview.bin, ...preview.objects.map(o => o.mesh), ...preview.inserts.map(o => o.mesh)];
			self.postMessage({ preview }, { transfer: meshes.flatMap(mesh => Object.values(mesh).map(a => a.buffer)) });
		} else if (kind === 'step') {
			const { init } = await import('../cad/occt');
			await init();
			self.postMessage(await organizerSTEP(project));
		} else self.postMessage(await (kind === '3mf' ? organizer3MF(project) : organizerSTL(project)));
	} catch (error) {
		self.postMessage({ error: String(error).slice(0, 300) });
	}
});
