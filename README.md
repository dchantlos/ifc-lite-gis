## IFClite + ArcGIS

This GIS fork uses [ArcGIS Maps SDK for JavaScript 5.2](https://developers.arcgis.com/javascript/latest/v5-2/) for its 2D maps and 3D scenes. Georeferenced models open with **ArcGIS 3D** in the Location panel. Choose **ArcGIS 2D** for a plan map or **Open IFC in Scene Viewer** for the full scene. The IFC mesh stays in the browser. Map services receive requests for the area being viewed; the host's `privacy.third-party` switch controls access.

The mini scene appears above **File Information** when a georeferenced IFC opens. It highlights the IFC in blue against a label-free Esri Gray Canvas that follows your light or dark theme. **Location & context** jumps to the coordinate settings below the model details. Open the full Scene Viewer for the original model colors, topographic map and place labels. Both views start with camera-relative lighting; use **Daylight** in Scene Viewer to adjust the sun and shadows.

Both 3D scenes account for the viewer's rendering offsets. They preserve absolute elevations already encoded in the geometry when the map conversion has no height offset, rather than treating the rendering origin as ground level. Local models remain relative to terrain, with basements below the project datum.

On [GitHub Pages](https://dchantlos.github.io/ifc-lite-gis/), allow pop-ups and keep the viewer tab open until the scene loads. The two tabs share the mesh once, locally. Reopen the scene from the Location panel to load the model again; a bookmark of the scene alone opens the map without the IFC.

**Data validation → IFC quality** runs the fork's schema, georeferencing, and hierarchy checks alongside the upstream validation tools. For a local build use [the setup guide](docs/contributing/setup.md). Set `VITE_BASE=/ifc-lite-gis/` for GitHub Pages; local development defaults to `/`.

### Review an IFC delivery for GIS

On desktop, choose **GIS** beside **BIM** before or after opening a file. This changes the inspection layout, not the IFC, editing mode, or selection. **BIM** returns to the previous layout, including a customized Coordinator or IDS preset. The original tools remain available through the ribbon and Panels.

1. **Check location.** Compare **IFC 3D** and **Map** with **Split**. On a narrow screen close **Contents** to make room, or use the map in **Location**. The larger map requires a projected reference and coordinate operation. The 2D map shows model bounds, not surveyed footprints. The central map and Quick Look are read-only.
2. **Identify a feature.** Open **Attribute tables → IFC identifiers**. This Lists template includes selectable elements across loaded models, not just building classes. Check the source model, `GlobalId`, IFC class, `Name`, and spatial container. New GIS tables show all matches, including hidden elements. Use the eye button to limit the table to visible objects. Filters also apply to table exports. Select a row, then alternate between **Selection** and **Location** without losing the selection.
3. **Check and report.** In a federation, the file picker controls the map, location details, **Publish readiness** and **IFC quality**, not the scope of every list. Selecting another element follows its source model. Use **Data validation** for detailed delivery requirements and **BCF issues** to record a discrepancy with its viewpoint and identifier.

A visual match is not survey verification. Check the horizontal reference and `VerticalDatum` against project control. The general IFC quality report includes building-specific rules; a missing `IfcBuilding` alone does not disqualify infrastructure. No workspace action automatically publishes or transforms a file.

### Decide whether an IFC can proceed to GIS

Open the IFC, choose **GIS → Publish readiness**, select the intended deliverable and choose **Run checks**. This is a local screening of one loaded model, including hidden objects. The profiles are starting points for a handover agreement, not a statement of vendor conformance. In particular, the spatial checks expect a usable projected reference in the model; an external placement file or a transformation configured in the destination is not tested.

| Target | What the profile looks for |
| --- | --- |
| ArcGIS Building Scene Layer | Building and storey organization, spatial parents, component representations and height range |
| ArcGIS 3D Object Scene Layer | Physical objects with representations and a measurable extent, without requiring a building hierarchy |
| ArcGIS Indoors | A facility with storeys, slabs for Facilities and Levels, spaces for Units, and traceable doors for Details |
| Enterprise geodatabase | Physical features, missing names and names that are unsafe as join keys |
| Asset management | Occurrence identity, type links, names and duplicate door references |
| Transportation infrastructure | Road, rail, bridge or marine content and route alignment, without a building requirement |
| Utility infrastructure | Distribution elements, names, ports and connection relationships |
| Custom requirements (IDS) | The owner's buildingSMART IDS specifications, checked against the selected model |

The [Indoors import mapping](https://doc.esri.com/en/arcgis-pro/latest/tool-reference/indoors/import-ifc-to-indoor-dataset.html) is why a file with no `IfcSpace` blocks a handoff that includes Units. The same file may still be a useful [building scene](https://doc.esri.com/en/arcgis-pro/latest/tool-reference/data-management/create-building-scene-layer-package.html). A shared `Pset_DoorCommon.Reference` may be correct for a door type, but not for identifying individual doors.

- **Check IDS requirements** adds the active IDS to any profile. **Load IDS file** picks a local specification for this review without replacing Data validation's document. Custom requires an IDS. The dashboard reruns the requirements for the whole selected model; it does not reuse a prior pass or filtered validation report.
- Filter **Blocker**, **Warning**, **Not verified** or **Pass**. Expand a check to see evidence, a suggested follow-up role, a corrective action and whether to revise the source. **Locate** selects the object in the IFC viewer and frames it when possible. Reopen the dashboard to continue; use **Spatial reference** for survey checks. Geometry load warnings describe this viewer, not a proven IFC defect.
- **Save report (JSON)** includes the target, file identity and revision when available, counts and identified objects with their local express IDs and IFC `GlobalId`. **Export BCF** downloads a separate `.bcf` file with one topic per blocker or warning and up to ten example objects per topic. Neither export changes the current BCF project or posts issues online.
- Use **Recheck** after a review. Pending edits are flagged, and checks that require the saved STEP source are not treated as passing. Open the corrected delivery and check it again. Confirm survey tolerances and test a real import before acceptance, even when no automatic checks block the handoff.

### Compare an IFC with its surroundings

- In **ArcGIS 2D**, select **Model envelope**, **IFC origin** or **IfcSite** below the map to zoom to each available reference. The origin, site coordinates and model centre need not coincide. **Return to initial extent** restores local context.
- Use **Basemap and reference layers** to choose Gray Canvas, Streets or aerial imagery. Add a public ArcGIS service URL over HTTPS (for example, a `FeatureServer/0` endpoint) or a 32-character ArcGIS Online layer item ID. Do not include tokens. The basemap, compatible layers and visibility follow switches between ArcGIS 2D and 3D in the same panel. Each view frames the model independently. These choices are temporary, not IFC edits or additions to the separate Scene Viewer.
- **Search for a place** sends the submitted text to Esri for navigation only. It never creates an editable pin or requests stored geocoding. [Stored geocodes require authorization and may incur charges or credits](https://developers.arcgis.com/rest/geocode/). No API key is bundled. If search is unavailable, pan the map manually.
- To place a model, switch to **IFC 3D** and use the compact **Location** editor. **Add Georeferencing** starts in ArcGIS 2D after choosing a city or projected CRS. Click the map, drag the square pin to refine it, then review the projected coordinates and Esri World Elevation estimate before applying. No vertical datum transformation is performed. Use **Enter exact origin coordinates** for survey values. The separate **Place on 3D globe** tool is optional and targets the model centre.
- Changing maps or removing a draft pin does not apply a correction. **ArcGIS 2D** offers **Google Earth** (KMZ) for eligible loaded models. If WebGL is unavailable, coordinate details, eligible exports and the non-graphical placement controls remain available.

### Inspect elevation in the ArcGIS Scene Viewer

Open a georeferenced model and select **Elevation** (the up/down arrows) beside **Open IFC in Scene Viewer**, or select **Elevation** in the full scene. The inspector works on a local snapshot of the reviewed model. It never writes to the IFC, the BIM viewport, or exports.

1. Compare **IFC**, **Preview** and **Δ terrain** for a storey. The last value is preview height minus terrain at the model centre, in metres. A negative number indicates a level below that sample, not necessarily a placement error. The height uses the full `IfcBuildingStorey` placement chain, not a rendering offset.
2. **Use IFC elevation** removes automatic terrain placement and workspace height offsets. **Relative to terrain** places the indicated `IfcSite` or IFC origin at the centre sample. **Align selected storey to terrain** puts that level at the sample, keeping the rest of the model intact. Changing height mode clears the manual offset. Use **Vertical offset** for a signed adjustment and **Fit to view** to find the model after a large move.
3. Adjust **Terrain transparency**, or select **Show underground geometry** to hide the ground and allow below-ground navigation. **Reset** restores the placement and ground settings used when this scene opened. Closing the inspector keeps the preview in the scene.
4. The **Vertical section** compares the storey levels and full model height range against 33 terrain samples along the longer map axis through the model centre. With no resolvable storeys, it shows the highest and lowest geometry instead. Missing terrain is not treated as sea level. Check the vertical datum against independent survey control: this preview does not transform vertical datums or certify accuracy.

### Inspect spatial reference before handover

In an empty **GIS** workspace, choose **Quick Look** and select an uncompressed `.ifc`. A local worker reads the file, shows reference information first and measures provisional bounds from simplified geometry without drawing the IFC. This still requires memory for the source and processing. Choose **Map** to request a basemap and inspect the envelope, or **Open full model** to load the same file normally. An envelope is not a footprint, parcel test or surveyed elevation.

For an open IFC, choose **Spatial reference** beside the CRS in the GIS bar. In a federation the inspector follows the reviewed file and uses its coordinates before alignment.

- **Quick Look** compares the declared and offline-resolved CRS, project and map units, vertical datum and model extent. Different foot definitions can produce a measurable *potential* displacement, not proof of an error.
- **Placement** traces the IFC origin, site and centre through the effective rotation, scale and offsets. It identifies the original source content and provider revision when available. The content identifier is not a revision number or a hash of unsaved edits.
- **Survey control** compares known IFC world coordinates (Z-up metres, after local placements) with independent surveyed eastings and northings in the resolved CRS units and optional height in metres. Residuals are model minus survey. No vertical datum conversion is applied.
- **Reference files** reads optional PRJ declarations and [WLD3 point pairs](https://doc.esri.com/en/arcgis-pro/latest/help/data/cad/world-files-for-cad-data.html) locally, up to 64 KiB each. Neither is applied to the IFC. Save the **JSON report** before closing to retain the inspection, residuals and reference-file evidence.

<table align="center">
<tr>
<td valign="top">
<h1>
<img src="https://readme-typing-svg.demolab.com?font=JetBrains+Mono&weight=700&size=48&duration=2000&pause=5000&color=6366F1&vCenter=true&width=300&height=55&lines=IFClite" alt="IFClite">
</h1>
IFC data and geometry tools for developers.
</td>
<td width="120" align="center" valign="middle">
<img src="docs/assets/logo.png" alt="" width="100">
</td>
</tr>
</table>

<p align="center">
  <a href="https://www.ifclite.com/"><img src="https://img.shields.io/badge/🚀_Try_it_Live-ifclite.com-ff6b6b?style=for-the-badge&labelColor=1a1a2e" alt="Try it Live"></a>
</p>

<p align="center">
  <a href="https://github.com/LTplus-AG/ifc-lite/actions"><img src="https://img.shields.io/github/actions/workflow/status/LTplus-AG/ifc-lite/release.yml?branch=main&style=flat-square&logo=github" alt="Build Status"></a>
  <a href="https://github.com/LTplus-AG/ifc-lite/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MPL--2.0-blue?style=flat-square" alt="License"></a>
  <a href="https://www.npmjs.com/package/@ifc-lite/parser"><img src="https://img.shields.io/npm/v/@ifc-lite/parser?style=flat-square&logo=npm&label=parser" alt="npm parser"></a>
  <a href="https://crates.io/crates/ifc-lite-core"><img src="https://img.shields.io/crates/v/ifc-lite-core?style=flat-square&logo=rust&label=core" alt="crates.io"></a>
</p>

---

# IFClite

Parse, view, query, edit, validate, and export IFC files, entirely client-side. A Rust core compiled to WASM does the parsing and geometry, a WebGPU renderer puts it on screen, and modular npm packages let you pick the pieces you need. Geometry runs on an exact-arithmetic CSG kernel, verified element-by-element against IfcOpenShell across the public benchmark corpus.

Works with **IFC2X3**, **IFC4 / IFC4X3** and **IFC5 (IFCX)**. Beside IFC (including zipped `.ifczip`), the web viewer opens glTF/GLB, Rhino `.3dm`, LandXML, point clouds (LAS/LAZ, E57, PLY, PCD, PTS, XYZ), DXF reference underlays and [Gaussian splat captures](https://ifclite.dev/docs/guide/gaussian-captures/) (Gaussian PLY, `.splat`, glTF/GLB with `KHR_gaussian_splatting`). Live demo at [ifclite.com](https://www.ifclite.com/) and more info at [ifclite.dev](https://www.ifclite.dev/).

## Get Started

For data automation, start with the headless SDK or CLI:

```bash
npm install @ifc-lite/sdk
```

```typescript
import { readFile } from 'node:fs/promises';
import { openModel } from '@ifc-lite/sdk/headless';

const model = await openModel(await readFile('model.ifc'));
try {
  if (model.report.completeness !== 'complete') throw new Error('Incomplete or unknown record coverage');
  console.log(model.bim.query().byType('IfcDoor').count());
} finally {
  model.close();
}
```

[Developer workflows](https://ifclite.dev/docs/guide/developer-workflows/) provides a reference model, runnable data/IDS/edit/export/geometry/service recipes, and expected results. For the terminal, run `npx @ifc-lite/cli info model.ifc --json`.

To scaffold a rendering integration:

```bash
npx create-ifc-lite my-viewer --template react
cd my-viewer && npm ci && npm run dev
```

That gets you a working WebGPU IFC viewer with drag-and-drop loading and orbit/pan/zoom. Other templates: `basic`, `threejs`, `babylonjs`, `server`, `server-native`.

To add IFClite to an existing project:

```bash
npm install @ifc-lite/parser @ifc-lite/geometry @ifc-lite/renderer
```

Prefer the terminal? The whole toolkit is also a CLI:

```bash
npm install -g @ifc-lite/cli
ifc-lite info model.ifc
```

## Parse an IFC file

```typescript
import { IfcParser } from '@ifc-lite/parser';

const parser = new IfcParser();
const buffer = await fetch('model.ifc').then(r => r.arrayBuffer());
const t0 = performance.now();
const store = await parser.parseColumnar(buffer, {
  onProgress: ({ phase, percent }) => console.log(`${phase}: ${percent}%`),
});

console.log(`${store.entityCount} entities, schema ${store.schemaVersion}`);
console.log(`Parsed in ${(performance.now() - t0).toFixed(0)}ms`);
```

## View in 3D

```typescript
import { IfcParser } from '@ifc-lite/parser';
import { GeometryProcessor } from '@ifc-lite/geometry';
import { Renderer } from '@ifc-lite/renderer';

const parser = new IfcParser();
const geometry = new GeometryProcessor();
const renderer = new Renderer(canvas);

await Promise.all([geometry.init(), renderer.init()]);

const arrayBuffer = await file.arrayBuffer();
const store = await parser.parseColumnar(arrayBuffer);
const meshes = [];
for await (const event of geometry.processAdaptive(new Uint8Array(arrayBuffer))) {
  if (event.type === 'batch') meshes.push(...event.meshes);
}

renderer.loadGeometry(meshes);
renderer.render(); // draws one frame; call it again (e.g. per requestAnimationFrame) after camera changes

// Pick an entity at (x, y) in canvas pixels
const hit = await renderer.pick(120, 240);
if (hit) console.log(`Picked expressId ${hit.expressId}`);
```

For Three.js or Babylon.js, parse and extract geometry the same way and feed `meshes` to your engine. See [Three.js integration](https://ifclite.dev/docs/tutorials/threejs-integration/) and [Babylon.js integration](https://ifclite.dev/docs/tutorials/babylonjs-integration/).

## Query entities

```typescript
import { IfcQuery } from '@ifc-lite/query';

const query = new IfcQuery(store);

// All external load-bearing walls
const walls = query
  .ofType('IfcWall', 'IfcWallStandardCase')
  .whereProperty('Pset_WallCommon', 'IsExternal', '=', true)
  .whereProperty('Pset_WallCommon', 'LoadBearing', '=', true)
  .execute();

console.log(`${walls.length} external load-bearing walls`);

for (const wall of walls) {
  console.log(wall.name, wall.globalId);
}
```

For more complex queries, use SQL via DuckDB-WASM:

```typescript
const result = await query.sql(`
  SELECT type, COUNT(*) AS n FROM entities GROUP BY type ORDER BY n DESC LIMIT 10
`);
console.table(result.rows);
```

## Validate against IDS

```typescript
import { parseIDS, validateIDS, createTranslationService } from '@ifc-lite/ids';
import { createDataAccessor } from '@ifc-lite/ids/bridge';

const idsSpec = parseIDS(idsXmlContent);
const accessor = createDataAccessor(store);
const modelInfo = {
  modelId: 'my-model',
  schemaVersion: store.schemaVersion,
  entityCount: store.entityCount,
};
const translator = createTranslationService('en');
const report = await validateIDS(idsSpec, accessor, modelInfo, { translator });

for (const spec of report.specificationResults) {
  console.log(`${spec.specification.name}: ${spec.passRate}% passed`);
}
```

## Edit properties (with undo)

```typescript
import { MutablePropertyView } from '@ifc-lite/mutations';
import { PropertyValueType } from '@ifc-lite/data';

const view = new MutablePropertyView(store.properties, 'my-model');

view.setProperty(
  wallExpressId,
  'Pset_WallCommon',
  'FireRating',
  'REI 120',
  PropertyValueType.Label,
);

console.log(view.getMutations()); // change history for undo / export
```

## Export

```typescript
import { exportToStep, ParquetExporter, Ifc5Exporter } from '@ifc-lite/export';
import { GeometryProcessor } from '@ifc-lite/geometry';

// Assumes the earlier parse/geometry steps: `store` (parsed IfcDataStore),
// `bytes` (raw IFC Uint8Array), `meshes` + `geometryResult` (from geometry).

// IFC STEP, applies any pending mutations
const stepText = exportToStep(store, { schema: 'IFC4', applyMutations: true });

// glTF / GLB, CSV and JSON-LD are assembled in Rust (ifc-lite-export)
// via the GeometryProcessor
const gp = new GeometryProcessor();
await gp.init();
const glb = gp.exportGlbFromMeshes(meshes);  // Uint8Array (no re-mesh)
const csv = gp.exportCsv(bytes, 'entities', ',', /* includeProperties */ true);
const jsonld = gp.exportJsonld(bytes);

// Parquet: columnar, queryable from DuckDB / Polars
const parquet = await new ParquetExporter(store).exportTable('entities');

// IFC5 / IFCX: JSON + USD geometry
const ifcx = new Ifc5Exporter(store, geometryResult).export({ includeGeometry: true });
```

## Work from the terminal

The [`ifc-lite` CLI](https://ifclite.dev/docs/guide/cli/) covers the full toolkit: inspect, query, schedule, validate, export, create, diff, clash-check, merge, convert, and script IFC models without writing a line of app code.

```bash
ifc-lite info model.ifc                                  # schema, entities, storeys
ifc-lite query model.ifc --type IfcWall --json           # entities with properties
ifc-lite schedule model.ifc --preset door                # door schedule, csv/json/md/html
ifc-lite ids model.ifc requirements.ids                  # IDS validation
ifc-lite clash model.ifc --matrix --bcf clashes.bcfzip   # clash detection to BCF
ifc-lite diff model-v1.ifc model-v2.ifc                  # model comparison
ifc-lite merge arch.ifc struct.ifc mep.ifc --out fed.ifc # federation
ifc-lite convert model.ifc --schema IFC4 --out out.ifc   # schema conversion
ifc-lite view model.ifc                                  # 3D viewer + REST API
ifc-lite eval model.ifc "bim.query().byType('IfcWall').count()"
```

Building AI tooling? `ifc-lite mcp model.ifc` starts a [Model Context Protocol](https://ifclite.dev/docs/guide/cli/) server (stdio or HTTP) so agents can query and edit BIM data directly, and `ifc-lite ask model.ifc "how many walls?"` answers natural-language questions.

## Choose your setup

| Setup | Best for | You get |
|-------|----------|---------|
| [**Browser (WebGPU)**](https://ifclite.dev/docs/guide/quickstart/) | Viewing and inspecting models | Full-featured 3D viewer, runs entirely client-side |
| [**Three.js / Babylon.js**](https://ifclite.dev/docs/tutorials/threejs-integration/) | Adding IFC support to an existing 3D app | IFC parsing + geometry, rendered by your engine |
| [**CLI**](https://ifclite.dev/docs/guide/cli/) | Scripting, CI pipelines, AI agents | The whole toolkit from the terminal, JSON output everywhere |
| [**Server**](https://ifclite.dev/docs/guide/server/) | Teams, large files, repeat access | Rust backend with caching, parallel processing, streaming |
| [**Build for Desktop**](https://ifclite.dev/docs/guide/desktop/) | Your own offline native app, very large files (500 MB+) | Extension points to wrap the packages in Tauri, with an optional native-Rust geometry fast path |
| [**Python (native wheel)**](https://ifclite.dev/docs/api/python/) | Analysis, scripting, scientific Python | `pip install ifclite-geom` runs the geometry kernel in-process, meshes straight to numpy |

Not sure? Start with the browser setup. You can add a server or switch engines later.

## Pick your packages

| I want to... | Packages |
|--------------|----------|
| Parse an IFC file | `@ifc-lite/parser` |
| View a 3D model (WebGPU) | + `@ifc-lite/geometry` + `@ifc-lite/renderer` |
| Use Three.js or Babylon.js | + `@ifc-lite/geometry` (you handle the rendering) |
| Query properties and types | + `@ifc-lite/query` |
| Edit properties (with undo) | + `@ifc-lite/mutations` |
| Validate against IDS rules | + `@ifc-lite/ids` |
| Generate 2D drawings | + `@ifc-lite/drawing-2d` |
| Create IFC files from scratch | `@ifc-lite/create` |
| Export to glTF / IFC / Parquet | + `@ifc-lite/export` |
| Detect clashes | + `@ifc-lite/clash` |
| Diff two model versions | + `@ifc-lite/diff` |
| BCF topic tracking | + `@ifc-lite/bcf` |
| Filter and colorize in 3D by rules | + `@ifc-lite/lens` |
| Build schedules and property tables | + `@ifc-lite/lists` |
| Script models with the `bim.*` API | + `@ifc-lite/sdk` |
| Real-time collaboration (CRDT on IFCX) | + `@ifc-lite/collab` + `@ifc-lite/collab-server` |
| Embed the viewer in any page (iframe) | + `@ifc-lite/embed-sdk` |
| Connect to a server backend | + `@ifc-lite/server-client` |
| Give AI agents BIM access (MCP) | + `@ifc-lite/mcp` |

Full list: [API Reference](https://ifclite.dev/docs/api/typescript/) (npm packages, Rust crates, and the `ifclite-geom` Python wheel).

## Performance

- **Streaming first render:** geometry is processed in batches, so the first triangles are on screen while the rest of the file is still parsing.
- **Geometry correctness:** exact-arithmetic boolean kernel — every opening is cut exactly, and the output is verified element-by-element against IfcOpenShell on the public benchmark corpus. Engines with approximate booleans are faster on boolean-heavy models; that trade is deliberate.
- **Geometry speed:** native (server/CLI, multi-threaded) beats `web-ifc` on most of the benchmark corpus; in the browser the viewer streams geometry across workers so the first triangles render long before the file finishes processing.
- **Parse speed:** a fast STEP tokenizer feeds a columnar parse; see the [performance guide](https://ifclite.dev/docs/guide/performance/) for measured throughput.
- **Schema coverage:** 100% of IFC4 (776 entities) and IFC4X3 (876 entities).
- **Footprint:** one lazily fetched engine WASM module plus small per-package JS wrappers; the Rhino `.3dm` and CityJSON exporters fetch a second module (`@ifc-lite/wasm/rhino`) only when used, and GeoParquet export its own (`@ifc-lite/wasm/geoparquet`). The performance guide records the engine size.

See [benchmarks](https://ifclite.dev/docs/guide/performance/) for full numbers across model sizes and hardware.

## Examples

Ready-to-run projects in [`examples/`](examples/):

- [**Headless workflows**](examples/headless-workflows/) - Node entry points for data extraction, IDS validation, editing, geometry export and a local service
- [**Three.js Viewer**](examples/threejs-viewer/) - IFC viewer using Three.js (WebGL)
- [**Babylon.js Viewer**](examples/babylonjs-viewer/) - IFC viewer using Babylon.js (WebGL)
- [**Collab Demo**](examples/collab-demo/) - real-time collaborative editing over websockets
- [**Three.js Collab**](examples/threejs-collab/) - collaborative 3D viewing in Three.js

## Documentation

| | |
|---|---|
| **Start here** | [Quick Start](https://ifclite.dev/docs/guide/quickstart/) · [Installation](https://ifclite.dev/docs/guide/installation/) · [CLI Toolkit](https://ifclite.dev/docs/guide/cli/) · [Browser Requirements](https://ifclite.dev/docs/guide/browser-requirements/) |
| **Guides** | [Parsing](https://ifclite.dev/docs/guide/parsing/) · [Geometry](https://ifclite.dev/docs/guide/geometry/) · [Rendering](https://ifclite.dev/docs/guide/rendering/) · [Querying](https://ifclite.dev/docs/guide/querying/) · [Exporting](https://ifclite.dev/docs/guide/exporting/) |
| **BIM features** | [Federation](https://ifclite.dev/docs/guide/federation/) · [Gaussian Captures](https://ifclite.dev/docs/guide/gaussian-captures/) · [BCF](https://ifclite.dev/docs/guide/bcf/) · [IDS Validation](https://ifclite.dev/docs/guide/ids/) · [2D Drawings](https://ifclite.dev/docs/guide/drawing-2d/) · [Property Editing](https://ifclite.dev/docs/guide/mutations/) |
| **Customization** | [Extensions](https://ifclite.dev/docs/guide/extensions/) · [Authoring Extensions](https://ifclite.dev/docs/guide/extension-authoring/) · [Flavors](https://ifclite.dev/docs/guide/flavors/) |
| **Tutorials** | [Build a Viewer](https://ifclite.dev/docs/tutorials/building-viewer/) · [Three.js](https://ifclite.dev/docs/tutorials/threejs-integration/) · [Babylon.js](https://ifclite.dev/docs/tutorials/babylonjs-integration/) · [Custom Queries](https://ifclite.dev/docs/tutorials/custom-queries/) · [Extending the Parser](https://ifclite.dev/docs/tutorials/extending-parser/) |
| **Deep dives** | [Architecture](https://ifclite.dev/docs/architecture/overview/) · [Data Flow](https://ifclite.dev/docs/architecture/data-flow/) · [Performance](https://ifclite.dev/docs/guide/performance/) |
| **API** | [TypeScript](https://ifclite.dev/docs/api/typescript/) · [Rust](https://ifclite.dev/docs/api/rust/) · [WASM](https://ifclite.dev/docs/api/wasm/) · [Python](https://ifclite.dev/docs/api/python/) |

## Contributing

You need Node.js 22 (22.13 or later) or 24, not 23, and pnpm 10 (`corepack enable` provides the
pinned pnpm). The WASM bundle is built from `rust/`, which needs the nightly
toolchain and `wasm32-unknown-unknown` target pinned in `rust-toolchain.toml`
plus `wasm-pack`. Run `rustup toolchain install` in the clone to install the
pinned toolchain up front, so the first build does not stop to fetch it. Without
Rust, `pnpm build:wasm:fetch` downloads the prebuilt WASM runtime from npm
instead; see the [setup guide](https://ifclite.dev/docs/contributing/setup/).

```bash
# 1. Rust toolchain (one-time)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
cargo install wasm-pack   # or: curl https://rustwasm.github.io/wasm-pack/installer/init.sh -sSf | sh

# 2. Clone and build
git clone https://github.com/LTplus-AG/ifc-lite.git
cd ifc-lite
rustup toolchain install   # installs the nightly and target pinned in rust-toolchain.toml
corepack enable
pnpm install && pnpm dev   # builds every package, then serves the viewer at localhost:3000
```

If you need IFC fixtures for tests, benchmarks, or stress tests, fetch them with:

```bash
pnpm fixtures           # download every fixture (idempotent, hash-verified)
pnpm fixtures:check     # CI-friendly: exit 1 if anything is missing or stale
```

The fixtures are stored on a GitHub Release and catalogued in
[`tests/models/manifest.json`](tests/models/manifest.json). See
[`tests/models/README.md`](tests/models/README.md) for the full design and
maintainer workflow.

See the [Contributing Guide](https://ifclite.dev/docs/contributing/setup/) and [Release Process](RELEASE.md).

## Community

- [Discord](https://discord.gg/NtGyhM9pCX) - share apps and demos, ask integration questions, and meet other builders
- [GitHub Discussions](https://github.com/LTplus-AG/ifc-lite/discussions) - questions, ideas, show-and-tell
- [Issues](https://github.com/LTplus-AG/ifc-lite/issues) - bug reports and feature requests
- [Releases](https://github.com/LTplus-AG/ifc-lite/releases) - changelog and version notes

## License

[MPL-2.0](LICENSE) - use, modify, redistribute. Source files modified under MPL must remain MPL.
