import type { Raster } from './photo';
import { readSvg } from './svg';

export async function decodeFile(file: File) {
	if (file.size > 24 * 1024 * 1024) throw new Error('File too large');
	if (/\.svg$/i.test(file.name) || file.type === 'image/svg+xml') {
		if (file.size > 512000) throw new Error('SVG too large');
		return readSvg(await file.text());
	}
	const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
	const signature = String.fromCharCode(...header);
	if (!(signature.startsWith('\x89PNG') || signature.startsWith('\xff\xd8\xff') ||
		(signature.startsWith('RIFF') && signature.endsWith('WEBP')))) throw new Error('Unknown file');
	const bitmap = await createImageBitmap(file);
	try {
		const factor = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
		const canvas = document.createElement('canvas');
		canvas.width = Math.round(bitmap.width * factor);
		canvas.height = Math.round(bitmap.height * factor);
		const ctx = canvas.getContext('2d')!;
		ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		return ctx.getImageData(0, 0, canvas.width, canvas.height);
	} finally {
		bitmap.close();
	}
}

export function preview({ width, height, data }: Raster) {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d')!;
	const pixels = ctx.createImageData(width, height);
	pixels.data.set(data);
	ctx.putImageData(pixels, 0, 0);
	return canvas.toDataURL();
}

export function download(name: string, type: string, content: string) {
	const url = URL.createObjectURL(new Blob([content], { type }));
	const a = document.createElement('a');
	a.href = url;
	a.download = name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
