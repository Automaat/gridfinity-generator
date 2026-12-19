import type { Manifold } from 'manifold-3d';
import type { Project } from '../organizer/project.ts';
import { planProject } from '../organizer/plan.ts';
import type { OrganizerOptions } from '../organizer/supports.ts';
import { buildBinManifold } from './manifold-bin.ts';
import { buildOrganizer } from './organizer.ts';
import { profiles } from './organizer-profiles.ts';

function combine(a: Manifold, b: Manifold, operation: 'add' | 'subtract') {
	try {
		return a[operation](b);
	} finally {
		a.delete();
		b.delete();
	}
}

export function buildOrganizerManifold(project: Project, options: OrganizerOptions & { segments?: number } = {}) {
	const { segments = 32, ...holes } = options;
	return buildOrganizer<Manifold>(project, holes, {
		shell: (p, floorThickness) => buildBinManifold(p, { floorThickness, segments }),
		prism: (section, bottom, top) => {
			const solid = section.extrude(top - bottom);
			const placed = solid.translate(0, 0, bottom);
			solid.delete();
			return placed;
		},
		tool: solid => solid,
		fuse: (a, b) => combine(a, b, 'add'),
		cut: (a, b) => combine(a, b, 'subtract')
	}, segments);
}

export function buildObjectOverlays(project: Project, segments = 32) {
	const shapes = profiles(project, segments);
	try {
		return planProject(project).items.map(item => ({ id: item.id, solid: shapes.objectSolid(item) }));
	} finally {
		shapes.dispose();
	}
}
