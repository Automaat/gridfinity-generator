# Organizer projects v1

- [Four upright drives](upright-drives.json) uses independent profiles, objects and placements for two SSDs and two larger drives. Each stands on its short edge in a 35 mm seat. Set `bin.solidFill` to fill unused space up to the rim and cut the seats out of that body. Omit it or set it to false for individual supports. This controls the shape independently of slicer infill.
- [Four portable drives](four-drives.json) uses one measured 115.3 × 80 × 12.6 mm object and a row of four long-edge placements.
- [Mixed drives and cable](mixed.json) uses one pocket support for an HDD, an SSD and a coiled cable.
- [Stepped pliers](stepped-pliers.json) uses a polygon and a circular pivot at four section heights.

The [JSON Schema](../../static/organizer-v1.schema.json) is served at
`/organizer-v1.schema.json`. Regenerate it with `node scripts/organizer-schema.mjs`.
It describes the file structure. Validate the reference graph, ring geometry
and aggregate limits with [the shared runtime](../../src/lib/organizer/project.ts)
before planning or exporting. Projects are independent of legacy `BinParams`
and bin query strings.

## Read and edit

Run this from the repository root with Node 24 and dependencies installed.

```js
import { readFileSync } from 'node:fs';
import { parseProject, validateProject } from './src/lib/organizer/project.ts';

const project = parseProject(readFileSync('examples/organizers/four-drives.json', 'utf8'));
project.placements[0].rotation = 90;
const result = validateProject(project);
if (result.success) console.log(JSON.stringify(result.data));
else console.error(result.error.issues.map(({ path, message }) => [path.join('.'), message]));
```

In the app, import the same functions from `$lib/organizer/project` and pass
`await file.text()` to `parseProject`. It throws for invalid JSON, a file over
1 MiB or an invalid project. `validateProject` accepts decoded JSON and returns
a result without changing the input. Paths use zero-based array indices.
Neither entry point loads a CAD engine or sends data over the network.

## Plan a layout

Pass the validated project to [planProject](../../src/lib/organizer/plan.ts).
It returns plain data and leaves the project unchanged.

```js
import { planProject } from './src/lib/organizer/plan.ts';

const plan = planProject(project);
console.log(plan.grid, plan.occupiedHeight, plan.fit);
for (const d of plan.diagnostics) console.log(d.severity, d.instances, d.remedy);
```

- Each copy has a stable `placement:copy` ID, its source object, support and profile IDs, and a transform. To map an object-local point into the bin frame, use `transformPoint(item.transform, point)` from [bounds.ts](../../src/lib/organizer/bounds.ts). Standing on X uses +90° about X. Standing on Y uses −90° about Y.
- `floorZ` includes the 4.75 mm base. The support rim `rimZ` stops at the bottom of the lip, where the opening is narrowest. Objects sit at `rimZ - pocketDepth`. Clearance extends below the seat. The extraction channel reserves the path up to the support rim, including connector exclusions. Finger space adds to clearance. Automatic sizing keeps the origin fixed and clears the rounded opening.
- `occupiedHeight` includes the bin, seated objects and connector keep-outs. Drawer fit assumes removal with the drawer open. The planner checks straight withdrawal opposite the insertion vector until the moving envelope clears each obstacle. The example drives occupy 89.801 mm on their long edges. Change the pose to `short-edge` and rotation to 90° for a drive height of 125.101 mm and 125.451 mm including USB clearance, too tall for the 105 mm drawer.
- `fits` means the checked envelopes clear all constraints. `uncertain` means a conservative warning needs inspection. `blocked` means at least one error. Diagnostics identify the objects and individual copies. Bounds include measured size and profile extents. Tilt, irregular profiles and operations such as subtraction can overestimate occupied space. Point contacts use the projected box centre as a mass estimate. A tall object seated less than a quarter of its height triggers a tipping warning. Final contact, exact profile cuts, finger relief geometry and printability still require CAD verification.

## Rank layouts

Pass a validated project to [optimizeProject](../../src/lib/organizer/optimize.ts).
Each suggestion contains an independent, editable v1 project. Locks are
placement IDs for this search only. A lock fixes every copy in its pattern.

```js
import { optimizeProject } from './src/lib/organizer/optimize.ts';

const result = optimizeProject(project, { objective: 'drawer-fit', locked: [], limit: 5 });
for (const a of result.alternatives) {
  console.log(a.grid, a.gridArea, a.occupiedHeight, a.materialMm3, a.tradeoffs);
}
if (!result.alternatives.length) console.log(result.remedies);
```

- `compact` (default) minimizes grid area in cells. `drawer-fit` minimizes occupied height in mm. Every objective checks the drawer and printer limits.
- `accessible` maximizes spare horizontal space between removal envelopes and neighbouring objects or opening edges. `stable` favors wide, deeply seated objects relative to their height. Inspect any tipping warnings in `diagnostics` before printing.
- `lightweight` minimizes estimated stock volume in mm³. The comparison includes a rectangular shell and floor plus `supportMm3` for posts, rails, contours, inserts or pocket stock. Bounding boxes approximate irregular profiles. Use the finished mesh for slicing.
- `stackable` requires a lip and keeps objects, vertical clearance and connectors below its base. It can deepen unlocked seats when the floor and finger access allow it. Other objectives preserve pocket depth.

