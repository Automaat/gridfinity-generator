<script lang="ts">
	import { language } from '$lib/i18n';
	import { decodeFile, preview } from '$lib/profile/files';
	import { detectPaper, rectify, trace, type Raster } from '$lib/profile/photo';
	import { bounds, measure, referenceScale, type Point, type Ring } from '$lib/profile/profile';

	let { result = $bindable() }: { result?: Ring[] | undefined } = $props();
	const pl = $derived($language === 'pl');
	let source = $state.raw<Raster>();
	let image = $state.raw<Raster>();
	let vector = $state.raw<Ring[]>();
	let fileName = $state('');
	let error = $state('');
	let busy = $state(false);
	let corners = $state<Ring>([]);
	let reference = $state<Ring>([]);
	let rings = $state<Ring[]>([]);
	let draft = $state<Ring>([]);
	let mode = $state<'paper' | 'reference' | 'edit' | 'draw'>('edit');
	let selected = $state(0);
	let contrast = $state(0);
	let mm = $state<number>();
	let width = $state<number | null>();
	let height = $state<number | null>();
	let paperScale = $state<number>();
	let detected = $state(false);
	let orientation = $state('auto');
	const scale = $derived.by(() => {
		if (mode === 'paper') return;
		if (vector) return (mm ?? 0) / bounds(vector).width;
		if (reference.length === 2) {
			try { return referenceScale(reference, mm ?? 0); } catch { return; }
		}
		return paperScale;
	});
	const metric = $derived.by(() => {
		if (busy || !scale || mode === 'draw') return;
		try { return measure(rings, scale, width ?? undefined, height ?? undefined); } catch { return; }
	});
	$effect(() => { result = metric; });
	const size = $derived(metric && bounds(metric));
	const url = $derived(image && preview(image));
	const frame = $derived(vector ? bounds(vector) : { x: 0, y: 0, width: image?.width ?? 1, height: image?.height ?? 1 });
	const longest = $derived(Math.max(frame.width, frame.height));
	const pad = $derived(longest * 0.045);
	const radius = $derived(longest / 85);
	const handles = $derived(mode === 'paper' ? corners : mode === 'reference' ? reference :
		mode === 'draw' ? draft : rings[selected] ?? []);
	let drag = $state<{ pointer: number; index: number }>();
	let canvas = $state<SVGSVGElement>()!;

	function retrace() {
		error = '';
		selected = 0;
		width = height = undefined;
		try {
			rings = vector ? structuredClone(vector) : image ? trace(image, contrast || undefined) : [];
		} catch {
			rings = [];
			error = pl ? 'Zbyt złożony obrys. Zmień kontrast lub narysuj ręcznie.' : 'Too much detail. Adjust contrast or trace by hand.';
		}
	}

	function calibrate(paper: boolean) {
		if (!source) return;
		image = source;
		paperScale = mm = width = height = undefined;
		error = '';
		draft = [];
		reference = [];
		contrast = 0;
		if (paper) {
			mode = 'paper';
			rings = [];
			const w = source.width, h = source.height;
			const sheet = detectPaper(source);
			detected = !!sheet;
			orientation = 'auto';
			corners = sheet ?? [[w*.1, h*.1], [w*.9, h*.1], [w*.9, h*.9], [w*.1, h*.9]];
		} else {
			mode = 'reference';
			retrace();
			reference = [[source.width*.25, source.height*.75], [source.width*.75, source.height*.75]];
		}
	}

	async function open(file: File) {
		busy = true;
		error = '';
		try {
			const decoded = await decodeFile(file);
			fileName = file.name;
			source = image = vector = undefined;
			width = height = mm = paperScale = undefined;
			reference = draft = [];
			if (Array.isArray(decoded)) {
				vector = decoded;
				mode = 'edit';
				retrace();
			} else {
				source = decoded;
				calibrate(true);
			}
		} catch {
			error = pl ? 'Nie można otworzyć pliku. Sprawdź format i rozmiar.' : 'Cannot open file. Check its format and size.';
		} finally {
			busy = false;
		}
	}

	function flatten() {
		if (!source) return;
		try {
			const page = rectify(source, corners, orientation === 'auto' ? undefined : orientation === 'landscape');
			image = page;
			paperScale = page.scale;
			mode = 'edit';
			retrace();
		} catch {
			error = pl ? 'Ustaw narożniki kolejno, zgodnie z ruchem wskazówek zegara.' : 'Arrange the four corners in clockwise order.';
		}
	}

	function point(event: PointerEvent): Point {
		const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(canvas.getScreenCTM()!.inverse());
		return [Math.max(frame.x, Math.min(frame.x + frame.width, p.x)),
			Math.max(frame.y, Math.min(frame.y + frame.height, p.y))];
	}

	function start(event: PointerEvent) {
		if (!event.isPrimary) return;
		const p = point(event);
		let nearest = 20 / canvas.getScreenCTM()!.a, index = -1;
		for (const [i, vertex] of handles.entries()) {
			const d = Math.hypot(vertex[0] - p[0], vertex[1] - p[1]);
			if (d < nearest) {
				index = i;
				nearest = d;
			}
		}
		if (index < 0 && mode === 'draw') {
			index = draft.length;
			draft.push(p);
		}
		if (index < 0) return;
		canvas.setPointerCapture(event.pointerId);
		drag = { pointer: event.pointerId, index };
	}

	function remove() {
		rings.splice(selected, 1);
		selected = Math.max(0, selected - 1);
		width = height = undefined;
	}

	function finish() {
		rings.push(draft);
		selected = rings.length - 1;
		draft = [];
		mode = 'edit';
		width = height = undefined;
		error = '';
	}
