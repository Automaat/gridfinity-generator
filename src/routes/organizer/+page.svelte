<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { language } from '$lib/i18n';
	import { appendItem, decodeLink, editItem, encodeLink, fromOutline, OutlineError, prune, selection, starter, type Selection } from '$lib/organizer/editor';
	import { parseProject, type Point, type Project } from '$lib/organizer/project';
	import { planProject, type Diagnostic } from '$lib/organizer/plan';
	import { canSample } from '$lib/organizer/fit';
	import { measure, objectives, type Alternative, type Objective } from '$lib/organizer/ranking';
	import type { Job, Reply, Preview } from '$lib/organizer/worker';
	import { estimateVolume } from '$lib/utils/print-estimate';
	import { download } from '$lib/profile/files';
	import drives from '../../../examples/organizers/four-drives.json?raw';
	import upright from '../../../examples/organizers/upright-drives.json?raw';
	import mixed from '../../../examples/organizers/mixed.json?raw';
	import pliers from '../../../examples/organizers/stepped-pliers.json?raw';
	import Board from './Board.svelte';
	import Scene from './Scene.svelte';
	import Fields from './Fields.svelte';
	import Library from './Library.svelte';
	import Sketch from './Sketch.svelte';
	import Capture from '../photo/Capture.svelte';
	import CadImport from '../import-cad/CadImport.svelte';

	const pl = $derived($language === 'pl');
	const title = $derived(pl ? 'Organizer na przedmioty' : 'Object organizer');
	const fresh = () => starter($language === 'pl' ? 'Pudełko' : 'Case');
	let project = $state.raw(fresh());
	let index = $state(0);
	let history = $state.raw<{ project: Project; index: number }[]>([]);
	let error = $state('');
	let cancelled = $state('');
	let link = $state('');
	let library: Library;
	let picker: HTMLInputElement;
	let modal: HTMLDialogElement;
	type Source = 'photo'|'cad'|'draw'|'edit';
	let source = $state<Source>();
	let rings = $state.raw<Point[][]>();
	let height = $state(15);
	let scene = $state(false);
	let objects = $state(true);
	let paths = $state(false);
	let preview = $state.raw<Preview>();
	let objective = $state<Objective>('compact');
	let locked = $state<string[]>([]);
	let layouts = $state.raw<Alternative[]>();
	let worker: Worker | undefined;
	let busy = $state<Job['kind']>();
	let deadline: ReturnType<typeof setTimeout>;
	const current = $derived(selection(project,index));
	const plan = $derived(planProject(project));
	const estimate = $derived(estimateVolume(measure(project,plan).materialMm3,plan.binSize[2]));
	const conflicts = $derived(new Set(plan.diagnostics.flatMap(d => d.instances)));
	const ready = $derived(plan.fit !== 'blocked' && plan.grid[0]*plan.grid[1] <= 256);
	const goals = $derived({
		compact: pl ? 'Mała powierzchnia' : 'Compact', accessible: pl ? 'Łatwy dostęp' : 'Accessible',
		lightweight: pl ? 'Mniej materiału' : 'Lightweight', stable: pl ? 'Stabilność' : 'Stable',
		'drawer-fit': pl ? 'Do szuflady' : 'Drawer fit', stackable: pl ? 'Piętrowanie' : 'Stackable'
	});
	const remedies: Record<Diagnostic['code'],string> = {
		compensation: 'Zwiększ luz lub zmniejsz ujemną korektę drukarki.',
		collision: 'Rozsuń przedmioty lub zmień orientację.', 'keep-out': 'Odsuń przeszkodę od strefy chronionej.',
		withdrawal: 'Sprawdź kierunek wkładania i drogę wyjmowania.', 'min-wall': 'Zwiększ odstęp lub grubość ściany i dna.',
		floor: 'Zmniejsz głębokość lub zwiększ wysokość pojemnika.', grip: 'Zostaw miejsce na palce lub dodaj wycięcie.',
		opening: 'Powiększ otwór lub przesuń przedmiot do środka.', stability: 'Sprawdź głębokość i punkty podparcia.',
		'drawer-height': 'Zmniejsz wysokość zestawu.', 'drawer-size': 'Dopasuj siatkę do szuflady.',
		'printer-bed': 'Dopasuj pojemnik do obszaru druku.', 'profile-size': 'Sprawdź obrys i wymiary.',
		'grid-limit': 'Zmniejsz siatkę do 256 jednostek na oś.'
	};

	function stop() {
		clearTimeout(deadline);
		worker?.terminate();
		worker = busy = undefined;
	}
	onDestroy(stop);
	function run(job: Job) {
		stop();
		error = '';
		busy = job.kind;
		const task = new Worker(new URL('../../lib/organizer/worker.ts', import.meta.url), { type: 'module' });
		if (job.kind !== 'preview' && job.kind !== 'optimize') cancelled = '';
		worker = task;
		function failed(detail = '') {
			if (worker !== task) return;
			stop();
			error = (pl ? 'Operacja nie powiodła się. Sprawdź wymiary i podparcia. ' : 'Operation failed. Check dimensions and supports. ') + detail;
		}
		deadline = setTimeout(() => failed(),120000);
		task.addEventListener('error', () => failed());
		task.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
			if (worker !== task) return;
			if ('error' in data) return failed(data.error);
			stop();
			if ('preview' in data) preview = data.preview;
			else if ('alternatives' in data) layouts = data.alternatives;
			else {
				const a = document.createElement('a');
				a.href = URL.createObjectURL(data.blob);
				a.download = data.filename;
				a.click();
				setTimeout(() => URL.revokeObjectURL(a.href),1000);
			}
		});
		task.postMessage(job);
	}
	$effect(() => {
		const value = project;
		if (scene && ready && !preview && !busy && !error) {
			const timer = setTimeout(() => run({ kind: 'preview', project: value }),150);
			return () => clearTimeout(timer);
		}
		return undefined;
	});

	function commit(value: Project, selected = 0, remember = true, fromLink = false) {
		const validated = parseProject(JSON.stringify(value));
		if (!fromLink && location.hash.startsWith('#project=')) {
			window.history.replaceState(window.history.state,'',location.pathname + location.search);
		}
		if (busy && busy !== 'preview' && busy !== 'optimize') cancelled = busy.toUpperCase();
		stop();
		if (remember) history = [...history.slice(-39),{ project, index }];
		project = validated;
		index = selected;
		error = link = '';
		preview = layouts = undefined;
		locked = locked.filter(id => project.placements.some(v => v.id === id));
	}
	function invalid() {
		error = pl ? 'Nie można zastosować zmian. Sprawdź wymiary, kontury i format v1 (do 1 MiB).' :
			'Change rejected. Check measurements, closed contours and v1 format (up to 1 MiB).';
	}
	function edit(change: (s: Selection) => void, selected = index) {
		try {
			commit(editItem(project,index,change),selected);
		} catch { invalid(); }
	}
	function undo() {
		const last = history.at(-1);
		if (!last) return;
		commit(last.project,last.index,false);
		history = history.slice(0,-1);
	}
	function add(entry: Project) {
		edit(({p}) => appendItem(p,entry,p.bin.grid === 'auto' && locked.length === 0),project.placements.length);
	}
	function openHash() {
		if (!location.hash.startsWith('#project=')) return;
		try { commit(decodeLink(location.hash),0,true,true); } catch { invalid(); }
	}
	onMount(openHash);
	async function file(input: HTMLInputElement) {
		const f = input.files?.[0];
		input.value = '';
		if (!f) return;
		if (f.size > 1048576) return invalid();
		try { commit(parseProject(await f.text())); } catch { invalid(); }
	}
	function open(type: Source) {
		source = type;
		error = '';
		rings = undefined;
		height = type === 'edit' ? current.object.size[2] : 15;
		modal.showModal();
	}
	function outline(name: string, data: Point[][], h: number) {
		try {
			let budget = 8192;
			for (const shape of project.profiles) {
				if (shape.kind === 'polygon' && !(source === 'edit' && shape === current.shape)) {
					for (const ring of shape.rings) budget -= ring.length;
				}
			}
			const entry = fromOutline(name.slice(0,128),data,h,source === 'photo',budget);
			if (source === 'edit') {
				edit(({object,shape,p}) => {
					object.size = entry.objects[0]!.size;
					p.profiles[p.profiles.indexOf(shape)] = { ...entry.profiles[0]!, id: shape.id };
				});
			} else add(entry);
			if (!error) modal.close();
		} catch (e) {
			if (!(e instanceof OutlineError)) return invalid();
			if (e.reason === 'complex') {
				error = pl ? 'Uprość obrys. Limit to 32 kontury, 2048 punktów na kontur i 8192 w projekcie.' :
					'Simplify the outline. Limits are 32 contours, 2048 points per contour and 8192 per project.';
			} else {
				error = pl ? 'Wybierz jeden zamknięty obrys z otworami. Rozdziel osobne części i usuń przecięcia.' :
					'Use one closed outline with optional holes. Separate disconnected parts and remove intersections.';
			}
		}
	}
	function move(id: string, [x,y]: Point) {
		edit(({p}) => {
			const v = p.placements.find(row => row.id === id)!;
			v.position = [v.position[0]+x,v.position[1]+y];
		});
	}
	function rotate() {
		edit(({placement:v}) => v.rotation = (v.rotation+90)%360);
	}
