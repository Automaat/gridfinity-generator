# Local CAD profiles

Open `/import-cad` to select an STL or STEP file. Choose the upward axis and
confirm the units before import. OpenCascade converts STEP units to millimetres.
STL has no scale metadata, so choose mm, cm or inches. Changing the file,
orientation or units clears the previous sections.

For a local tool, initialize manifold-3d and call `setup()` on the module.
For STEP, initialize replicad with `setOC(await opencascade())` first. Use
`loadProfile(module, file)` from `engine.ts`, then `model.orient(axis, unit)`
and `model.slice(height)`. Call `model.dispose()` in a finally block. In a
browser, run the engine in a dedicated worker and terminate it when done.

- JSON contains `units: "mm"`, `axis`, `size: [width, depth, height]`,
  `outline` and `sections: [{height, rings}]`. The sections include the
  current cut and up to 12 saved cuts, ordered from bottom to top.
- The projection and sections use the same origin at the oriented bounding
  box minimum. Z starts at zero and excludes the upper face. Each ring is an
  array of [x, y] pairs with implicit closure. Outer contours wind
  counterclockwise, holes clockwise. An empty section has no rings.
- SVG exports the selected view at physical size. STEP curves are tessellated
  with a 0.05 mm linear tolerance and 0.25 radian angular tolerance.
- Limits are 12 MiB, 75,000 STEP entities, 1000 mm per STEP axis before
  tessellation, 150,000 triangles, and 20,000
  vertices per profile. Use closed meshes with outward-facing triangles.

The fixtures in `e2e/fixtures` are generated solids. The ASCII STL and STEP
represent a 20 × 10 × 3 mm block with a centred 8 × 6 mm step reaching
9 mm. The binary STL contains a 20 × 12 mm frame with a 10 × 6 mm opening
and a separate 2 × 4 mm rectangle, both 8 mm tall.
