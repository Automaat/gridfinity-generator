# Local organizer tools

Use Node 24 and run `npm ci` in the repository. No server, browser or network
connection is needed after setup. Run `node src/local/main.ts --help` for the
commands. The equivalent npm entry is `npm run --silent organizer --`.

## CLI

Pass a single JSON object as an argument or on stdin. The CLI writes one
JSON response to stdout and exits with 1 on failure. Startup errors go to
stderr. The following examples use a new directory and jq from the repository root.

```sh
mkdir designs
cp examples/organizers/*.json designs/
node src/local/main.ts validate --dir designs '{"file":"four-drives.json"}'
node src/local/main.ts preview --dir designs '{"file":"mixed.json","output":"mixed.png"}'
node src/local/main.ts estimate --dir designs '{"file":"stepped-pliers.json"}'
node src/local/main.ts export --dir designs '{"file":"stepped-pliers.json","format":"step","output":"pliers.step"}'
node src/local/main.ts export --dir designs '{"file":"upright-drives.json","format":"3mf","output":"drives.3mf"}'
node src/local/main.ts export --dir designs '{"file":"mixed.json","format":"stl","output":"mixed.stl"}'
```

Stand the drives on the short edge with the original drawer. Inspect
`fit`, `occupiedHeight` and `diagnostics`. This arrangement exceeds the
105 mm drawer. Only increase the limit if the measured drawer allows it.

```sh
jq '{project:(.placements[0].pose.kind="short-edge" | .placements[0].rotation=90),output:"short.json"}' designs/four-drives.json |
  node src/local/main.ts design --dir designs
node src/local/main.ts optimize --dir designs '{"file":"short.json","options":{"objective":"drawer-fit","limit":3}}' |
  jq '.alternatives[] | {grid,occupiedHeight,tradeoffs}'
```

## Local MCP

Configure a stdio server with absolute paths. Use a dedicated directory
containing only the files you intend to expose to the client. The server
requires `--dir`. The CLI defaults to the current directory.

```json
{
  "mcpServers": {
    "gridfinity": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/gridfinity-generator/src/local/main.ts", "mcp", "--dir", "/absolute/path/to/designs"]
    }
  }
}
```

Call tools sequentially. For large STEP builds, allow at least 130 seconds
in the client. Cancellation during a build stops the worker. Outputs are
staged privately in the chosen directory. Cancellation before publication
discards the staged data. Publishing requires local filesystem hard links
and never replaces an existing path.
The tool name and arguments are the CLI command and
JSON object. MCP returns the same JSON as structured content and text.
A tool failure sets `isError` and `ok: false`. Look for `error.code`,
`error.message` and validation `error.issues` with zero-based paths.
Run `npm run test -- src/local/organizer.test.ts` to exercise a real
[stdio client and CLI](../../src/local/organizer.test.ts).

## Requests and outputs

Use the [v1 format and example projects](README.md). Provide exactly one
source via `project` (decoded JSON), `file` (JSON basename) or `link` (relative
editor link) unless specified below. Distances use mm, angles use degrees.
`grid` counts 42 mm cells. `binSize` includes the base and lip.
`occupiedHeight` includes objects and keep-outs.

| Command | Additional fields and result |
| --- | --- |
| `design` | Requires `project`. Create or replace a design in memory. Optional `output` saves JSON. |
| `open` | Read a source. Return the complete editable `project` and `link`. Optional `output` saves JSON. |
| `add_object` | Supply one v1 `object` and matching `placement`. Include new `profiles` and a new `support` as needed, or reference existing IDs. Optional `output` saves JSON. |
| `trace` | Supply a PNG or JPEG `file`, `reference` and optional `contrast` from 1 to 255. Returns separate centered polygon `profiles` and corresponding [width, depth] `sizes`. |
| `validate` | Check structure and layout. A well-formed project can have `fit: "blocked"`. Review diagnostics even on success. |
| `optimize` | Optional `options` accepts `objective`, `locked` placement IDs, `limit` and `maxCandidates`. Each `alternatives[i].project` is editable. An empty list includes remedies. |
| `estimate` | Estimate solid PLA volume, grams, metres of 1.75 mm filament and minutes at 0.2 mm layers. Use a slicer for actual settings. |
| `preview` | Require a new PNG `output`. Blue is the bin, green indicates loose inserts and amber shows objects. |
| `coupon` | Require a `placement` ID and a new STL `output`. Export one pocket outline or one short rack slot, even in a project with inserts. |
| `calibrate` | Merge `compensation` into the printer, replacing the supplied axes. Return the revised project, link and optional JSON `output`. |
| `export` | Require `format` of `stl`, `step` or `3mf` and a matching new `output`. Use a ZIP filename if there are loose inserts. Exports omit object overlays. |

