import { realpath, stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { execute, failure, tools } from './commands.ts';

async function serve(dir: string) {
	const { Server } = await import('@modelcontextprotocol/sdk/server/index.js');
	const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
	const { CallToolRequestSchema, ListToolsRequestSchema } = await import('@modelcontextprotocol/sdk/types.js');
	const server = new Server({ name: 'gridfinity-organizer', version: '1.0.0' }, { capabilities: { tools: {} } });
	server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: tools() }));
	let busy = false;
	server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
		if (busy) {
			const error = { ok: false, error: { code: 'busy', message: 'Wait for the current operation' } };
			return { isError: true, structuredContent: error, content: [{ type: 'text', text: JSON.stringify(error) }] };
		}
		busy = true;
		try {
			const result = await execute(dir, params.name, params.arguments, signal);
			return { isError: !result.ok, structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
		} finally {
			busy = false;
		}
	});
	await server.connect(new StdioServerTransport());
}

async function stdin() {
	let json = '';
	process.stdin.setEncoding('utf8');
	for await (const chunk of process.stdin) {
		json += chunk;
		if (json.length > 2000000) throw new RangeError('Request too large');
	}
	return json;
}

async function main() {
	const { positionals, values } = parseArgs({
		allowPositionals: true, options: { dir: { type: 'string' }, help: { type: 'boolean' } }
	});
	const [name, json] = positionals;
	if (values.help || !name) {
		console.log('organizer COMMAND [JSON or stdin] [--dir DIRECTORY]\norganizer mcp --dir DIRECTORY');
		for (const tool of tools()) console.log(tool.name, tool.description);
		return;
	}
	if (positionals.length > 2) throw new Error('Expected one JSON argument');
	if (name === 'mcp' && (!values.dir || json !== undefined)) throw new Error('Use mcp --dir DIRECTORY');
	const dir = await realpath(values.dir ?? '.');
	if (!(await stat(dir)).isDirectory()) throw new Error('Expected a directory');
	if (name === 'mcp') {
		await serve(dir);
		return;
	}
	const input = json ?? await stdin();
	let result;
	try {
		result = await execute(dir, name, JSON.parse(input));
	} catch (e) {
		result = failure(e);
	}
	console.log(JSON.stringify(result));
	if (!result.ok) process.exitCode = 1;
}

try {
	await main();
} catch (e) {
	console.error(JSON.stringify(failure(e)));
	process.exitCode = 1;
}
