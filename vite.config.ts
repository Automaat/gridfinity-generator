import { relative, sep } from 'node:path';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	resolve: { alias: { $lib: `${import.meta.dirname}/src/lib` } },
	plugins: [
		tailwindcss(),
		sveltekit({
			adapter: adapter({ fallback: 'index.html', strict: false }),
			compilerOptions: {
				runes: ({ filename }) => {
					const path = relative(import.meta.dirname, filename).toLowerCase().split(sep);
					return path.includes('node_modules') ? undefined : true;
				}
			}
		})
	],
	worker: {
		format: 'es'
	},
	assetsInclude: ['**/*.wasm'],
	test: {
		passWithNoTests: true,
		include: ['src/**/*.{test,spec}.{js,ts}'],
		coverage: {
			provider: 'v8',
			autoAttachSubprocess: true,
			reporter: ['text', 'cobertura'],
			include: ['src/**/*.{js,ts,svelte}'],
			exclude: [
					'src/**/*.{test,spec}.{js,ts}',
					'src/**/*.d.ts',
					'src/**/*.svelte',
					'src/routes/**',
					'src/lib/cad/worker.ts',
					'src/service-worker/index.ts'
				]
		}
	}
});
