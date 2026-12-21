import type { CrossSection, Manifold } from 'manifold-3d';
import { canSample } from '../organizer/fit.ts';
import type { Project } from '../organizer/project.ts';
import { planSupports } from '../organizer/supports.ts';
import { oc } from './manifold-bin.ts';
import { seatCutter } from './organizer.ts';
import { profiles } from './organizer-profiles.ts';

/** Sample the selected rim opening before finger reliefs and connector cutouts. */
export function buildCoupon(project: Project, placement: string): Manifold {
	const { seats, wall, rimZ } = planSupports(project, {});
	const seat = seats.find(s => s.item.placement === placement);
	if (!seat) throw new RangeError('Unknown placement ' + placement);
	if (!canSample(seat.kind)) throw new RangeError('Choose a pocket or rack support');
	const { CrossSection } = oc();
	const shapes = profiles(project, 64);
	const temporary: (Manifold | CrossSection)[] = [];
	function keep<T extends Manifold | CrossSection>(value: T) {
		temporary.push(value);
		return value;
	}
	try {
		const cutter = seatCutter(shapes, seat, rimZ);
		let opening: CrossSection;
		if (cutter.sections) {
			for (const { outline } of cutter.sections) keep(outline);
			const active = cutter.sections.filter(s => s.bottom < rimZ).map(s => s.outline);
			if (!active.length) throw new RangeError('No profile reaches the pocket');
			opening = keep(CrossSection.union(active));
		} else {
			opening = keep(keep(cutter.solid).slice(rimZ));
		}
		if (opening.isEmpty()) throw new RangeError('Empty coupon opening');
		const { min, max } = opening.bounds();
		const width = max[0] - min[0], depth = max[1] - min[1];
		const centered = keep(opening.translate(-(max[0]+min[0])/2, -(max[1]+min[1])/2));
		let sample: Manifold;
		if (seat.kind === 'rack') {
			// A short U-section holds the side rails at the printed spacing.
			const size: [number,number] = seat.alongX
				? [Math.min(18,width), depth + 2*wall] : [width + 2*wall, Math.min(18,depth)];
			const stock = keep(CrossSection.square(size,true));
			const blank = keep(stock.extrude(wall + 5));
			const slot = keep(keep(centered.extrude(6)).translate(0,0,wall));
			sample = keep(blank.subtract(slot));
		} else {
			const outside = keep(centered.offset(wall,'Round',2,64));
			sample = keep(keep(outside.subtract(centered)).extrude(Math.max(3,wall)));
		}
		if (sample.status() !== 'NoError' || sample.isEmpty()) throw new RangeError('Invalid fit sample');
		const box = sample.boundingBox();
		if (project.printer.bed.some((limit,i) => box.max[i]! - box.min[i]! > limit + 1e-6)) {
			throw new RangeError('Fit sample exceeds printer bed');
		}
		temporary.pop();
		return sample;
	} finally {
		shapes.dispose();
		for (const value of temporary) value.delete();
	}
}
