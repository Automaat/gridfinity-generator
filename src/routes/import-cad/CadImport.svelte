<script lang="ts">
	import { onDestroy } from 'svelte';
	import { language } from '$lib/i18n';
	import {
		axes, fileFormat, pathData, profileSvg, type Axis, type Unit, type ProfileView,
		type Request, type Reply, type Section
	} from '$lib/cad/profiles/profile';

	let { useProfile }: { useProfile?: (name: string, rings: ProfileView['outline'], height: number) => void } = $props();
	const pl = $derived($language === 'pl');
	const title = $derived(pl ? 'Import profilu CAD' : 'CAD profile import');
	const errors = $derived<Record<string, string>>({
		size: pl ? 'Wybierz niepusty plik do 12 MiB.' : 'Choose a non-empty file up to 12 MiB.',
		format: pl ? 'Wybierz plik STL, STEP lub STP.' : 'Choose an STL, STEP or STP file.',
		complex: pl ? 'Model jest zbyt złożony. Uprość geometrię.' : 'Model too complex. Simplify the geometry first.',
		cut: pl ? 'Nie można obliczyć przekroju. Wybierz inną wysokość.' : 'Cannot compute this section. Choose another height.',
		dense: pl ? 'Zbyt złożony przekrój. Wybierz inną wysokość.' : 'Section too complex. Choose another height.',
		mesh: pl ? 'Sprawdź, czy siatka jest zamknięta i poprawnie zorientowana.' : 'Check that the mesh is closed and faces point outwards.',
		STL: pl ? 'Nieprawidłowy lub niepełny plik STL.' : 'Invalid or truncated STL.',
		STEP: pl ? 'Nie można odczytać bryły STEP.' : 'Unable to read a STEP solid.',
		timeout: pl ? 'Przekroczono czas odczytu. Uprość model.' : 'Import timed out. Try a simpler model.',
		failed: pl ? 'Błąd importu. Sprawdź plik i spróbuj ponownie.' : 'Import failed. Check the file and try again.'
	});

	let file = $state<File>();
	let step = $state(false);
	let unit = $state<Unit | ''>('');
	let axis = $state<Axis>('Z');
	let view = $state.raw<ProfileView>();
	let section = $state.raw<Section>();
	let pinned = $state.raw<Section[]>([]);
	let height = $state<number>();
	let slicing = $state(false);
	let error = $state('');
	let busy = $state(false);
	let worker: Worker | undefined;
	let timer: ReturnType<typeof setTimeout>;
	let debounce: ReturnType<typeof setTimeout>;

	const valid = $derived(view && height !== undefined && height >= 0 && height < view.size[2]);
	const rings = $derived(slicing ? section?.rings : view?.outline);
	const sections = $derived(section && !pinned.some(s => s.height === section?.height)
		? [...pinned, section].toSorted((a, b) => a.height - b.height) : pinned);

	function clear() {
		clearTimeout(timer);
		clearTimeout(debounce);
		worker?.terminate();
		worker = undefined;
		view = undefined;
		section = undefined;
		pinned = [];
		slicing = false;
		busy = false;
		error = '';
	}
	onDestroy(clear);

	function fail(code: string) {
		clear();
		error = code;
	}

	function select(input: HTMLInputElement) {
		clear();
		file = input.files?.[0];
		step = false;
		unit = '';
		if (!file) return;
		try {
			step = fileFormat(file) === 'step';
			if (step) unit = 'mm';
		} catch (e) {
			file = undefined;
			fail(e instanceof Error ? e.message : 'failed');
		}
	}

	function request(message: Request) {
		busy = true;
		timer = setTimeout(() => fail('timeout'), 45_000);
		worker?.postMessage(message);
	}

	function slice() {
		clearTimeout(debounce);
		if (valid && height !== undefined && !busy) request({ height });
	}

	function move(z: number) {
		error = '';
		height = Number.isFinite(z) ? z : undefined;
		section = undefined;
		slicing = true;
		clearTimeout(debounce);
		debounce = setTimeout(slice, 100);
	}

	function load() {
		if (!file || !unit) return;
		clear();
		const current = new Worker(new URL('../../lib/cad/profiles/worker.ts', import.meta.url), { type: 'module' });
		worker = current;
		current.addEventListener('error', () => {
			if (current === worker) fail('failed');
		});
		current.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
			if (worker !== current) return;
			clearTimeout(timer);
			busy = false;
			if ('error' in data) {
				if (data.height === undefined) {
					fail(data.error);
				} else if (data.height !== height) {
					slice();
				} else {
					section = undefined;
					error = data.error === 'complex' ? 'dense' : 'cut';
				}
			} else if ('outline' in data) {
				view = data;
				height = data.size[2] / 2;
				slice();
			} else if (data.height === height) {
				section = data;
			} else {
				slice();
			}
		});
		request({ file, axis, unit });
	}

	function download(svg: boolean) {
		if (!view) return;
		const { units, size, outline } = view;
		const content = svg ? profileSvg(view, rings ?? []) : JSON.stringify({ units, axis: view.axis, size, outline, sections });
		const blob = new Blob([content], { type: svg ? 'image/svg+xml' : 'application/json' });
		const link = document.createElement('a');
		link.href = URL.createObjectURL(blob);
		link.download = svg ? (slicing ? 'section.svg' : 'outline.svg') : 'profiles.json';
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 1000);
	}

	const fmt = (n: number) => Number(n.toFixed(4));
