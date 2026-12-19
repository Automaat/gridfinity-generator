<script lang="ts">
	import { language } from '$lib/i18n';
	import Capture from './Capture.svelte';
	import { download } from '$lib/profile/files';
	import { svg, type Ring } from '$lib/profile/profile';

	const pl = $derived($language === 'pl');
	let side = $state(false);
	let thicknessInput = $state<number | null>();
	const thickness = $derived(thicknessInput ?? undefined);
	let topRings = $state<Ring[]>();
	let sideRings = $state<Ring[]>();
	const current = $derived(side ? sideRings : topRings);
	const valid = $derived(thickness === undefined || (Number.isFinite(thickness) && thickness > 0));
</script>

<svelte:head>
	<title>{pl ? 'Obrys przedmiotu' : 'Profile capture'} · Gridfinity</title>
</svelte:head>

<main class="min-h-screen bg-zinc-950 text-sm text-zinc-100">
	<header class="border-b border-zinc-800 bg-zinc-900">
		<div class="mx-auto flex max-w-6xl items-center justify-between p-4">
			<a href="/" class="text-blue-400">← Gridfinity</a>
			<select bind:value={$language} aria-label={pl ? 'Język' : 'Language'} class="rounded-md bg-zinc-800 p-2">
				<option value="en">English</option>
				<option value="pl">Polski</option>
			</select>
		</div>
	</header>
	<div class="mx-auto max-w-6xl p-4 md:py-8">
		<div class="mb-6 flex flex-wrap items-end justify-between gap-4">
			<div>
				<h1 class="mb-2 text-2xl font-semibold">{pl ? 'Obrys przedmiotu' : 'Profile capture'}</h1>
				<p class="text-zinc-400">{pl ? 'Pliki pozostają na tym urządzeniu.' : 'Your files stay on this device.'}</p>
			</div>
			<div class="flex rounded-lg border border-zinc-800 bg-zinc-900 p-1">
				<button aria-pressed={!side} onclick={() => side = false}>{pl ? 'Z góry' : 'Top view'}</button>
				<button aria-pressed={side} onclick={() => side = true}>{pl ? 'Z boku (opcjonalnie)' : 'Side view (optional)'}</button>
			</div>
		</div>
		<div hidden={side}><Capture bind:result={topRings} /></div>
		<div hidden={!side}><Capture bind:result={sideRings} /></div>
		<footer class="mt-4 flex flex-wrap items-end gap-3 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
			<label class="mr-auto grid gap-2">{pl ? 'Grubość (mm)' : 'Thickness (mm)'}
				<input class="w-40 rounded-md bg-zinc-950 p-2.5" type="number" step="any" min="0.001" bind:value={thicknessInput} placeholder={pl ? 'Opcjonalnie' : 'Optional'}/>
			</label>
			<button class="border border-zinc-700" disabled={!valid || !topRings} onclick={() =>
				download('profiles.json', 'application/json', JSON.stringify({ units: 'mm', rings: topRings, side: sideRings, thickness }))}>
				{pl ? 'Pobierz profile' : 'Save profiles'} · JSON
			</button>
			<button class="bg-blue-600" disabled={!valid || !current} onclick={() => {
				if (current) download(side ? 'side.svg' : 'top.svg', 'image/svg+xml', svg(current, thickness));
			}}>{pl ? 'Pobierz obrys' : 'Download outline'} · SVG</button>
		</footer>
		{#if !valid}<p role="alert">{pl ? 'Podaj dodatnią grubość.' : 'Enter a positive thickness.'}</p>{/if}
	</div>
</main>

<style>
	button { padding: .65rem 1rem; border-radius: .45rem; font-weight: 500; cursor: pointer; }
	button[aria-pressed=true] { background: #3f3f46; }
	button:disabled { opacity: .45; cursor: not-allowed; }
	button:enabled:hover { filter: brightness(1.2); }
</style>
