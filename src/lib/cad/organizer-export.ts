import { zipSync } from 'fflate';
import type { Project } from '../organizer/project.ts';
import type { OrganizerOptions } from '../organizer/supports.ts';
import { manifoldToMesh, manifoldToStlBlob } from './mesh-util.ts';
import { buildObjectOverlays, buildOrganizerManifold } from './organizer-manifold.ts';
import { bambuProject } from './bambu.ts';
import { buildCoupon } from './organizer-coupon.ts';

export function previewOrganizer(project: Project, options?: OrganizerOptions) {
	const { bin, inserts } = buildOrganizerManifold(project, options);
	const objects: ReturnType<typeof buildObjectOverlays> = [];
	try {
		objects.push(...buildObjectOverlays(project));
		const mesh = ({ id, solid }: typeof inserts[number]) => ({ id, mesh: manifoldToMesh(solid) });
		return { bin: manifoldToMesh(bin), inserts: inserts.map(mesh), objects: objects.map(mesh) };
	} finally {
		bin.delete();
		for (const { solid } of [...inserts, ...objects]) solid.delete();
	}
}

async function download<T extends { delete(): void }>(
	{ bin, inserts }: { bin: T; inserts: { id: string; solid: T }[] },
	extension: string, encode: (solid: T) => Blob
) {
	try {
		const filename = 'organizer.' + extension;
		if (!inserts.length) return { filename, blob: encode(bin) };
		const files: Record<string, Uint8Array> = { [filename]: new Uint8Array(await encode(bin).arrayBuffer()) };
		for (const { id, solid } of inserts) {
			files['insert-' + id.replace(':', '-') + '.' + extension] = new Uint8Array(await encode(solid).arrayBuffer());
		}
		return { filename: 'organizer.zip', blob: new Blob([zipSync(files)], { type: 'application/zip' }) };
	} finally {
		bin.delete();
		for (const { solid } of inserts) solid.delete();
	}
}

export function organizerSTL(project: Project, options?: OrganizerOptions) {
	return download(buildOrganizerManifold(project, { ...options, segments: 64 }), 'stl', manifoldToStlBlob);
}

export function organizer3MF(project: Project, options?: OrganizerOptions) {
	if (project.printer.nozzle !== 0.4) throw new RangeError('The Bambu X2D profile requires a 0.4 mm nozzle');
	return download(buildOrganizerManifold(project, { ...options, segments: 64 }), '3mf',
		solid => bambuProject(solid, project.printer.bambuProfile));
}

export function couponSTL(project: Project, placement: string) {
	const sample = buildCoupon(project, placement);
	try {
		return { filename: 'fit-' + placement + '.stl', blob: manifoldToStlBlob(sample) };
	} finally {
		sample.delete();
	}
}

export async function organizerSTEP(project: Project, options?: OrganizerOptions) {
	const { buildOrganizerOCCT } = await import('./organizer-occt.ts');
	return download(buildOrganizerOCCT(project, options), 'step', shape => shape.blobSTEP());
}