</script>

<svelte:head>{#if !useProfile}<title>{title} · Gridfinity</title>{/if}</svelte:head>

<div class={['bg-zinc-950 px-4 py-6 text-zinc-100 sm:px-8', !useProfile && 'min-h-screen']}>
	<div class="mx-auto max-w-5xl">
		{#if !useProfile}
		<header class="mb-7 flex items-center justify-between">
			<a href="/" class="text-sm text-blue-400 hover:underline">← Gridfinity Generator</a>
			<select aria-label={pl ? 'Język' : 'Language'} bind:value={$language}>
				<option value="pl">Polski</option><option value="en">English</option>
			</select>
		</header>
		{/if}
		<h1 class="text-2xl font-bold">{title}</h1>
		<p class="mt-1 mb-6 text-sm text-zinc-400">
			{pl ? 'Pliki STL i STEP do 12 MiB. Model pozostaje na urządzeniu.' : 'STL and STEP files up to 12 MiB. Your model stays on this device.'}
		</p>
		<div class="grid gap-5 md:grid-cols-[19rem_1fr]">
			<div class="flex min-w-0 flex-col gap-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5 text-sm">
				<label>{pl ? 'Model lokalny' : 'Local model'}
					<input type="file" accept=".stl,.step,.stp" onchange={e => select(e.currentTarget)}
						class="w-full cursor-pointer truncate file:mr-2 file:cursor-pointer file:rounded-md file:bg-zinc-700 file:px-3 file:py-2" />
				</label>
				<label>{pl ? 'Jednostka modelu' : 'Model units'}
					<select bind:value={unit} disabled={step} onchange={clear}>
						<option value="" disabled>{pl ? 'Potwierdź jednostkę STL' : 'Confirm STL units'}</option>
						<option value="mm">{step ? (pl ? 'STEP → mm (z pliku)' : 'STEP → mm (from file)') : 'mm'}</option>
						<option value="cm">cm</option><option value="in">{pl ? 'cale' : 'inches'}</option>
					</select>
				</label>
				{#if step}
					<p class="text-xs text-zinc-400">{pl ? 'Maksymalny wymiar STEP to 1000 mm na każdej osi.' : 'STEP dimensions are limited to 1000 mm per axis.'}</p>
				{/if}
				<label>{pl ? 'Oś skierowana w górę' : 'Up axis'}
					<select bind:value={axis} onchange={clear}>
						{#each axes as a}<option>{a}</option>{/each}
					</select>
				</label>
				<button class="primary" disabled={!file || !unit || busy} onclick={load}>
					{busy && !view ? (pl ? 'Odczyt…' : 'Reading…') : (pl ? 'Importuj w mm' : 'Import in mm')}
				</button>
				{#if error}<p role="alert" class="text-rose-300">{errors[error] ?? errors.failed}</p>{/if}
				{#if view}
					<hr class="border-zinc-700"/>
					<p class="text-zinc-400">{pl ? 'Wymiary' : 'Bounds'} · X × Y × Z</p>
					<strong class="text-lg tabular-nums">{view.size.map(fmt).join(' × ')} mm</strong>
					<label>{pl ? 'Wysokość przekroju (mm)' : 'Section height (mm)'}
						<input type="number" min="0" max={view.size[2]} step="any" value={height} oninput={e => move(e.currentTarget.valueAsNumber)} />
					</label>
					<input aria-label={pl ? 'Płaszczyzna cięcia' : 'Slice plane'} type="range" min="0" max={view.size[2] * 0.99999}
						step="any" value={height ?? 0} oninput={e => move(e.currentTarget.valueAsNumber)} />
					{#if !valid}
						<p role="alert">{pl ? 'Wysokość od 0 do poniżej' : 'Height must be ≥ 0 and below'} {fmt(view.size[2])} mm</p>
					{/if}
					<button disabled={!section?.rings.length || pinned.length >= 12 || pinned.some(s => s.height === height)}
						onclick={() => pinned = sections}>{pl ? 'Zachowaj przekrój' : 'Keep section'} ({pinned.length}/12)</button>
					<div class="flex flex-wrap gap-2">
						{#each pinned as cut}
							<button aria-label={(pl ? 'Usuń ' : 'Remove ') + fmt(cut.height) + ' mm'}
								onclick={() => pinned = pinned.filter(s => s !== cut)}>{fmt(cut.height)} mm ×</button>
						{/each}
					</div>
				{/if}
			</div>
			<section class="flex min-w-0 flex-col gap-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
				{#if view}
					{@const [w, d, h] = view.size}
					<div class="flex gap-2">
						<button aria-pressed={!slicing} onclick={() => slicing = false}>{pl ? 'Rzut' : 'Projection'}</button>
						<button aria-pressed={slicing} onclick={() => slicing = true}>{pl ? 'Przekrój' : 'Section'}</button>
					</div>
					<svg role="img" aria-label={pl ? 'Profil' : 'Profile'} viewBox="0 0 {w} {d}" class="h-64 w-full overflow-visible rounded-lg bg-zinc-950 p-6">
						<g transform="translate(0 {d}) scale(1 -1)" fill-rule="evenodd">
							{#if slicing}<path d={pathData(view.outline)} fill="none" stroke="#71717a" stroke-dasharray="4 4" vector-effect="non-scaling-stroke" />{/if}
							{#if rings}<path d={pathData(rings)} fill="#2563eb" stroke="#93c5fd" vector-effect="non-scaling-stroke" />{/if}
						</g>
					</svg>
					<p class="text-sm text-zinc-400" role="status">
						{#if rings?.length === 0}{pl ? 'Brak materiału na tej wysokości.' : 'No material at this height.'}
						{:else if rings}{pl ? 'Liczba konturów' : 'Contours'} · {rings.length}
						{:else if busy}…{/if}
					</p>
					<svg role="img" aria-label={pl ? 'Widok z boku' : 'Side view'} viewBox="0 0 {w} {h}" class="h-24 w-full overflow-visible">
						<g transform="translate(0 {h}) scale(1 -1)">
							<path d={pathData(view.side)} fill="#52525b" fill-rule="evenodd"/>
							{#if valid}<line x1="0" y1={height} x2={w} y2={height} stroke="#fbbf24" stroke-width="2" vector-effect="non-scaling-stroke" />{/if}
						</g>
					</svg>
					<div class="flex flex-wrap gap-3">
						{#if useProfile}
							<button class="primary" disabled={!rings?.length || busy} onclick={() => rings && useProfile?.(file!.name, rings, h)}>
								{pl ? 'Użyj obrysu w organizerze' : 'Use outline in organizer'}
							</button>
						{/if}
						<button class="primary" disabled={!rings?.length} onclick={() => download(true)}>{pl ? 'Pobierz SVG' : 'Download SVG'}</button>
						<button disabled={!section && !(error && pinned.length)} onclick={() => download(false)}>{pl ? 'Profile JSON' : 'Profiles JSON'}</button>
					</div>
					<p class="text-xs text-zinc-400">{pl ? 'SVG zawiera wybrany widok. JSON zawiera rzut oraz bieżący i zachowane przekroje.' : 'SVG saves the selected view. JSON includes the outline, current section and kept sections.'}</p>
				{:else}
					<p class="m-auto py-16 text-center text-zinc-400">{pl ? 'Wybierz model, aby zobaczyć rzut i przekroje.' : 'Choose a model to preview its projection and sections.'}</p>
				{/if}
			</section>
		</div>
	</div>
</div>

<style>
	label { display: grid; gap: .45rem; color: #d4d4d8; }
	button, select, input[type=number] {
		border: 1px solid #52525b; border-radius: .5rem; padding: .55rem .85rem;
		background: #27272a; color: white; font-size: .875rem; min-width: 0;
	}
	button:enabled, select:enabled { cursor: pointer; }
	button:enabled:hover { border-color: #93c5fd; }
	button.primary, button[aria-pressed=true] { background: #2563eb; border-color: #3b82f6; }
	button:disabled { opacity: .5; }
</style>