`design` and `add_object` return the same editable data as `open`. For example,
to add a measured tool to the mixed tray, pass this to `add_object`.

```json
{
  "file": "mixed.json",
  "object": {"id":"key","name":"Key","size":[30,20,12],"profile":"keyShape"},
  "profiles": [{"id":"keyShape","kind":"rectangle","width":30,"depth":20}],
  "placement": {
    "id":"keySeat","object":"key","support":"tray","position":[60,75],
    "quantity":1,"rotation":0,"pose":{"kind":"flat"},"insertion":[0,0,-1],
    "clearance":[0.5,0.5,0.25],"grip":[0,2,12],"pocketDepth":7
  },
  "output":"with-key.json"
}
```

For a photographed tool, use `trace` with
`{"file":"tool.jpg","reference":{"points":[[10,20],[510,20]],"mm":100}}`.
Points are pixels in the upright image. Alternatively pass `"reference":"a4"`
for automatic portrait A4 detection. See the [photo guide](../../src/lib/profile/README.md).
Replace the sample profile and its ID reference with the chosen trace.
Use a distinct optional `prefix` for each photo in one project. For example,
`"prefix":"chisel"` returns IDs starting at `chisel0` instead of `trace0`.
Check scale with calipers, supply measured thickness and confirm finger access.

## Bambu Studio

Choose **Bambu 3MF** in the organizer or export `format: "3mf"` through CLI or MCP.
Open the file as a project in Bambu Studio with the X2D 0.4 mm and Bambu PLA Basic
presets installed. Check the plate, printer, material and sliced preview before printing.
The file references system presets and carries process overrides. It contains no sliced
toolpaths, machine macros or drive overlays. Use STL for other printers.

| `printer.bambuProfile` | Layer | Walls | Sparse infill | Top / bottom layers |
| --- | --- | --- | --- | --- |
| `fast` (upright drives example) | 0.24 mm | 2 | 8% Adaptive Cubic | 4 / 4 |
| `balanced` (default when absent) | 0.20 mm | 3 | 12% Gyroid | 5 / 4 |

