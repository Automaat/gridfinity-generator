<script lang="ts">
	import { language } from '$lib/i18n';
	import type { Placement, Support } from '$lib/organizer/project';
	import type { Selection } from '$lib/organizer/editor';
	import { designedOpening, perSide } from '$lib/organizer/fit';
	import type { PlannedItem } from '$lib/organizer/plan';


	let { current, item, edit, sketch, savePrinter }: {
		current: Selection; item: PlannedItem; edit: (change: (v: Selection) => void) => void;
		sketch: () => void; savePrinter: () => void
	} = $props();
	const pl = $derived($language === 'pl');
	const { p, object, placement, support, shape } = $derived(current);
	const axes = ['x','y'] as const;
	const corrections = $derived(axes.map(axis => {
		const value = p.printer.compensation?.[axis];
		const designed = designedOpening(item, shape, support.kind, axis === 'x' ? 0 : 1);
		return { axis, label: axis.toUpperCase(), value, designed, reading: typeof value === 'object' ? value : undefined };
	}));
	function correct(axis: typeof axes[number], value: number | { designed: number; measured: number }) {
		edit(({p: draft}) => { (draft.printer.compensation ??= {})[axis] = value; });
	}
	const poses = $derived({
		flat: pl ? 'Płasko' : 'Flat', 'long-edge': pl ? 'Długa krawędź' : 'Long edge',
		'short-edge': pl ? 'Krótka krawędź' : 'Short edge', tilted: pl ? 'Pod kątem' : 'Tilted'
	});
	const seats = $derived({
		pocket: pl ? 'Kieszeń' : 'Pocket', rack: pl ? 'Stojak' : 'Rack',
		stepped: pl ? 'Schodkowe' : 'Stepped', cradle: pl ? 'Kołyska' : 'Cradle',
		'v-groove': pl ? 'Rowek V' : 'V-groove', contour: pl ? 'Obrys' : 'Contour',
		insert: pl ? 'Wkład' : 'Insert', points: pl ? 'Punkty podparcia' : 'Contact points'
	});
	function pose(kind: Placement['pose']['kind']) {
		edit(({ placement: v }) => { v.pose = kind === 'tilted' ? { kind, axis: 'x', degrees: 30 } : { kind }; });
	}
	function seat(kind: Support['kind']) {
		edit(({ p: draft, support: s, object: o }) => {
			const x = o.size[0]/4, y = o.size[1]/4;
			draft.supports[draft.supports.indexOf(s)] = kind === 'points'
				? { kind, id: s.id, points: [[-x,-y,0],[x,-y,0],[0,y,0]] } : { kind, id: s.id };
		});
	}
	function numeric(input: HTMLInputElement, value: number, set: (value: number) => void) {
		const n = input.valueAsNumber;
		input.value = String(value);
		if (Number.isFinite(n)) set(n);
	}
	function resize({ object: o, shape: s }: Selection, i: number, n: number) {
		const scale = n/o.size[i]!;
		o.size[i] = n;
		if (i === 2) return;
		if ('depth' in s) {
			if (i === 0) s.width = n;
			else s.depth = n;
		} else if (s.kind === 'polygon') {
			for (const ring of s.rings) for (const point of ring) point[i] = point[i]! * scale;
		}
	}

</script>

