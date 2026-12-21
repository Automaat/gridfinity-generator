import sharp from 'sharp';
import { z } from 'zod';
import { detectPaper, rectify, trace } from '../lib/profile/photo.ts';
import { bounds, measure, referenceScale, type Point } from '../lib/profile/profile.ts';
import { read } from './files.ts';

const point = z.tuple([z.number().nonnegative(), z.number().nonnegative()]);
export const photoSchema = z.strictObject({
	file: z.string(),
	prefix: z.string().max(62).regex(/^[A-Za-z][A-Za-z0-9_-]*$/).default('trace'),
	reference: z.union([
		z.literal('a4'),
		z.strictObject({ points: z.tuple([point, point]), mm: z.number().positive() })
	]),
	contrast: z.number().min(1).max(255).optional()
});

export async function capture(dir: string, input: z.infer<typeof photoSchema>) {
	const { file, reference, contrast } = input;
	const bytes = await read(dir, file, ['png', 'jpeg', 'jpg'], 16 * 1024 * 1024);
	if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
		&& !bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) throw new Error('Expected PNG or JPEG');
	const { data, info: { width, height } } = await sharp(bytes, { limitInputPixels: 2048 ** 2 })
		.autoOrient().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	const image = { width, height, data: new Uint8ClampedArray(data) };
	let calibrated;
	if (reference === 'a4') {
		const corners = detectPaper(image);
		if (!corners) throw new Error('Cannot detect portrait A4. Supply a measured reference instead.');
		calibrated = rectify(image, corners);
	} else {
		if (reference.points.some(([x, y]) => x >= width || y >= height)) throw new Error('Reference outside photo');
		calibrated = { ...image, scale: referenceScale(reference.points, reference.mm) };
	}
	const rings = trace(calibrated, contrast);
	if (!rings.length) throw new Error('No silhouettes. Check contrast and image borders.');
	const sizes: Point[] = [];
	const profiles = measure(rings, calibrated.scale).map((ring, i) => {
		const box = bounds([ring]);
		sizes.push([box.width, box.height]);
		const centered = ring.map(([x, y]) => [x - box.x - box.width / 2, box.y + box.height / 2 - y]);
		return { id: input.prefix + i, kind: 'polygon', rings: [centered] };
	});
	return { profiles, sizes };
}