</script>

<div class="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_20rem]">
	<div class="stage relative flex min-h-72 items-center justify-center overflow-hidden rounded-xl border border-zinc-800 md:min-h-[30rem]">
		{#if image || vector}
			<svg bind:this={canvas} role="img" aria-label={pl ? 'Edycja obrysu' : 'Outline editor'}
				class="h-[50vh] max-h-[42rem] w-full touch-none select-none md:h-[65vh]"
				viewBox={`${frame.x-pad} ${frame.y-pad} ${frame.width+pad*2} ${frame.height+pad*2}`}
				onpointerdown={start}
				onpointermove={e => { if (drag?.pointer === e.pointerId) handles[drag.index] = point(e); }}
				onlostpointercapture={() => drag = undefined}>
				{#if url && image}
					<image href={url} width={image.width} height={image.height}/>
				{/if}
				{#each rings as ring, i}
					<polygon points={ring.join(' ')} class:active={selected === i} />
				{/each}
				{#if mode !== 'edit'}
					<polyline points={(mode === 'paper' ? [...corners, corners[0]] : handles).join(' ')}
						fill="none" stroke="#f97316" stroke-width="3" vector-effect="non-scaling-stroke"/>
				{/if}
				{#each handles as p}
					<circle cx={p[0]} cy={p[1]} r={radius} fill="white" stroke="#1d4ed8" stroke-width="2"
						vector-effect="non-scaling-stroke" class="cursor-grab" />
				{/each}
			</svg>
			{#if size}
				<output class="pointer-events-none absolute left-2 top-2 rounded-md bg-zinc-950/85 px-3 py-1.5 font-mono text-sm text-blue-200">
					{size.width.toFixed(2)} × {size.height.toFixed(2)} mm
				</output>
			{/if}
		{:else}
			<div class="text-center">
				<svg class="mx-auto mb-4 w-44" viewBox="0 0 180 150" fill="none" aria-hidden="true">
					<path d="M37 24L144 12L163 120L18 138Z" fill="#27272a" stroke="#71717a" stroke-dasharray="4 4"/>
					<path d="M57 55H124V79H95V102H57Z" fill="#2563eb44" stroke="#60a5fa" stroke-width="2"/>
					{#each [[57,55],[124,55],[124,79],[95,79],[95,102],[57,102]] as p}
						<circle cx={p[0]} cy={p[1]} r="3" fill="#bfdbfe"/>
					{/each}
				</svg>
				<p class="text-zinc-300">{pl ? 'Wybierz zdjęcie lub plik SVG' : 'Choose a photo or SVG to begin'}</p>
			</div>
		{/if}
	</div>
	<section class="grid gap-4 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
		<label class="grid min-w-0 gap-2 font-semibold">
			{pl ? 'Plik źródłowy' : 'Source file'}
			<input type="file" accept="image/png,image/jpeg,image/webp,.svg" disabled={busy}
				class="w-full cursor-pointer truncate text-xs file:mr-2 file:rounded-md file:bg-blue-600 file:px-3 file:py-2.5 file:text-sm"
				onchange={e => { const f = e.currentTarget.files?.[0]; if (f) void open(f); e.currentTarget.value = ''; }} />
			{#if fileName}<span class="truncate text-xs text-zinc-300">{fileName}</span>{/if}
		</label>
		{#if error}<p role="alert" class="text-amber-300">{error}</p>{/if}
		{#if !fileName}
			<p>{pl ? 'Połóż osobne przedmioty na białej kartce A4. Zrób zdjęcie z góry w rozproszonym świetle. Pokaż wszystkie narożniki.' : 'Space objects apart on white A4 paper. Shoot straight down in diffuse light with all four corners visible.'}</p>
			<p>{pl ? 'JPG, PNG, WebP do 24 MB. SVG do 500 kB. Wielokąty, prostokąty, elipsy i zamknięte ścieżki z odcinków, bez transformacji.' : 'JPG, PNG, WebP up to 24 MB. SVG up to 500 kB. Use polygons, rectangles, ellipses or closed straight paths without transforms.'}</p>
		{/if}
		{#if !vector}
			<p>{pl ? 'Paralaksa powiększa wysokie przedmioty. Odsuń aparat, a potem sprawdź wymiary suwmiarką.' : 'Parallax makes tall objects look larger. Move the camera farther away and check dimensions with calipers.'}</p>
			<a href="/calibration.svg" download class="text-blue-400 hover:underline">{pl ? 'Pobierz wzorzec A4 · druk 100%' : 'Download A4 target · print at 100%'}</a>
		{/if}
		{#if source}
			<div class="flex gap-2">
				<button onclick={() => calibrate(true)}>{pl ? 'Narożniki A4' : 'A4 corners'}</button>
				<button onclick={() => calibrate(false)}>{pl ? 'Odcinek wzorcowy' : 'Reference line'}</button>
			</div>
		{/if}
		{#if mode === 'paper'}
			{#if !detected}
				<p role="alert">{pl ? 'Nie wykryto A4. Ustaw narożniki ręcznie.' : 'A4 not detected. Position the corners manually.'}</p>
			{/if}
			<p>{pl ? 'Przeciągnij znaczniki na narożniki kartki. Bez kartki wybierz odcinek wzorcowy na płaskim zdjęciu.' : 'Drag the handles to the paper corners. Without A4, use a reference line on a straight-on photo.'}</p>
			<label>{pl ? 'Orientacja A4' : 'A4 orientation'}
				<select bind:value={orientation}>
					<option value="auto">Auto</option>
					<option value="portrait">{pl ? 'Pionowa' : 'Portrait'}</option>
					<option value="landscape">{pl ? 'Pozioma' : 'Landscape'}</option>
				</select>
			</label>
			<button class="primary" onclick={flatten}>{pl ? 'Wyprostuj i obrysuj' : 'Rectify and trace'}</button>
		{:else if mode === 'reference'}
			<p>{pl ? 'Przeciągnij końce linii na znaną odległość.' : 'Drag both ends of the line to span a known length.'}</p>
			<label>{pl ? 'Długość odcinka (mm)' : 'Reference length (mm)'}
				<input type="number" step="any" min="0" bind:value={mm}/>
			</label>
			<button class="primary" disabled={!scale || scale <= 0} onclick={() => mode = 'edit'}>{pl ? 'Zastosuj skalę' : 'Apply scale'}</button>
		{:else if fileName}
			{#if vector}
				<label>{pl ? 'Szerokość obrysu SVG (mm)' : 'SVG outline width (mm)'}
					<input type="number" step="any" min="0" bind:value={mm}/>
				</label>
			{:else}
				<label>{pl ? 'Próg kontrastu' : 'Contrast threshold'} · {contrast || 'Auto'}
					<input type="range" min="0" max="255" bind:value={contrast} onchange={retrace} disabled={mode === 'draw'}/>
				</label>
			{/if}
			{#if mode === 'draw'}
				<p>{pl ? 'Dotknij obrazu, aby dodać punkty obrysu.' : 'Tap the image to place outline points.'}</p>
				<div class="flex flex-wrap gap-2">
					<button disabled={draft.length < 3} onclick={finish}>{pl ? 'Zamknij obrys' : 'Finish outline'}</button>
					<button onclick={() => draft.pop()}>{pl ? 'Cofnij' : 'Undo'}</button>
					<button onclick={() => { draft = []; mode = 'edit'; }}>{pl ? 'Anuluj' : 'Cancel'}</button>
				</div>
			{:else}
				{#if rings.length}
					<p>{pl ? 'Przeciągaj punkty wybranego obrysu.' : 'Drag handles to adjust the selected outline.'}</p>
					<label>{pl ? 'Obrys' : 'Outline'}
						<select bind:value={selected}>
							{#each rings as _, i}
								{@const box = metric && bounds([metric[i]!])}
								<option value={i}>#{i+1} {box ? `· ${box.width.toFixed(2)} × ${box.height.toFixed(2)} mm` : ''}</option>
							{/each}
						</select>
					</label>
				{:else}
					<p>{pl ? 'Brak obrysów. Narysuj obrys ręcznie lub zmień kontrast.' : 'No outlines. Draw one by hand or adjust contrast.'}</p>
				{/if}
				<div class="flex flex-wrap gap-2">
					<button onclick={() => mode = 'draw'}>{pl ? 'Rysuj obrys' : 'Draw outline'}</button>
					<button onclick={remove} disabled={!rings.length}>{pl ? 'Usuń' : 'Remove'}</button>
					<button onclick={retrace}>{pl ? 'Przywróć' : 'Reset'}</button>
				</div>
				{#if rings.length && scale && scale > 0}
					<p>{pl ? 'Zmierzony rozmiar całości (opcjonalnie)' : 'Measured overall size (optional)'}</p>
					<div class="grid grid-cols-2 gap-3">
						<label>{pl ? 'Szerokość (mm)' : 'Width (mm)'}
							<input type="number" step="any" min="0" bind:value={width} placeholder={size?.width.toFixed(2)}/>
						</label>
						<label>{pl ? 'Wysokość (mm)' : 'Height (mm)'}
							<input type="number" step="any" min="0" bind:value={height} placeholder={size?.height.toFixed(2)}/>
						</label>
					</div>
				{/if}
				{#if !metric && rings.length}
					<p class="text-amber-300">{pl ? 'Sprawdź skalę, wymiary i punkty obrysu.' : 'Check the scale, measurements and outline points.'}</p>
				{/if}
			{/if}
		{/if}
	</section>
</div>

<style>
	.stage { background: radial-gradient(#303039 1px, transparent 1px) 0 0 / 18px 18px, #141417; }
	button { border: 1px solid #52525b; padding: .6rem .75rem; border-radius: .45rem; cursor: pointer; }
	button:hover { background: #3f3f46; }
	button:disabled { opacity: .5; cursor: not-allowed; }
	button.primary { background: #2563eb; border-color: #2563eb; }
	label { display: grid; gap: .45rem; }
	input:not([type=file]), select { min-width: 0; width: 100%; padding: .55rem; background: #09090b; border-radius: .4rem; }
	p { color: #a1a1aa; line-height: 1.55; }
	p[role=alert] { color: #fcd34d; }
	polygon { stroke: #14b8a6; fill: #14b8a630; stroke-width: 2; vector-effect: non-scaling-stroke; }
	polygon.active { stroke: #2563eb; fill: #2563eb30; }
</style>
