import type { Placement, Project, Support } from './schema.ts';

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
