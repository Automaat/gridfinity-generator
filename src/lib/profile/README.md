# Local profile capture

Open `/photo` from the generator. Files remain in memory. Download the SVG for the current view or save both calibrated views in JSON before leaving.

- Photograph separated objects on white A4 paper against a dark background. Use diffuse light and include all four corners. Align the handles clockwise and check the page orientation. The camera should face the paper straight on. Perspective correction applies at the paper surface. Parallax enlarges raised features, so move the camera farther away and verify dimensions with calipers.
- Print the A4 target at 100% and check its 100 mm line with a ruler. For a front-facing photo without a full sheet, place the reference line endpoints over a known distance in the object plane and enter its actual length. This mode applies a uniform scale without perspective correction.
- Adjust contrast to suppress shadows. Automatic tracing extracts external silhouettes and skips objects touching image edges. Use manual drawing for missed edges or overlapping shadows. Drag vertices to refine the result. Changing calibration or contrast replaces edits.
- Enter the physical width of the **combined geometry** for SVG. File units and viewBox padding do not set scale. Import supports polygons, rectangles, circles, ellipses and closed M/L/H/V/Z paths. Flatten transforms and convert curves to segments first. Shapes are limited to 512 vertices each, 4096 total and 64 outlines. Input styles do not define holes.
- Measured width and height independently rescale the entire view. Each view is calibrated separately. Thickness is optional and appears in JSON and the SVG attribute `data-thickness-mm`.

## Engine

The engine has no DOM dependency. Only `files.ts` needs browser APIs.

1. Pass a decoded RGBA raster (up to 2048 pixels per axis) to `detectPaper` in `photo.ts`. Check or supply the four clockwise corners, starting at top left. `rectify` returns the A4 raster and its mm per pixel.
2. Run `trace` on that raster, or on the original for reference calibration. `referenceScale([a, b], lengthMm)` returns mm per pixel. For SVG, pass XML to `readSvg` and use `knownWidthMm / bounds(rings).width`.
3. Call `measure(rings, scale, widthMm?, heightMm?)` in `profile.ts`. Pass the result to `svg(ringsMm, thicknessMm?)` or downstream code.

JSON is `{ units: "mm", rings: Ring[], side?: Ring[], thickness?: number }`. Each ring is an array of numeric `[x, y]` pairs with implicit closure. The origin is the top left of each view's combined bounds. X increases right and Y increases down. Relative distances between objects in a view are retained.
