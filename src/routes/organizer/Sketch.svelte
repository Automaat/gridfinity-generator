<script lang="ts">
	import { language } from '$lib/i18n';
	import type { Point } from '$lib/organizer/project';
	import { pathData } from '$lib/cad/profiles/profile';
	import { bounds } from '$lib/profile/profile';

	let { initial, apply }: { initial: Point[][]; apply: (rings: Point[][]) => void } = $props();
	const pl = $derived($language === 'pl');
	function seed() { return structuredClone(initial); }
	let rings = $state(seed());
	const frame = $derived(initial.length ? bounds(initial) : { x: -45, y: -30, width: 90, height: 60 });
	const u = $derived(Math.max(frame.width,frame.height)/45);
	let board: SVGSVGElement;
	let free = $state(!seed().length);
	let ring = $state(0);
	let active = $state<{ index: number; curve: boolean; pointer: number }>();
	let control = $state<Point>();
	const points = $derived(rings[ring] ?? []);
	const outline = $derived.by(() => {
		if (!control || !active?.curve) return points;
		const i = active.index;
		const a = points[i]!, b = points[(i+1)%points.length]!;
		const c = control;
		const arc = Array.from({length: 11}, (_,j): Point => {
			const t = (j+1)/12;
			const at = (axis: 0|1) => (1-t)**2*a[axis]+2*(1-t)*t*c[axis]+t*t*b[axis];
			return [at(0),at(1)];
		});
		return [...points.slice(0,i+1), ...arc, ...points.slice(i+1)];
	});

	function local(e: PointerEvent): Point {
		const p = new DOMPoint(e.clientX,e.clientY).matrixTransform(board.getScreenCTM()!.inverse());
		return [p.x,-p.y];
	}
	function begin(e: PointerEvent, index: number, curve = false) {
		if (active) return;
		board.setPointerCapture(e.pointerId);
		if (free) { rings = [[local(e)]]; ring = 0; }
		active = { index, curve, pointer: e.pointerId };
	}
	function move(e: PointerEvent) {
		if (!active || active.pointer !== e.pointerId) return;
		const p = local(e);
		if (free) {
			const last = points.at(-1)!;
			if (Math.hypot(p[0]-last[0],p[1]-last[1]) > u/2 && points.length < 2048) points.push(p);
		} else if (active.curve) control = p;
		else points[active.index] = p;
	}
	function finish() {
		if (control) rings[ring] = outline;
		control = active = undefined;
		if (points.length >= 3) free = false;
	}
</script>

<p>{pl ? 'Rysuj obrys. Przesuń wierzchołek lub przeciągnij żółty punkt, by wygiąć krawędź.' : 'Draw a closed outline. Drag a vertex to move it or a yellow midpoint to bend an edge.'}</p>
<svg bind:this={board} role="application" aria-label={pl ? 'Szkic' : 'Sketch'} class="h-80 w-full touch-none rounded-lg bg-zinc-950"
	viewBox="{frame.x-6*u} {-frame.y-frame.height-6*u} {frame.width+12*u} {frame.height+12*u}"
	onpointerdown={e => { if (free) begin(e,0); }} onpointermove={move} onpointerup={finish} onpointercancel={finish}>
	<g transform="scale(1 -1)">
		<path d={pathData(rings.map((r,i) => i === ring ? outline : r))} fill-rule="evenodd" fill="#184765" stroke="#88caef" stroke-width={u*.2}/>
		{#if !free}
			{#each points as [x,y],i}
				{const next = $derived(points[(i+1)%points.length]!)}
				<circle cx={x} cy={y} r={u*.65} fill="#60a5fa" role="presentation" onpointerdown={e => begin(e,i)}/>
				<circle cx={(x+next[0])/2} cy={(y+next[1])/2} r={u*.5} fill="#facc15" role="presentation" onpointerdown={e => begin(e,i,true)}/>
			{/each}
		{/if}
	</g>
</svg>
<div class="row">
	<button onclick={() => { free = true; rings = []; ring = 0; }}>{pl ? 'Od nowa' : 'Redraw'}</button>
	{#if rings.length > 1}
		<select aria-label={pl ? 'Kontur' : 'Contour'} bind:value={ring}>
			{#each rings as _,i}<option value={i}>{i+1}</option>{/each}
		</select>
	{/if}
	<button class="primary" disabled={free || !!active} onclick={() => apply($state.snapshot(rings))}>{pl ? 'Zastosuj obrys' : 'Apply outline'}</button>
</div>
