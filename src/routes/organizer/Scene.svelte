<script lang="ts">
	import { onMount } from 'svelte';
	import {
		Scene, PerspectiveCamera, WebGLRenderer, HemisphereLight, DirectionalLight, Group,
		BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial, BoxGeometry, Vector3, ArrowHelper, Line
	} from 'three';
	import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
	import type { Preview } from '$lib/organizer/worker';
	import type { OrganizerPlan } from '$lib/organizer/plan';
	import type { BinMesh } from '$lib/cad/mesh-util';

	let { preview, plan, objects, paths, conflicts }: {
		preview?: Preview | undefined; plan: OrganizerPlan; objects: boolean; paths: boolean; conflicts: Set<string>
	} = $props();
	let canvas: HTMLCanvasElement;
	let render = $state<() => void>();
	const scene = new Scene();
	const camera = new PerspectiveCamera(38, 1, 0.1, 100000);
	camera.up.set(0,0,1);

	onMount(() => {
		const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
		renderer.setPixelRatio(Math.min(2, devicePixelRatio));
		const light = new DirectionalLight(0xfffaff, 2.2);
		light.position.set(-1,-2,4);
		scene.add(light, new HemisphereLight(0xffffff,0x8292bb,1.9));
		const controls = new OrbitControls(camera, canvas);
		const draw = () => renderer.render(scene, camera);
		render = draw;
		controls.addEventListener('change', draw);
		const observer = new ResizeObserver(() => {
			const w = canvas.clientWidth, h = canvas.clientHeight;
			if (!w || !h) return;
			camera.aspect = w / h;
			camera.updateProjectionMatrix();
			renderer.setSize(w,h,false);
			draw();
		});
		observer.observe(canvas);
		return () => { observer.disconnect(); controls.dispose(); renderer.dispose(); };
	});

	$effect(() => {
		const [w,d,h] = plan.binSize;
		const size = Math.max(w,d,plan.occupiedHeight);
		camera.position.set(size * 1.25, -size * 1.65, size * 1.45);
		camera.lookAt(0,0,0);
		const group = new Group();
		function add(mesh: BinMesh, color: number) {
			const g = new BufferGeometry();
			g.setAttribute('position', new BufferAttribute(mesh.vertices,3));
			g.setAttribute('normal', new BufferAttribute(mesh.normals,3));
			g.setIndex(new BufferAttribute(mesh.triangles,1));
			group.add(new Mesh(g, new MeshStandardMaterial({ color })));
		}
		function box(x: number, y: number, z: number, dims: number[], color: number) {
			const mesh = new Mesh(new BoxGeometry(...dims), new MeshStandardMaterial({ color, transparent: true, opacity: .46 }));
			mesh.position.set(x,y,z);
			group.add(mesh);
		}
		if (preview) {
			add(preview.bin, 0x779cd4);
			for (const insert of preview.inserts) add(insert.mesh, 0xb8c9fb);
		} else box(0,0,h/2,[w,d,h],0x526387);
		for (const item of plan.items) {
			const [x,y] = item.position;
			const color = conflicts.has(item.id) ? 0xf97354 : 0x3bdcb5;
			const mesh = preview?.objects.find(v => v.id === item.id);
			if (objects && mesh) add(mesh.mesh, color);
			else if (objects) box(x,y,item.bounds.min[2]+item.size[2]/2,item.size,color);
			if (paths && item.slope) {
				const dir = new Vector3(...item.slope,1);
				const length = Math.max(12,plan.occupiedHeight - item.bounds.min[2] + 8) * dir.length();
				group.add(new ArrowHelper(dir.normalize(), new Vector3(x,y,item.bounds.max[2]),length,0xfacc15,5,3));
			}
		}
		group.position.z = -plan.occupiedHeight / 2;
		scene.add(group);
		render?.();
		return () => {
			scene.remove(group);
			group.traverse(child => {
				if (child instanceof Mesh || child instanceof Line) {
					child.geometry.dispose();
					child.material.dispose();
				}
			});
		};
	});
</script>

<canvas bind:this={canvas} class="block h-full w-full"></canvas>