</script>

<svelte:head><title>{title} · Gridfinity</title></svelte:head>
<svelte:window onhashchange={openHash}/>

<main class="min-h-screen bg-zinc-950 text-sm text-zinc-100">
	<header class="border-b border-zinc-800 bg-zinc-900/80">
		<div class="row mx-auto max-w-[96rem] px-4 py-3">
			<a href="/" class="text-blue-300">← Gridfinity</a>
			<h1 class="mr-auto text-lg font-semibold">{title}</h1>
			<select aria-label={pl ? 'Język' : 'Language'} bind:value={$language}>
				<option value="pl">Polski</option><option value="en">English</option>
			</select>
			<button disabled={!history.length} onclick={undo}>↶ {pl ? 'Cofnij' : 'Undo'}</button>
			<button onclick={() => library.open('object')}>{pl ? 'Biblioteka' : 'Library'}</button>
			<button onclick={() => picker.click()}>{pl ? 'Otwórz JSON' : 'Open JSON'}</button>
			<input hidden bind:this={picker} type="file" accept=".json,application/json" onchange={e => file(e.currentTarget)}/>
			<button onclick={() => download('organizer.json','application/json',JSON.stringify(project))}>{pl ? 'Zapisz JSON' : 'Save JSON'}</button>
			<button onclick={() => {
				link = location.origin + '/organizer' + encodeLink(project);
				navigator.clipboard?.writeText(link).catch(() => {});
			}}>{pl ? 'Kopiuj link' : 'Copy link'}</button>
		</div>
	</header>
	<div class="mx-auto max-w-[96rem] p-3 md:p-5">
		{#if link}
			<label class="mb-3">{pl ? 'Link zawiera cały projekt' : 'Link includes the entire project'}
				<input readonly value={link} onfocus={e => e.currentTarget.select()}/>
			</label>
		{/if}
		<div class="row mb-4">
			<strong>{pl ? 'Dodaj' : 'Add'}</strong>
			<button onclick={() => add(fresh())}>+ {pl ? 'Wymiary' : 'Dimensions'}</button>
			<button onclick={() => open('photo')}>{pl ? 'Zdjęcie lub SVG' : 'Photo or SVG'}</button>
			<button onclick={() => open('cad')}>STL / STEP</button>
			<button onclick={() => open('draw')}>{pl ? 'Rysuj' : 'Freehand'}</button>
			<select class="ml-auto" aria-label={pl ? 'Przykłady' : 'Examples'} onchange={e => {
				const value = e.currentTarget.value;
				e.currentTarget.selectedIndex = 0;
				commit(value === 'new' ? fresh() : parseProject(value));
			}}>
				<option disabled selected>{pl ? 'Projekty startowe' : 'Starter projects'}</option>
				<option value="new">{pl ? 'Nowy projekt' : 'New project'}</option>
				<option value={drives}>{pl ? 'Cztery dyski' : 'Four drives'}</option>
				<option value={upright}>{pl ? 'Cztery dyski pionowo' : 'Four upright drives'}</option>
				<option value={mixed}>{pl ? 'Dyski i przewód' : 'Mixed items'}</option>
				<option value={pliers}>{pl ? 'Szczypce' : 'Stepped pliers'}</option>
			</select>
		</div>
		{#if error && !source}<p class="mb-3" role="alert">{error}</p>{/if}
		<div class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_23rem]">
			<section class="min-w-0 lg:sticky lg:top-3">
				<div class="overflow-hidden rounded-2xl border border-zinc-800 bg-[#0c111b]">
					<div class="row px-3 pt-3">
						<button aria-pressed={!scene} onclick={() => scene = false}>2D</button>
						<button aria-pressed={scene} onclick={() => scene = true}>3D</button>
						{#if scene}
							<label><input type="checkbox" bind:checked={objects}/>{pl ? 'Przedmioty' : 'Objects'}</label>
							<label><input type="checkbox" bind:checked={paths}/>{pl ? 'Wyjmowanie' : 'Removal paths'}</label>
						{:else}
							<button onclick={rotate}>↻ 90°</button>
							<span class="text-xs text-zinc-400">{pl ? 'Przeciągnij przedmiot · kreski pokazują luz' : 'Drag to move · dashes show reserved space'}</span>
						{/if}
						<label><input type="checkbox" checked={project.bin.solidFill ?? false}
							onchange={e => edit(({p}) => p.bin.solidFill = e.currentTarget.checked)}/>
							{pl ? 'Pełny korpus' : 'Solid body'}</label>
						<strong class="ml-auto">{plan.grid.join(' × ')} U</strong>
					</div>
					<div class="h-[clamp(17rem,45vh,38rem)]">
						{#if scene}
							<Scene {preview} {plan} {objects} {paths} {conflicts}/>
						{:else}
							<Board {project} {plan} selected={current.placement.id} {conflicts}
								select={id => index = project.placements.findIndex(v => v.id === id)} {move}/>
						{/if}
					</div>
					<div class="row border-t border-zinc-800 p-3 text-xs tabular-nums">
						<strong>{plan.binSize.map(n => +n.toFixed(2)).join(' × ')} mm</strong>
						<span>{pl ? 'Z przedmiotami' : 'Loaded'} · {+plan.occupiedHeight.toFixed(1)} mm</span>
						{#if project.bin.solidFill}
							<span class="ml-auto">{pl ? 'Bryła' : 'Solid volume'} ≈ {estimate.volumeCm3.toFixed(1)} cm³</span>
						{:else}
							<span class="ml-auto">≈ {estimate.filamentGrams} g PLA · {estimate.printTimeMinutes} min</span>
						{/if}
					</div>
				</div>
				<div class="row my-3" role="status">
					{#if busy}
						<button onclick={() => { stop(); if (!preview) scene = false; }}>{pl ? 'Anuluj' : 'Cancel'} · {busy}…</button>
					{:else if scene && !preview}
						<span>{pl ? 'Widok gabarytów' : 'Bounds preview'}</span>
					{:else if plan.fit === 'fits'}
						<strong class="text-teal-300">✓ {pl ? 'Pasuje' : 'Fits'}</strong>
					{/if}
					{#if plan.grid[0]*plan.grid[1] > 256}
						<span>{pl ? 'Limit CAD w przeglądarce to 256 pól.' : 'Browser CAD limit is 256 cells.'}</span>
					{/if}
					{#if canSample(current.support.kind)}
						<button class="break-all" disabled={!ready || !!busy} onclick={() => run({ project,kind:'coupon',placement:current.placement.id })}>
							{pl ? 'Próbka STL' : 'Fit sample STL'} · {current.object.name}
						</button>
					{/if}
					<span class="ml-auto">{pl ? 'Do druku' : 'Print parts'}</span>
					{#each ['stl','step'] as kind}
						<button class="primary" disabled={!ready || !!busy} onclick={() => run({ project,kind: kind === 'step' ? 'step' : 'stl' })}>
							{kind.toUpperCase()}{project.supports.some(s => s.kind === 'insert') ? ' ZIP' : ''}
						</button>
					{/each}
				</div>
				<div class="row mb-3 rounded-xl border border-zinc-800 p-3">
					<div class="text-xs leading-relaxed text-zinc-400">
						<div class="row mb-1">
							<strong class="text-zinc-200">Bambu Studio · X2D · 0.4 mm · PLA Basic</strong>
							<select aria-label={pl ? 'Profil Bambu' : 'Bambu profile'} value={project.printer.bambuProfile ?? 'balanced'}
								onchange={e => edit(({p}) => p.printer.bambuProfile = e.currentTarget.value === 'fast' ? 'fast' : 'balanced')}>
								<option value="fast">{pl ? 'Szybki' : 'Fast'}</option>
								<option value="balanced">{pl ? 'Zrównoważony' : 'Balanced'}</option>
							</select>
						</div>
						{#if project.printer.bambuProfile === 'fast'}
							{pl ? 'Warstwa 0,24 mm · 2 obrysy · Adaptive Cubic 8% · góra/dół 4/4' :
								'0.24 mm layers · 2 walls · 8% Adaptive Cubic · 4 top / 4 bottom'}
						{:else}
							{pl ? 'Warstwa 0,2 mm · 3 obrysy · gyroid 12% · góra/dół 5/4' :
								'0.2 mm layers · 3 walls · 12% gyroid · 5 top / 4 bottom'}
						{/if}
						{#if project.bin.solidFill}
							<br/>{pl ? 'Pełny korpus wypełnia przestrzeń między gniazdami. Gęstość ustawiasz w slicerze.' :
								'Solid body fills the gaps between seats. Adjust infill density in the slicer.'}
						{/if}
						{#if project.printer.nozzle !== 0.4}
							<br/>{pl ? 'Ten profil wymaga dyszy 0,4 mm.' : 'This profile requires a 0.4 mm nozzle.'}
						{/if}
					</div>
					<button class="primary ml-auto" disabled={!ready || !!busy || project.printer.nozzle !== 0.4}
						onclick={() => run({ project, kind: '3mf' })}>
						Bambu 3MF{project.supports.some(s => s.kind === 'insert') ? ' ZIP' : ''}
					</button>
				</div>
				{#if cancelled}
					<p role="alert">{pl ? 'Zmiana projektu anulowała eksport ' + cancelled + '. Uruchom eksport ponownie.' :
						cancelled + ' export cancelled because the project changed. Export again to save the new design.'}</p>
				{/if}
				<div class="max-h-36 overflow-auto">
					{#each plan.diagnostics.slice(0,50) as d}
						<p class={d.severity === 'error' ? 'text-rose-300' : 'text-amber-300'}>
							{d.severity === 'error' ? '✕' : '⚠'} {d.instances.slice(0,3).join(', ')} · {pl ? remedies[d.code] : d.remedy}
						</p>
					{/each}
				</div>
				<div class="row my-3">
					<select disabled={busy === 'optimize'} aria-label={pl ? 'Cel' : 'Objective'} bind:value={objective} onchange={() => layouts = undefined}>
						{#each objectives as goal}<option value={goal}>{goals[goal]}</option>{/each}
					</select>
					<button disabled={!!busy} onclick={() => run({ kind: 'optimize', project, objective, locked: [...locked] })}>
						{pl ? 'Porównaj układy' : 'Rank layouts'}
					</button>
				</div>
				{#if layouts}
					{#each layouts as layout,i}
						<button class="mb-2 w-full text-left" onclick={() => commit(layout.project,index)}>
							#{i+1} · {layout.grid.join(' × ')} U · {layout.occupiedHeight.toFixed(1)} mm ·
							≈ {Math.round(layout.materialMm3/1000)} cm³ · {pl ? 'Dostęp' : 'Access'} {layout.accessMm.toFixed(1)} mm →
						</button>
					{:else}
						<p>{pl ? 'Zwiększ siatkę lub odblokuj pozycje.' : 'No layouts found. Enlarge the grid or unlock placements.'}</p>
					{/each}
				{/if}
			</section>
			<aside class="grid min-w-0 gap-3 rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
				<div class="row"><h2>{pl ? 'Przedmioty' : 'Items'} · {plan.items.length}</h2><span class="ml-auto text-zinc-400">mm</span></div>
				<div class="row max-h-40 overflow-auto">
					{#each project.placements as v,i}
						<button class="max-w-full truncate" aria-pressed={i === index} onclick={() => index = i}>
							{i+1} · {project.objects.find(o => o.id === v.object)!.name} × {v.quantity}
						</button>
					{/each}
				</div>
				<div class="row">
					<button onclick={() => add({ ...project, placements: [current.placement] })}>{pl ? 'Powiel' : 'Duplicate'}</button>
					<button disabled={project.placements.length === 1} onclick={() => edit(({p}) => {
						p.placements.splice(index,1);
						prune(p);
					},Math.max(0,index-1))}>{pl ? 'Usuń' : 'Remove'}</button>
					<label><input type="checkbox" disabled={busy === 'optimize'} value={current.placement.id} bind:group={locked} onchange={() => layouts = undefined}/>{pl ? 'Zablokuj układ' : 'Lock for ranking'}</label>
				</div>
				<Fields {current} item={plan.items.find(i => i.placement === current.placement.id)!}
					{edit} sketch={() => open('edit')} savePrinter={() => library.open('printer')}/>
			</aside>
		</div>
	</div>
	<Library bind:this={library} {project} selected={index} use={(kind,entry) => {
		if (kind === 'object') add(entry);
		else if (kind === 'printer') edit(({p}) => p.printer = entry.printer);
		else commit(entry);
	}}/>
	<dialog bind:this={modal} onclose={() => source = undefined} class="m-auto w-[min(96vw,70rem)] rounded-2xl bg-zinc-900 p-4 text-zinc-100 backdrop:bg-black/70">
		<div class="row mb-3">
			<h2 class="mr-auto">{pl ? 'Obrys przedmiotu' : 'Object outline'} · mm</h2>
			<button onclick={() => modal.close()}>{pl ? 'Zamknij' : 'Close'}</button>
		</div>
		{#if source === 'cad'}
			<CadImport useProfile={outline}/>
		{:else if source}
			<label class="mb-3 max-w-48">{pl ? 'Grubość' : 'Thickness'}<input type="number" step="any" bind:value={height}/></label>
			{#if source === 'photo'}
				<Capture bind:result={rings}/>
				<button class="primary mt-3" disabled={!rings} onclick={() => rings && outline(pl ? 'Obrys' : 'Outline',rings,height)}>
					{pl ? 'Dodaj obrys' : 'Add outline'}
				</button>
			{:else}
				<Sketch initial={source === 'edit' && current.shape.kind === 'polygon' ? current.shape.rings : []}
					apply={r => outline(pl ? 'Szkic' : 'Sketch',r,height)}/>
			{/if}
		{/if}
		{#if error}<p role="alert">{error}</p>{/if}
	</dialog>
</main>

<style>
	main :global(.row) { display:flex; flex-wrap:wrap; align-items:center; gap:.55rem; }
	main :global(.numbers) { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); gap:.5rem; }
	main :global(label),main :global(legend) { display:grid; gap:.25rem; min-width:0; color:#c8ced9; font-size:.8rem; }
	main :global(label:has(input[type=checkbox])) { display:flex; align-items:center; gap:.4rem; }
	main :global(input[type=checkbox]) { accent-color:#2dd4bf; width:1rem; height:1rem; }
	main :global(input:not([type=checkbox],[type=file])),main :global(select),main :global(button) {
		border:1px solid #3c414e; background:#242933; color:#f4f4f5; border-radius:.55rem;
		padding:.54rem .7rem; font-size:.85rem; max-width:100%; min-width:0; min-height:2.5rem;
	}
	main :global(input:not([type=checkbox],[type=file])) { width:100%; background:#11151e; }
	main :global(button:enabled),main :global(select),main :global(summary) { cursor:pointer; }
	main :global(button:enabled:hover) { filter:brightness(1.3); }
	main :global(button:disabled) { opacity:.45; }
	main :global(button.primary) { background:#44d9b8; color:#06231d; font-weight:650; border-color:transparent; }
	main :global(button[aria-pressed=true]) { background:#153d39; border-color:#38b69c; color:#9af7df; }
	main :global(h2) { font-size:1rem; font-weight:600; }
	main :global(summary) { padding:.65rem 0; font-weight:550; }
	main :global(details) { border-top:1px solid #363640; min-width:0; }
	main :global(details > :not(summary)) { margin-top:.6rem; }
	main :global([role=alert]) { color:#fcd34d; overflow-wrap:anywhere; }
</style>
