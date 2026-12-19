import type { Placement, Profile, Project, Support } from './schema.ts';
import type { PlannedItem } from './plan.ts';
import { span } from './bounds.ts';

type Compensation = NonNullable<Project['printer']['compensation']>;

export function perSide(value: Compensation['x']) {
	return typeof value === 'object' ? (value.designed - value.measured) / 2 : value ?? 0;
}

export function allowance({ compensation }: Project['printer'], [x,y,z]: Placement['clearance']): Placement['clearance'] {
	return [x + perSide(compensation?.x), y + perSide(compensation?.y), z];
}

export function canSample(kind: Support['kind']) {
	return kind === 'pocket' || kind === 'stepped' || kind === 'contour' || kind === 'insert' || kind === 'rack';
}

/** Only suggest spans between parallel walls. A rack has open ends. */
export function designedOpening(item: PlannedItem, shape: Profile, kind: Support['kind'], axis: 0 | 1) {
	if (!canSample(kind) || !item.aligned || !item.slope?.every(n => n === 0)) return undefined;
	if (kind === 'rack') {
		const [width, depth] = span(item.channel);
		if (axis === (width >= depth ? 0 : 1)) return undefined;
	}
	if (!item.exact) {
		if (shape.kind !== 'roundedRectangle' || item.oversized) return undefined;
		const row = item.transform.rows[axis];
		if (row[2] === 0 && (item.transform.rows[2][2] !== 1 ||
			item.size[axis] !== (row[0] ? shape.width : shape.depth))) return undefined;
	}
	return +span(item.clearance)[axis].toFixed(6);
}
