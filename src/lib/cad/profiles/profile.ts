export type Ring = [number, number][];
export const axes = ['Z', '-Z', 'X', '-X', 'Y', '-Y'] as const;
export type Axis = typeof axes[number];
export const scales = { mm: 1, cm: 10, in: 25.4 };
export type Unit = keyof typeof scales;

export const MAX_BYTES = 12 * 1024 * 1024;
export const MAX_TRIANGLES = 150_000;
export const MAX_POINTS = 20_000;

export interface ProfileView {
	axis: Axis;
	units: 'mm';
	size: [number, number, number];
	outline: Ring[];
	side: Ring[];
}

export interface Section {
	height: number;
	rings: Ring[];
}

export type Request =
	| { file: File; axis: Axis; unit: Unit }
	| { axis: Axis; unit: Unit }
	| { height: number };

export type Reply = ProfileView | Section | { error: string; height?: number };

export function fileFormat(file: File) {
	if (!file.size || file.size > MAX_BYTES) throw new Error('size');
	if (/\.stl$/i.test(file.name)) return 'stl';
	if (/\.ste?p$/i.test(file.name)) return 'step';
	throw new Error('format');
}

export function pathData(rings: Ring[]) {
	return rings.map((ring) => 'M' + ring.join('L') + 'Z').join(' ');
}

export function profileSvg(view: ProfileView, rings: Ring[]) {
	const [w, h] = view.size;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">
<path fill-rule="evenodd" transform="translate(0 ${h}) scale(1 -1)" d="${pathData(rings)}"/>
</svg>`;
}
