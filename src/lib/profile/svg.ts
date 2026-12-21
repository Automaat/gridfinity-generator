import { SaxesParser } from 'saxes';
import { positive, validateRing, type Ring, type Point } from './profile';

function invalid(): never {
	throw new Error('Unsupported or invalid SVG');
}

const number = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function coordinate(value: string) {
	const n = Number(value);
	if (!number.test(value) || !Number.isFinite(n) || Math.abs(n) > 1e6) invalid();
	return n;
}

// Only closed, straight segments. Reject unsupported commands instead of dropping geometry.
function path(source: string): Ring[] {
	const tokens = source.match(/[a-z]|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[^\s,]/gi) ?? [];
	const rings: Ring[] = [];
	let i = 0, command = '', x = 0, y = 0;
	let ring: Ring = [];
	while (i < tokens.length) {
		if (/^[a-z]$/i.test(tokens[i]!)) command = tokens[i++]!;
		const op = command.toUpperCase();
		if (op === 'Z') {
			if (!ring.length) invalid();
			[x, y] = ring[0]!;
			rings.push(ring);
			ring = [];
			command = '';
			continue;
		}
		if (!['M', 'L', 'H', 'V'].includes(op) || (op === 'M') !== !ring.length) invalid();
		const relative = op !== command;
		if (op !== 'V') x = (relative ? x : 0) + coordinate(tokens[i++] ?? '');
		if (op !== 'H') y = (relative ? y : 0) + coordinate(tokens[i++] ?? '');
		ring.push([x, y]);
		if (op === 'M') command = relative ? 'l' : 'L';
	}
	if (ring.length || !rings.length) invalid();
	return rings;
}

function shape(name: string, attrs: Record<string, string>): Ring[] {
	const n = (key: string) => coordinate(attrs[key] ?? '0');
	switch (name) {
		case 'polygon':
			if (/[a-df-z]/i.test(attrs.points ?? '')) invalid();
			return path('M' + (attrs.points ?? '') + 'Z');
		case 'path':
			return path(attrs.d ?? '');
		case 'rect': {
			if (n('rx') || n('ry')) invalid();
			const x = n('x'), y = n('y'), w = positive(n('width')), h = positive(n('height'));
			return [[[x, y], [x + w, y], [x + w, y + h], [x, y + h]]];
		}
		case 'circle':
		case 'ellipse': {
			const x = n('cx'), y = n('cy');
			const rx = positive(n(name === 'circle' ? 'r' : 'rx'));
			const ry = positive(n(name === 'circle' ? 'r' : 'ry'));
			return [Array.from({ length: 64 }, (_, i): Point => {
				const angle = i * Math.PI / 32;
				return [x + rx * Math.cos(angle), y + ry * Math.sin(angle)];
			})];
		}
		default: return invalid();
	}
}

const svgNamespace = 'http://www.w3.org/2000/svg';

function paintOnly(style: string) {
	return style.split(';').every(declaration => {
		const text = declaration.trim();
		return !text || /^(?:fill|stroke|stroke-width|fill-opacity|stroke-opacity|opacity)\s*:\s*[#a-zA-Z0-9.%+-]+$/.test(text);
	});
}

/** Extract numeric contours only. Never render, resolve resources or infer physical scale. */
export function readSvg(source: string): Ring[] {
	if (source.length > 512000 || /<!DOCTYPE/i.test(source)) invalid();
	const parser = new SaxesParser();
	let depth = 0, points = 0;
	let inDefs = false;
	const rings: Ring[] = [];
	parser.on('processinginstruction', invalid);
	parser.on('doctype', invalid);
	parser.on('cdata', invalid);
	parser.on('text', text => { if (text.trim()) invalid(); });
	parser.on('closetag', () => {
		inDefs = false;
		depth--;
	});
	parser.on('opentag', ({ name, attributes }) => {
		// Inkscape adds an empty definitions container even for plain geometry.
		if (inDefs || ++depth > 16) invalid();
		for (const [key, value] of Object.entries(attributes)) {
			if (depth === 1 && key === 'version' && /^(1\.0|1\.1|2\.0)$/.test(value)) continue;
			if (depth === 1 && key === 'xmlns:svg' && value === svgNamespace) continue;
			if (key === 'style' && paintOnly(value)) continue;
			if (!/^(xmlns|id|fill|stroke|stroke-width|viewBox|width|height|points|d|x|y|cx|cy|r|rx|ry|data-thickness-mm)$/.test(key) ||
				/url\s*\(/i.test(value)) invalid();
		}
		if (depth === 1) {
			if (name !== 'svg' || (attributes.xmlns && attributes.xmlns !== svgNamespace)) invalid();
			return;
		}
		if (name === 'defs') {
			inDefs = true;
			return;
		}
		if (name === 'g') return;
		for (const ring of shape(name, attributes)) {
			const first = ring[0]!, last = ring[ring.length - 1]!;
			if (first[0] === last[0] && first[1] === last[1]) ring.pop();
			points += ring.length;
			if (points > 4096 || rings.length >= 64 || ring.length > 512 || ring.length < 3) invalid();
			validateRing(ring);
			rings.push(ring);
		}
	});
	parser.write(source).close();
	if (!rings.length) invalid();
	return rings;
}
