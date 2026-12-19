import { parentPort, workerData } from 'node:worker_threads';
import init from 'manifold-3d';
import { setBinManifold } from '../lib/cad/manifold-bin.ts';
import { buildOrganizerManifold } from '../lib/cad/organizer-manifold.ts';
import { couponSTL, organizerSTEP, organizerSTL, previewOrganizer } from '../lib/cad/organizer-export.ts';
import { estimateVolume, type PrintEstimate } from '../lib/utils/print-estimate.ts';
import type { Project } from '../lib/organizer/project.ts';
import { render } from './render.ts';

export interface Job {
	project: Project;
	format: 'estimate' | 'png' | 'stl' | 'step';
	coupon?: string | undefined;
}

export type Result = { estimate: PrintEstimate } | { extension: string; data: Uint8Array };

async function build({ project, format, coupon }: Job): Promise<Result> {
	const module = await init();
	module.setup();
	setBinManifold(module);
	if (format === 'estimate') {
		const { bin, inserts } = buildOrganizerManifold(project);
		try {
			const volume = inserts.reduce((sum, { solid }) => sum + solid.volume(), bin.volume());
			return { estimate: estimateVolume(volume, bin.boundingBox().max[2]) };
		} finally {
			bin.delete();
			for (const { solid } of inserts) solid.delete();
		}
	}
	if (format === 'png') return { extension: format, data: await render(previewOrganizer(project)) };
	if (format === 'step') {
		const { setOC } = await import('replicad');
		const { default: initOC } = await import('replicad-opencascadejs');
		setOC(await initOC());
	}
	const { filename, blob } = coupon ? couponSTL(project, coupon)
		: await (format === 'step' ? organizerSTEP(project) : organizerSTL(project));
	return { extension: filename.split('.')[1]!, data: new Uint8Array(await blob.arrayBuffer()) };
}

const result = await build(workerData as Job);
parentPort!.postMessage(result);
