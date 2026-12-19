<script lang="ts">
	import { language } from '$lib/i18n';
	import type { OrganizerPlan } from '$lib/organizer/plan';
	import type { Point, Project } from '$lib/organizer/project';
	import { transformPoint } from '$lib/organizer/bounds';
	import { pathData } from '$lib/cad/profiles/profile';
	import { GRID_UNIT } from '$lib/cad/gridfinity-spec';

	let { project, plan, selected, conflicts, select, move }: {
		project: Project; plan: OrganizerPlan; selected: string; conflicts: Set<string>;
		select: (id: string) => void; move: (id: string, delta: Point) => void
	} = $props();
	const pl = $derived($language === 'pl');
	const [w,d] = $derived(plan.binSize);
	const halfX = $derived(Math.max(w/2, ...plan.items.map(i => Math.abs(i.position[0])+i.size[0]/2)) + 8);
	const halfY = $derived(Math.max(d/2, ...plan.items.map(i => Math.abs(i.position[1])+i.size[1]/2)) + 8);
	const unit = $derived(Math.max(halfX,halfY)/23);
	let board: SVGSVGElement;
	let drag = $state<{ id: string; start: Point; delta: Point; pointer: number }>();

	function cursor(e: PointerEvent): Point {
		const p = new DOMPoint(e.clientX,e.clientY).matrixTransform(board.getScreenCTM()!.inverse());
		return [p.x,-p.y];
	}
	function start(e: PointerEvent, id: string) {
		if (drag || e.button !== 0) return;
		select(id);
		board.setPointerCapture(e.pointerId);
		drag = { id, start: cursor(e), delta: [0,0], pointer: e.pointerId };
	}
	function update(e: PointerEvent) {
		if (!drag || drag.pointer !== e.pointerId) return;
		const [x,y] = cursor(e);
		drag.delta = [Math.round((x-drag.start[0])*10)/10,Math.round((y-drag.start[1])*10)/10];
	}
	function finish(e: PointerEvent) {
		if (!drag || drag.pointer !== e.pointerId) return;
		update(e);
		if (drag.delta.some(Boolean)) move(drag.id,drag.delta);
		drag = undefined;
	}
</script>

<svg bind:this={board} class="h-full w-full touch-none select-none" role="application"
	aria-label={pl ? 'Plan organizera' : 'Organizer plan'} viewBox="{-halfX} {-halfY} {2*halfX} {2*halfY}"
	onpointermove={update} onpointerup={finish} onpointercancel={() => drag = undefined}>
	<defs>
		<pattern id="cells" x={-w/2} y={-d/2} width={GRID_UNIT} height={GRID_UNIT} patternUnits="userSpaceOnUse">
			<rect width={GRID_UNIT} height={GRID_UNIT} fill="#172030" stroke="#32425c" stroke-width=".45"/>
		</pattern>
	</defs>
	<rect x={-w/2} y={-d/2} width={w} height={d} rx="3.75" fill="url(#cells)" stroke="#8195b5" stroke-width=".6"/>
	{#each plan.items as item, i (item.id)}
		{const v = $derived(project.placements.find(v => v.id === item.placement)!)}
		{const shape = $derived(project.profiles.find(s => s.id === item.profile)!)}
		{const color = $derived(conflicts.has(item.id) ? '#fb806b' : selected === v.id ? '#51ebc2' : '#80aeff')}
		{const [dx,dy] = $derived(drag?.id === v.id ? drag.delta : [0,0])}
		{const { min, max } = $derived(item.envelope)}
		<g transform="translate({dx} {-dy})" role="button" tabindex="0" aria-label={project.objects.find(o => o.id === item.object)!.name + ' ' + (i+1)}
			class="cursor-move" onpointerdown={e => start(e,v.id)}
			onkeydown={e => { if (e.key === 'Enter' || e.key === ' ') select(v.id); }}>
			<rect x={min[0]} y={-max[1]} width={max[0]-min[0]} height={max[1]-min[1]}
				fill="transparent" stroke={color} stroke-dasharray="1 1" stroke-width=".35"/>
			<g fill={color} fill-opacity=".4" stroke={color} stroke-width=".65">
				{#if shape.kind === 'polygon' && v.pose.kind === 'flat'}
					<path fill-rule="evenodd" transform="scale(1 -1)" d={pathData(shape.rings.map(r => r.map(([x,y]) => {
						const [a,b] = transformPoint(item.transform,[x,y,0]);
						return [a,b];
					})))}/>
				{:else if v.pose.kind === 'flat' && ('depth' in shape || shape.kind === 'circle')}
					{const width = $derived('width' in shape ? shape.width : shape.radius*2)}
					{const depth = $derived('depth' in shape ? shape.depth : shape.radius*2)}
					<g transform="translate({item.position[0]} {-item.position[1]}) rotate({-v.rotation})">
						{#if shape.kind === 'ellipse' || shape.kind === 'circle'}
							<ellipse rx={width/2} ry={depth/2}/>
						{:else}
							<rect x={-width/2} y={-depth/2} {width} height={depth} rx={shape.kind === 'roundedRectangle' ? shape.radius : 0}/>
						{/if}
					</g>
				{:else}
					<rect x={item.bounds.min[0]} y={-item.bounds.max[1]} width={item.size[0]} height={item.size[1]}/>
				{/if}
			</g>
			{#each item.keepOuts as k}
				<rect x={k.bounds.min[0]} y={-k.bounds.max[1]} width={k.bounds.max[0]-k.bounds.min[0]} height={k.bounds.max[1]-k.bounds.min[1]} fill="#fbbf24" opacity=".8"/>
			{/each}
			<text x={item.position[0]} y={-item.position[1]} text-anchor="middle" dominant-baseline="central"
				font-size={unit*1.35} font-weight="600" fill="white">{project.placements.indexOf(v)+1}{v.quantity > 1 ? '·'+(item.copy+1) : ''}</text>
		</g>
	{/each}
</svg>
