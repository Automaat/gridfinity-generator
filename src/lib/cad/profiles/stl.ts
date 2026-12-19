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
	// Solid names may contain spaces. Only the rest of the header line is a name.
	const skipName = () => {
		const end = text.indexOf('\n', tokens.lastIndex);
		tokens.lastIndex = end < 0 ? text.length : end;
	};
	let token = next();
	while (token === 'solid') {
		skipName();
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
		skipName();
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
	const vertices = count && buffer.byteLength === 84 + 50 * count
		? binary(view, count)
		: ascii(new TextDecoder().decode(buffer).replaceAll('\r', '\n'));
	const triangles = Uint32Array.from({ length: vertices.length / 3 }, (_, i) => i);
	return { vertices, triangles };
}
