---
name: gridfinity
description: Design and revise Gridfinity organizers for measured objects, calibrated photos and irregular tools using the local Gridfinity Generator CLI or stdio MCP. Check fit and produce editable v1 projects, previews and printable STL, STEP or Bambu 3MF files.
---

# Gridfinity organizers

Use the configured Gridfinity MCP tools or run `node src/local/main.ts COMMAND --dir DIRECTORY` from the generator checkout with a JSON request on stdin. See [requests and setup](../../examples/organizers/local.md) and [v1 projects](../../examples/organizers/README.md). Work in a dedicated directory and choose a new output basename for each requested artifact.

- Establish measured XYZ dimensions in mm, quantity, orientation, removal direction, connector space, drawer interior and printer bed. Identify assumptions in the result. Keep the physical objects separate from their supports.
- Start from the closest sample or `open` a supplied file or relative editor link. Send a complete v1 `project` to `design`. Use `add_object` to append an object and placement. Preserve stable IDs and measurements during corrections.
- For independently editable drives, use `upright-drives.json` with separate objects, profiles and placements. Set `bin.solidFill` for one continuous body around the seats. For Bambu X2D with a 0.4 mm nozzle and PLA Basic, set `printer.bambuProfile` to `fast` or `balanced`, export `format: "3mf"` and check the sliced preview. The CLI estimate assumes solid plastic.
- For four identical drives, use the repeated row in `four-drives.json`. Compare long-edge with short-edge rotated 90°. Check occupied height including connectors. For mixed drives and cable use `mixed.json` and preserve finger space. For irregular tools use `stepped-pliers.json` or `trace` a calibrated local photo. Confirm profile dimensions and measured thickness. Keep traced silhouettes as separate profiles.
- Give each photo a distinct `prefix` when tracing multiple tools for the same project.
- For a CAD fixture, import STL or STEP in the editor, check units and projection, and open the saved v1 file. Confirm thickness and hidden features separately for photos and projections.
- Offer a `coupon` with the selected placement ID and a new STL filename. For example, use `{"file":"four-drives.json","placement":"row","output":"slot.stl"}`. Keep XY orientation when slicing. A rim outline or short slot tests local fit only. Report software checks separately from physical prints.
- Use `calibrate` with a measured opening pair in `compensation.y` or `compensation.x` (`designed`, `measured` in mm), or a direct signed correction per side. Never invent a measurement. Save the returned project under a new filename for that printer, preserve its `printer` field on handoff and revalidate before a second sample. See [calibration](../../examples/organizers/local.md#test-fit-before-printing-the-bin).
- Run `validate`. Inspect `fit`, diagnostics and remedies even when `ok` is true. Fix blocked layouts before CAD. Flag uncertainty or tipping warnings. Use `optimize` with the requested objective and locked placement IDs to compare variants. Revalidate the chosen project without relaxing measured constraints.
- Inspect a `preview` and run `estimate` before printing. Check object orientation, clearance, grip and support locations. Export only requested formats. Use ZIP for separate inserts. Return the editable JSON file or editor link, bin dimensions, occupied height, assumptions, warnings and artifact paths. Treat estimates as approximate.
