import { MAX_TRIANGLES } from './profile';

function binary(view: DataView, count: number) {
	if (count > MAX_TRIANGLES) throw new Error('complex');
	const vertices = new Float32Array(count * 9);
	for (let i = 0; i < count; i++) {
		for (let j = 0; j < 9; j++) {
			vertices[i * 9 + j] = view.getFloat32(84 + 50 * i + 12 + j * 4, true);
		}
	}
	return vertices;
}

function ascii(text: string) {
	const tokens = /\S+/g;
	const next = () => tokens.exec(text)?.[0].toLowerCase();
	const expect = (word: string) => {
		if (next() !== word) throw new Error('STL');
	};
	const number = () => {
		const value = Number(next());
		if (!Number.isFinite(value)) throw new Error('STL');
		return value;
	};
	const vertices: number[] = [];
	// Some exporters put facets on the same line as the solid name.
	const skipName = (header: boolean) => {
		const end = text.indexOf('\n', tokens.lastIndex);
		const limit = end < 0 ? text.length : end;
		const facet = header ? text.slice(tokens.lastIndex, limit).search(/\bfacet\s+normal\s+[+\-.\d]/i) : -1;
		tokens.lastIndex = facet < 0 ? limit : tokens.lastIndex + facet;
	};
	let token = next();
	while (token === 'solid') {
		skipName(true);
		while ((token = next()) === 'facet') {
			if (vertices.length >= MAX_TRIANGLES * 9) throw new Error('complex');
			expect('normal');
			number(); number(); number();
			expect('outer');
			expect('loop');
			for (let i = 0; i < 3; i++) {
				expect('vertex');
				vertices.push(number(), number(), number());
			}
			expect('endloop');
			expect('endfacet');
		}
		if (token !== 'endsolid') throw new Error('STL');
		skipName(false);
		token = next();
	}
	if (token || !vertices.length) throw new Error('STL');
	return new Float32Array(vertices);
}

export async function readStl(file: File) {
	const buffer = await file.arrayBuffer();
	const view = new DataView(buffer);
	// Binary headers are arbitrary, including the word "solid".
	const count = buffer.byteLength >= 84 ? view.getUint32(80, true) : 0;
	const end = 84 + 50 * count;
	const padded = count && end <= buffer.byteLength &&
		new Uint8Array(buffer, end).every(b => b === 0 || b === 10 || b === 13 || b === 32);
	const vertices = padded
		? binary(view, count)
		: ascii(new TextDecoder().decode(buffer).replaceAll('\r', '\n'));
	const triangles = Uint32Array.from({ length: vertices.length / 3 }, (_, i) => i);
	return { vertices, triangles };
}