Fast uses fewer walls and coarser layers. Balanced adds a perimeter for strength.
See [infill and perimeters](https://help.prusa3d.com/article/infill_42) and
[pattern tradeoffs](https://help.prusa3d.com/article/infill-patterns_177130).
The layer count is a minimum. The base preset can enforce a thicker top skin.
Use the slicer for print time and filament estimates, especially with `bin.solidFill`.

## Test fit before printing the bin

1. Run `npm run dev` and open `/organizer` locally. Enter dimensions or open
   an example JSON file. For a photo, place a known reference in the same
   plane as the silhouette and check the traced size with calipers. One
   view cannot measure thickness, hidden steps, undercuts or perspective
   errors from raised features. Measure Z separately. For local STL or
   STEP, check units, the projection and measured thickness. Keep the
   original CAD file for features that disappear in the projection.
2. Select the item, edit its pose, depth, clearance and grip, then check
   the 3D view and removal paths. Correct any errors before exporting.
   In Four drives the short-edge pose rotated 90° needs 125.451 mm
   including USB space. Keep the long edge in a 105 mm drawer. A blocked
   removal path needs more space or a different insertion direction.
3. Use **Fit sample STL** or run the commands below. The pocket, contour,
   insert and stepped samples trace the opening at the support rim in
   a thin through-frame at least 3 mm tall. For a repeated rack, one
   central section up to 18 mm long has a floor and 5 mm of side wall.
   Both use the same object cutter as the bin, before finger and connector
   cutouts. Check the sample in a slicer. Separate contours can give
   separate rings. The sample tests local clearance only.

```sh
node src/local/main.ts coupon --dir designs '{"file":"mixed.json","placement":"slot-1","output":"ssd-fit.stl"}'
node src/local/main.ts coupon --dir designs '{"file":"four-drives.json","placement":"row","output":"drive-fit.stl"}'
```

4. Print flat at 100% in the final XY orientation, with the intended
   printer, filament, nozzle, layer height and slicer settings. Let the
   part cool. Check insertion and withdrawal gently. Measure the inside
   between parallel walls away from the first layer and rounded corners.
   In the drive sample Y is 12.6 + 2 × 0.5 = 13.6 mm at zero correction.
5. In **Printer**, enter the designed and measured inside sizes for
   that axis, click **Apply measurement**, then **Save printer profile**.
   Give each printer and material a distinct name. Use **Library** to
   reload it. A measured 13.4 mm for the designed 13.6 mm is an
   illustrative example. Replace it with your own measurement.

```sh
node src/local/main.ts calibrate --dir designs '{"file":"four-drives.json","compensation":{"y":{"designed":13.6,"measured":13.4}},"output":"pla.json"}'
node src/local/main.ts validate --dir designs '{"file":"pla.json"}'
node src/local/main.ts coupon --dir designs '{"file":"pla.json","placement":"row","output":"recheck.stl"}'
node src/local/main.ts export --dir designs '{"file":"pla.json","format":"stl","output":"rack.stl"}'
```

The correction is (designed opening − measured opening) / 2 per side.
Use the actual CAD opening of the printed sample, including any previous
correction. The editor suggests the current opening for aligned rectangular
seats and the cross-slot width for upright rectangular drives. A blank
field needs a dimension from the exported model. Measure only between
parallel walls. The previous reading is shown separately. The new value
replaces the old one. A direct signed value
such as `{"x":0.05,"y":0.1}` replaces measurements for those axes.
Positive values enlarge openings, negative values reduce them. A negative
net clearance blocks CAD. The returned `compensationPerSide` is [X,Y].
Keep the model aligned to the printer axes. Rotating it in the slicer
changes which correction applies. Avoid double correction in the slicer.

Reprint the sample and check the fit before the full export. Use
`placement.clearance` for the desired play of one item. The printer
correction adjusts object clearance across placements without changing
the stored object dimensions, Z clearance or grid pitch. The insert sample
checks the object opening only. The insert-to-socket gap stays at the
larger of 0.25 mm and 0.75 × nozzle diameter per side. Recheck all neighbours. Software
checks cover geometry, clearance envelopes and file interchange. Only
a physical print can confirm shrinkage, surface finish, friction, actual
grip and tipping resistance. Check deep seats, stepped contacts and
connector access with the full holder.

## Editor handoff and limits

- File handoff uses the UTF-8 v1 project alone. Use **Open JSON**, edit the design, then **Save JSON** into the workspace. Run `open` with `file` for the reverse trip. To reuse saved measurements in another design, copy its `printer` object into that project and run `design`, then `validate`.
- Link handoff uses `/organizer#project=` followed by unpadded base64url of the UTF-8 v1 JSON. Append that path to the editor origin. Pass the relative path back as `link`. Both routes call `parseProject` on import. The tools never fetch URLs or launch programs. Anyone with the link can read the design. Prefer files for large projects.
- Project files are limited to 1 MiB. Photos must be at most 16 MiB and 2048 pixels per axis. Use basenames with an ASCII letter or digit first, followed by letters, digits, underscores or hyphens and one extension. No subdirectories, symlinks or overwrites. Only an explicit `output` creates a file.
- A blocked layout prevents CAD. Local CAD jobs allow up to 256 total grid cells and 120 seconds per build. Inspect warnings and verify printability before printing.
