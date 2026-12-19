<script lang="ts">
	import { onMount } from 'svelte';
	import { language } from '$lib/i18n';
	import { itemProject, starter } from '$lib/organizer/editor';
	import { parseProject, type Project } from '$lib/organizer/project';

	type Kind = 'object'|'printer'|'project';
	type Entry = { key: string; kind: Kind; name: string };
	let { project, selected, use }: {
		project: Project; selected: number; use: (kind: Kind, entry: Project) => void
	} = $props();
	const pl = $derived($language === 'pl');
	const prefix = 'gridfinity-library-v1/';
	let entries = $state<Entry[]>([]);
	let name = $state('');
	let error = $state(false);
	let kind = $state<Kind>('object');
	let dialog: HTMLDialogElement;
	const labels = $derived({
		object: pl ? 'Przedmiot' : 'Object', printer: pl ? 'Drukarka' : 'Printer', project: pl ? 'Projekt' : 'Project'
	});
	function read() {
		try {
			entries = Object.keys(localStorage).filter(key => key.startsWith(prefix)).map(key => {
				const [category,...rest] = key.slice(prefix.length).split('/');
				return { key, kind: category as Kind, name: rest.join('/') };
			}).filter(e => Object.hasOwn(labels,e.kind));
		} catch { error = true; }
	}
	onMount(read);
	export function open(type: Kind) {
		kind = type;
		error = false;
		read();
		name = type === 'printer' ? project.printer.bed.join(' × ') : itemProject(project,selected).objects[0]!.name;
		dialog.showModal();
	}
	function save() {
		try {
			const entry = kind === 'project' ? project : kind === 'object' ? itemProject(project,selected)
				: { ...starter('Profile'), printer: project.printer };
			localStorage.setItem(prefix + kind + '/' + name.trim(), JSON.stringify(entry));
			error = false;
			read();
		} catch { error = true; }
	}
	function load(entry: Entry, remove = false) {
		try {
			if (remove) {
				localStorage.removeItem(entry.key);
				read();
			} else {
				use(entry.kind,parseProject(localStorage.getItem(entry.key) ?? ''));
				dialog.close();
			}
		} catch { error = true; }
	}
</script>

<dialog bind:this={dialog} class="m-auto w-[min(94vw,34rem)] rounded-2xl bg-zinc-900 p-5 text-zinc-100 backdrop:bg-black/70">
	<div class="row"><h2 class="mr-auto">{pl ? 'Biblioteka lokalna' : 'Local library'}</h2>
		<button onclick={() => dialog.close()}>{pl ? 'Zamknij' : 'Close'}</button>
	</div>
	<p class="my-4">{pl ? 'Dane pozostają w tej przeglądarce.' : 'Saved only in this browser.'}</p>
	<div class="numbers">
		<label>{pl ? 'Typ' : 'Type'}<select bind:value={kind}>
			{#each Object.entries(labels) as [key,title]}<option value={key}>{title}</option>{/each}
		</select></label>
		<label>{pl ? 'Nazwa wpisu' : 'Entry name'}<input maxlength="128" bind:value={name}/></label>
	</div>
	<button class="primary my-3" disabled={!name.trim()} onclick={save}>
		{entries.some(e => e.kind === kind && e.name === name.trim()) ? (pl ? 'Nadpisz' : 'Overwrite') : (pl ? 'Zapisz' : 'Save')}
	</button>
	{#if error}<p role="alert">{pl ? 'Sprawdź dane i dostęp do pamięci.' : 'Check saved data and browser storage access.'}</p>{/if}
	{#each entries as entry}
		<div class="row border-t border-zinc-700 py-2">
			<span class="mr-auto break-all">{labels[entry.kind]} · {entry.name}</span>
			<button onclick={() => load(entry)}>{entry.kind === 'object' ? (pl ? 'Dodaj' : 'Add') : (pl ? 'Wczytaj' : 'Load')}</button>
			<button onclick={() => load(entry,true)}>{pl ? 'Usuń' : 'Delete'}</button>
		</div>
	{/each}
</dialog>
