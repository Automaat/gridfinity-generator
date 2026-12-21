import { randomUUID } from 'node:crypto';
import { constants, linkSync, unlinkSync } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { parseProject } from '../lib/organizer/project.ts';

const prefix = '/organizer#project=';
const decoder = new TextDecoder('utf-8', { fatal: true });

function path(dir: string, file: string, extensions: string[]) {
	if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}\.[a-zA-Z0-9]+$/.test(file)
		|| !extensions.includes(file.split('.')[1]!.toLowerCase())) {
		throw new Error('Expected a simple filename ending in ' + extensions.join(' or '));
	}
	return join(dir, file);
}

export async function read(dir: string, file: string, extensions: string[], limit: number) {
	const input = await open(path(dir, file, extensions), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = await input.stat();
		if (!stat.isFile() || stat.size > limit) throw new RangeError('Expected a regular file of at most ' + limit + ' bytes');
		const bytes = Buffer.alloc(stat.size);
		let offset = 0;
		while (offset < stat.size) {
			const { bytesRead } = await input.read(bytes, offset, stat.size - offset);
			if (!bytesRead) throw new Error('File changed while reading');
			offset += bytesRead;
		}
		return bytes;
	} finally {
		await input.close();
	}
}

export async function checkOutput(dir: string, file: string, extension: string) {
	try {
		await lstat(path(dir, file, [extension]));
	} catch (e) {
		if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return;
		throw e;
	}
	throw Object.assign(new Error('Output already exists'), { code: 'EEXIST' });
}

export async function save(dir: string, file: string, extension: string, bytes: Uint8Array | string, signal?: AbortSignal) {
	const destination = path(dir, file, [extension]);
	const staging = join(dir, '.organizer-' + randomUUID());
	const handle = await open(staging, 'wx', 0o600);
	try {
		try {
			await handle.writeFile(bytes, { signal });
		} finally {
			await handle.close();
		}
		// Publish exclusively and return to MCP without yielding to another cancellation.
		signal?.throwIfAborted();
		linkSync(staging, destination);
		return { output: file, bytes: Buffer.byteLength(bytes) };
	} finally {
		unlinkSync(staging);
	}
}

export function link(json: string) {
	return prefix + Buffer.from(json).toString('base64url');
}

export async function load(dir: string, input: { project?: unknown; link?: string | undefined; file?: string | undefined }) {
	const { project, link: url, file } = input;
	if ([project, url, file].filter(v => v !== undefined).length !== 1) {
		throw new Error('Supply exactly one of project, file or link');
	}
	if (file !== undefined) return parseProject(decoder.decode(await read(dir, file, ['json'], 1048576)));
	if (url !== undefined) {
		const bytes = Buffer.from(url.slice(prefix.length), 'base64url');
		if (url !== prefix + bytes.toString('base64url')) throw new Error('Expected ' + prefix + ' and unpadded base64url');
		return parseProject(decoder.decode(bytes));
	}
	return parseProject(JSON.stringify(project));
}