{#snippet field(title: string, value: number, set: (n: number) => void)}
	<label>{title}<input type="number" step="any" {value} onchange={e => numeric(e.currentTarget,value,set)}/></label>
{/snippet}
{#snippet vector(title: string, values: number[], set: (s: Selection,i: number,n: number) => void)}
	<fieldset><legend>{title}</legend>
		<div class="numbers">
			{#each values as value,i}
				<label>{'XYZ'[i]}<input aria-label={title+' '+'XYZ'[i]} type="number" step="any" {value}
					onchange={e => numeric(e.currentTarget,value,n => edit(s => set(s,i,n)))}/></label>
			{/each}
		</div>
	</fieldset>
{/snippet}

<label>{pl ? 'Nazwa' : 'Name'}<input value={object.name} maxlength="128" onchange={e => {
	const name = e.currentTarget.value.trim();
	e.currentTarget.value = object.name;
	if (name) edit(s => { s.object.name = name; });
}}/></label>
{#if 'depth' in shape || shape.kind === 'polygon'}
	{@render vector(pl ? 'Wymiary' : 'Dimensions', object.size, resize)}
	{#if shape.kind === 'roundedRectangle'}
		{@render field(pl ? 'Promień' : 'Radius',shape.radius,n => edit(s => { if (s.shape.kind === 'roundedRectangle') s.shape.radius = n; }))}
	{/if}
	{#if shape.kind === 'polygon'}
		<button onclick={sketch}>{pl ? 'Edytuj krzywe' : 'Edit curves'}</button>
	{:else}
		<label>{pl ? 'Kształt' : 'Shape'}
			<select value={shape.kind} onchange={e => {
				const kind = e.currentTarget.value as 'ellipse'|'rectangle'|'roundedRectangle';
				edit(({ p, shape, object }) => {
					const [width,depth] = object.size;
					const base = { id: shape.id, width, depth };
					p.profiles[p.profiles.indexOf(shape)] = kind === 'roundedRectangle'
						? { ...base, kind, radius: Math.min(width,depth)/6 } : { ...base, kind };
				});
			}}>
				<option value="rectangle">{pl ? 'Prostokąt' : 'Rectangle'}</option>
				<option value="roundedRectangle">{pl ? 'Zaokrąglony' : 'Rounded rectangle'}</option>
				<option value="ellipse">{pl ? 'Elipsa' : 'Ellipse'}</option>
			</select>
		</label>
	{/if}
{:else}
	<p>{object.size.join(' × ')} mm · {shape.kind}</p>
	{#if 'sections' in shape}
		{#each shape.sections as section,i}
			{@render field(section.profile+' · Z', section.z, n => edit(({shape: s,object: o}) => {
				if ('sections' in s) { s.sections[i]!.z = n; o.size[2] = s.sections.at(-1)!.z; }
			}))}
		{/each}
	{/if}
{/if}
<div class="numbers">
	<label>{pl ? 'Pozycja' : 'Pose'}
		<select value={placement.pose.kind} onchange={e => pose(e.currentTarget.value as Placement['pose']['kind'])}>
			{#each Object.entries(poses) as [key,title]}<option value={key}>{title}</option>{/each}
		</select>
	</label>
	<label>{pl ? 'Podparcie' : 'Support'}
		<select value={support.kind} onchange={e => seat(e.currentTarget.value as Support['kind'])}>
			{#each Object.entries(seats) as [key,title]}<option value={key}>{title}</option>{/each}
		</select>
	</label>
</div>
{#if placement.pose.kind === 'tilted'}
	<div class="numbers">
		<label>{pl ? 'Oś' : 'Axis'}
			<select value={placement.pose.axis} onchange={e => {
				const axis = e.currentTarget.value as 'x'|'y';
				edit(({placement:v}) => { if (v.pose.kind === 'tilted') v.pose.axis = axis; });
			}}><option value="x">X</option><option value="y">Y</option></select>
		</label>
		{@render field(pl ? 'Nachylenie °' : 'Tilt °', placement.pose.degrees,n => edit(({placement:v}) => { if (v.pose.kind === 'tilted') v.pose.degrees = n; }))}
	</div>
{/if}
<div class="numbers">
	{@render field(pl ? 'Głębokość' : 'Pocket depth', placement.pocketDepth, n => edit(s => s.placement.pocketDepth = n))}
	{@render field(pl ? 'Obrót °' : 'Rotation °', placement.rotation, n => edit(s => s.placement.rotation = n))}
	{@render field(pl ? 'Liczba' : 'Quantity', placement.quantity,n => edit(({placement:v}) => {
		v.quantity = n;
		if (n > 1) v.step ??= [0,object.size[1]+6];
	}))}
</div>
{#if support.kind === 'points'}
	{#each support.points as point,j}
		{@render vector((pl ? 'Styk ' : 'Contact ')+(j+1),point,({support:s},i,n) => { if (s.kind === 'points') s.points[j]![i] = n; })}
		<button disabled={support.points.length === 1} onclick={() => edit(({support:s}) => { if (s.kind === 'points') s.points.splice(j,1); })}>{pl ? 'Usuń styk' : 'Remove contact'}</button>
	{/each}
	<button onclick={() => edit(({support:s}) => { if (s.kind === 'points') s.points.push([0,0,0]); })}>{pl ? 'Dodaj styk' : 'Add contact'}</button>
{:else if support.kind === 'pocket' || support.kind === 'stepped'}
	{@render field(pl ? 'Wycięcie na palec (R)' : 'Finger relief (R)', support.fingerRadius ?? 0, n => edit(({support:s}) => {
		if (s.kind === 'pocket' || s.kind === 'stepped') {
			if (n === 0) delete s.fingerRadius;
			else s.fingerRadius = n;
		}
	}))}
{/if}
{@render vector(pl ? 'Środek' : 'Position',placement.position,(s,i,n) => s.placement.position[i] = n)}
{#if placement.quantity > 1}
	{@render vector(pl ? 'Rozstaw' : 'Pattern step',placement.step!, (s,i,n) => s.placement.step![i] = n)}
{/if}
<details>
	<summary>{pl ? 'Luzy i chwyt' : 'Clearance and grip'}</summary>
	{@render vector(pl ? 'Luz' : 'Clearance',placement.clearance,(s,i,n) => s.placement.clearance[i] = n)}
	{@render vector(pl ? 'Chwyt' : 'Grip',placement.grip,(s,i,n) => s.placement.grip[i] = n)}
	{@render vector(pl ? 'Kierunek wkładania' : 'Insertion direction',placement.insertion,(s,i,n) => s.placement.insertion[i] = n)}
</details>
<details>
	<summary>{pl ? 'Strefy chronione' : 'Protected regions'} · {object.keepOuts?.length ?? 0}</summary>
	{#each object.keepOuts ?? [] as k,j}
		<label>{pl ? 'Strefa' : 'Region'}<input value={k.name} maxlength="128" onchange={e => {
			const name = e.currentTarget.value.trim();
			e.currentTarget.value = k.name;
			if (name) edit(s => s.object.keepOuts![j]!.name = name);
		}}/></label>
		{@render vector(pl ? 'Środek strefy' : 'Region centre', k.center,(s,i,n) => s.object.keepOuts![j]!.center[i] = n)}
		{@render vector(pl ? 'Rozmiar strefy' : 'Region size', k.size,(s,i,n) => s.object.keepOuts![j]!.size[i] = n)}
		<button onclick={() => edit(s => s.object.keepOuts!.splice(j,1))}>{pl ? 'Usuń strefę' : 'Remove region'}</button>
	{/each}
	<button onclick={() => edit(s => (s.object.keepOuts ??= []).push({name: 'USB',center:[0,0,3],size:[8,12,6]}))}>{pl ? 'Dodaj strefę' : 'Add region'}</button>
</details>
<details>
	<summary>{pl ? 'Pojemnik i szuflada' : 'Bin and drawer'}</summary>
	<label><input type="checkbox" checked={p.bin.grid === 'auto'} onchange={() => edit(({p}) => p.bin.grid = p.bin.grid === 'auto' ? [3,2] : 'auto')}/>
		{pl ? 'Automatyczna siatka' : 'Automatic grid'}</label>
	{#if p.bin.grid !== 'auto'}
		{@render vector(pl ? 'Siatka' : 'Grid',p.bin.grid,({p},i,n) => { if (p.bin.grid !== 'auto') p.bin.grid[i] = n; })}
	{/if}
	<div class="numbers">
		{@render field(pl ? 'Wysokość U' : 'Height U',p.bin.heightUnits,n => edit(s => s.p.bin.heightUnits = n))}
		{@render field(pl ? 'Ściana' : 'Wall',p.bin.wall,n => edit(s => s.p.bin.wall = n))}
		{@render field(pl ? 'Dno' : 'Floor',p.bin.floor,n => edit(s => s.p.bin.floor = n))}
	</div>
	<label><input type="checkbox" checked={p.bin.lip} onchange={() => edit(s => s.p.bin.lip = !p.bin.lip)}/>{pl ? 'Rant' : 'Stacking lip'}</label>
	<label><input type="checkbox" checked={!!p.drawer} onchange={() => edit(({p}) => { if (p.drawer) delete p.drawer; else p.drawer = [350,420,105]; })}/>
		{pl ? 'Ogranicz do szuflady' : 'Constrain to drawer'}</label>
	{#if p.drawer}{@render vector(pl ? 'Szuflada' : 'Drawer',p.drawer,(s,i,n) => s.p.drawer![i] = n)}{/if}
</details>
<details>
	<summary>{pl ? 'Drukarka' : 'Printer'}</summary>
	{@render vector(pl ? 'Obszar druku' : 'Print volume',p.printer.bed,(s,i,n) => s.p.printer.bed[i] = n)}
	<div class="numbers">
		{@render field(pl ? 'Dysza' : 'Nozzle',p.printer.nozzle,n => edit(s => s.p.printer.nozzle = n))}
		{@render field(pl ? 'Min. ściana' : 'Minimum wall',p.printer.minWall,n => edit(s => s.p.printer.minWall = n))}
	</div>
	<p>{pl ? 'Korekta na stronę (mm) zmienia luz wokół przedmiotów. Luz między wkładem a pojemnikiem pozostaje stały. Porównaj otwór w modelu i na wydruku.'
		: 'Correction per side (mm) adjusts object clearance. The insert-to-bin gap stays fixed. Compare the designed and printed opening.'}</p>
	{#each corrections as {axis,label,value,designed,reading}}
		{@render field((pl ? 'Korekta na stronę ' : 'Correction per side ')+label, +perSide(value).toFixed(6), n => correct(axis,n))}
		{#if reading}
			<p>{pl ? 'Ostatni pomiar' : 'Last reading'} {label} · {reading.designed} → {reading.measured} mm</p>
		{/if}
		{#key item}
			<form onsubmit={e => {
				e.preventDefault();
				const data = new FormData(e.currentTarget);
				correct(axis,{ designed: Number(data.get('designed')), measured: Number(data.get('measured')) });
			}}>
				<div class="numbers">
					<label>{pl ? 'Model' : 'Designed'} {label}
						<input type="number" name="designed" required step="any" min="0.001" max="10000" value={designed}/></label>
					<label>{pl ? 'Wydruk' : 'Measured'} {label}
						<input type="number" name="measured" required step="any" min="0.001" max="10000"/></label>
				</div>
				<button type="submit">{pl ? 'Zastosuj pomiar' : 'Apply measurement'} {label}</button>
			</form>
		{/key}
	{/each}
	<button onclick={savePrinter}>{pl ? 'Zapisz profil drukarki' : 'Save printer profile'}</button>
</details>
