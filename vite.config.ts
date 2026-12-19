import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			alias: { $lib: 'src/lib' },
			adapter: adapter({ fallback: 'index.html', strict: false })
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
			reporter: ['text', 'cobertura'],
			include: ['src/**/*.{js,ts,svelte}'],
			exclude: [
					'src/**/*.{test,spec}.{js,ts}',
					'src/**/*.d.ts',
					'src/**/*.svelte',
					'src/routes/**',
					'src/lib/cad/worker.ts',
					'src/service-worker.ts'
				]
		}
	}
});