The search tries the input layout first, then packs rows and shelves with
flat and edge poses, retaining a supplied tilt as an option. It varies
rotation, position and repeat spacing while preserving support, quantity
and insertion direction. When an object changes pose or swaps horizontal
axes, the larger X/Y grip and clearance values apply on both axes to keep
the original world minima and protect the rotated faces. Vertical allowances
stay unchanged. The search rejects uncertain clearance and
contact conflicts. `limit` ranges from 1 to 12. `maxCandidates` ranges from
1 to 256 and defaults to 96. The search lowers this budget for many copies
or connectors. `evaluated` counts distinct full layouts checked, excluding
probes for up to 12 orientations per unlocked placement. Stacking can
double this to 24 probes when deeper seats need another check. An
empty result means no layout passed within this search.

## Coordinate system

- Use millimetres, degrees and a right-handed frame. The bin footprint is centered on [0, 0]. X runs right, Y toward the back and Z up from the print bed.
- `bin.grid` is [X, Y] in 42 mm units or `"auto"`. `heightUnits` counts 7 mm units before the lip. Wall and floor thicknesses are in mm. Printer bed capacity and drawer interior are [width, depth, height].
- Each array has its own ID namespace. Forward references are allowed. The physical object has a measured local `size` [X, Y, Z], centered in XY with its underside at Z = 0. Connector keep-outs are axis-aligned boxes in that local frame, specified by center and full size.
- A placement references an object and a support. Rotate from flat onto the long or short bottom edge, or tilt around the given local axis using the right-hand rule. For a square, the long edge runs along X. Apply `rotation` about world +Z counterclockwise as seen from above. Center the projected bounding box at `position`. Copy number i is at position + i × step, starting at i = 0. The step is in world XY.
- `insertion` is a nonzero direction in world XYZ pointing into the holder. `clearance` and `grip` are per-side allowances along the placed axes in world XYZ. `pocketDepth` runs down from the support rim. Support points are in object-local XYZ. A support can be shared across placements.
- Optional `printer.compensation` stores `x` and/or `y` as signed mm per side or an opening measurement such as `{"y":{"designed":13.6,"measured":13.4}}`. Missing axes default to zero. See [fit samples and calibration](local.md#test-fit-before-printing-the-bin).
- Validation checks the design description. Layout and CAD consumers must check fit, removal paths, collisions, printable walls and solid feasibility.

## Profiles

Primitives are centered at [0, 0] unless `center` is supplied. Width and depth
are full X and Y spans. A hexagon has a vertex at +X and uses circumradius.
A slot runs along X with total length including both round ends.

- A polygon uses an outer ring followed by holes. Each ring contains [x, y] points in mm. Closure is implicit. Omit the repeated starting point. Winding is free. Rings must be simple, with disjoint holes strictly inside the outer ring.
- Boolean inputs are planar profile IDs in one shared frame. Subtraction removes subsequent inputs from the first. A positive offset grows the outline. A negative offset shrinks it.
- A planar object profile spans the object's full thickness. Extrusion starts at Z = 0. Sections and lofts reference planar profiles at strictly increasing local Z heights. For steps, each profile holds until the next level, with the last level marking the top. A loft interpolates between successive levels.
- The runtime caps profiles and placed instances at 256 each, boolean operands at 16, section levels and rings at 32 each, vertices at 2,048 per ring and 8,192 per project, and expansion at 4,096 nodes per profile. Decoded trees are limited to 50,000 values and 16 levels of nesting. Operations are data only.

## Build and export

Send a validated project to the [CAD worker](../../src/lib/cad/worker.ts).
The worker initializes Manifold for profile operations and loads OpenCascade
only for STEP. The optional `options` fields are `magnetHoles`,
`magnetCornersOnly` and `screwHoles`. All default to false.

- `{ type: 'buildOrganizer', project }` returns `{ type: 'organizer', bin, inserts, objects }`. The bin is a render mesh. Each insert and each separate object overlay is an `{ id, mesh }` pair keyed by the planner's instance ID.
- `exportOrganizer3MF` returns `export3MF` with an unsliced [Bambu Studio project](local.md#bambu-studio) per printable part, centered on its own plate. Multiple projects are bundled in a ZIP.
- `exportOrganizerSTL` and `exportOrganizerSTEP` return the existing `exportSTL` and `exportSTEP` responses with a filename and Blob. Designs with loose inserts download as a ZIP with one file per printable part in assembled coordinates. Object overlays never enter the export.
- For local Node 24 use, initialize `manifold-3d`, call `setup()` and `setBinManifold(module)` from [manifold-bin.ts](../../src/lib/cad/manifold-bin.ts). Call `setOC(await initOC())` from replicad and replicad-opencascadejs before STEP. Then use `previewOrganizer`, `organizer3MF`, `organizerSTL` or `organizerSTEP` from [organizer-export.ts](../../src/lib/cad/organizer-export.ts). The lower-level builders return caller-owned solids. Call `.delete()` on each after use.

The builders reject blocked plans. Inspect warnings before printing. With individual supports, a rack
uses open ends along the longer channel axis. Cradles and V grooves use two
spaced saddles. For a cylinder, stand a circular profile on edge and rotate
its axis into the desired direction. Place point contacts on the underside.
Finger reliefs cut the two Y edges of a pocket. Sections clear each lower
profile all the way to the opening. Loft levels need corresponding contours
with matching topology. Curved profiles use polygonal approximations.
Inserts sit on the floor, with at least one wall thickness beneath their
pocket and a sliding gap of max(0.25 mm, 0.75 × nozzle diameter) per side.
Leave enough space around them to clear the shell and adjacent supports.
