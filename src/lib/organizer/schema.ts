import { z } from 'zod';

const id = z.string().max(64).regex(/^[A-Za-z][A-Za-z0-9_-]*$/);
const name = z.string().min(1).max(128);
const length = z.number().positive().max(10000);
const gap = z.number().min(0).max(10000);
const coordinate = z.number().min(-10000).max(10000);
const cells = z.int().min(1).max(256);
const point = z.tuple([coordinate, coordinate]);
const vector = z.tuple([coordinate, coordinate, coordinate]);
const size = z.tuple([length, length, length]);
const spacing = z.tuple([gap, gap, gap]);
const correction = z.union([coordinate, z.strictObject({ designed: length, measured: length })]);
const primitive = { id, center: point.optional() };
const rectangle = { ...primitive, width: length, depth: length };
const inputs = z.array(id).min(2).max(16);
const sections = z.array(z.strictObject({ z: gap, profile: id })).min(2).max(32);

const profile = z.discriminatedUnion('kind', [
	z.strictObject({ ...rectangle, kind: z.literal('rectangle') }),
	z.strictObject({ ...rectangle, kind: z.literal('roundedRectangle'), radius: length }),
	z.strictObject({ ...rectangle, kind: z.literal('ellipse') }),
	z.strictObject({ ...primitive, kind: z.literal('circle'), radius: length }),
	z.strictObject({ ...primitive, kind: z.literal('hexagon'), radius: length }),
	z.strictObject({ ...primitive, kind: z.literal('slot'), length, width: length }),
	z.strictObject({
		id, kind: z.literal('polygon'),
		rings: z.array(z.array(point).min(3).max(2048)).min(1).max(32)
	}),
	z.strictObject({ id, kind: z.enum(['union', 'subtract', 'intersect']), inputs }),
	z.strictObject({ id, kind: z.literal('offset'), input: id, distance: coordinate }),
	z.strictObject({ id, kind: z.literal('extrude'), input: id, height: length }),
	z.strictObject({ id, kind: z.enum(['sections', 'loft']), sections })
]);

const object = z.strictObject({
	id, name, size, profile: id,
	keepOuts: z.array(z.strictObject({ name, center: vector, size })).max(32).optional()
});

const support = z.discriminatedUnion('kind', [
	z.strictObject({ id, kind: z.enum(['pocket', 'stepped']), fingerRadius: length.optional() }),
	z.strictObject({ id, kind: z.enum(['rack', 'cradle', 'v-groove', 'contour', 'insert']) }),
	z.strictObject({ id, kind: z.literal('points'), points: z.array(vector).min(1).max(32) })
]);

const pose = z.discriminatedUnion('kind', [
	z.strictObject({ kind: z.enum(['flat', 'long-edge', 'short-edge']) }),
	z.strictObject({ kind: z.literal('tilted'), axis: z.enum(['x', 'y']), degrees: z.number().min(-90).max(90) })
]);

const placement = z.strictObject({
	id, object: id, support: id, position: point, quantity: cells, step: point.optional(),
	rotation: z.number().min(-360).max(360), pose, insertion: vector,
	clearance: spacing, grip: spacing, pocketDepth: length
});

export const projectSchema = z.strictObject({
	version: z.literal(1),
	units: z.literal('mm'),
	profiles: z.array(profile).min(1).max(256),
	objects: z.array(object).min(1).max(128),
	supports: z.array(support).min(1).max(128),
	placements: z.array(placement).min(1).max(256),
	bin: z.strictObject({
		grid: z.union([z.literal('auto'), z.tuple([cells, cells])]),
		heightUnits: cells, lip: z.boolean(), wall: length, floor: length, solidFill: z.boolean().optional()
	}),
	printer: z.strictObject({
		bed: size, nozzle: length, minWall: length,
		bambuProfile: z.enum(['balanced', 'fast']).optional(),
		compensation: z.strictObject({ x: correction.optional(), y: correction.optional() }).optional()
	}),
	drawer: size.optional()
});

export type Project = z.infer<typeof projectSchema>;
export type Profile = z.infer<typeof profile>;
export type PhysicalObject = z.infer<typeof object>;
export type Placement = z.infer<typeof placement>;
export type Support = z.infer<typeof support>;
export type Point = z.infer<typeof point>;
