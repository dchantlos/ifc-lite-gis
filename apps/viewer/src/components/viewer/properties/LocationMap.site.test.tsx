/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import '@/test/setup-dom.js';
import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { act, useState } from 'react';
import type Analysis from '@arcgis/core/analysis/Analysis.js';
import Collection from '@arcgis/core/core/Collection.js';
import { createAbortError } from '@arcgis/core/core/promiseUtils.js';
import { IfcParser, type IfcDataStore, type MapConversion, type ProjectedCRS } from '@ifc-lite/parser';
import { deferred } from '@/test/race.js';
import { fixtureModel, fixtureModels } from '@/test/store-fixture.js';
import { useViewerStore } from '@/store';
import { GeoreferencingPanel } from './GeoreferencingPanel.js';
import { ModelMetadataPanel } from './ModelMetadataPanel.js';
import { cleanup, render, waitFor } from '@/test/render.js';
import { getMapWebglVerdict, markMapWebglUnsupported, resetMapWebglSupportForTests } from '@/lib/geo/map-webgl-support.js';
import { readSiteLocationReference, siteLocationDisagreement } from '@/lib/geo/site-location-disagreement.js';
import { reprojectPointToLatLon } from '@/lib/geo/reproject.js';
import { AnalysisToolbar } from './AnalysisToolbar.js';
import { LocationMap } from './LocationMap.js';
import { LocationMap as GatedLocationMap } from './location-map-gate.js';
import { resetFeaturesForTest } from '@/lib/features';
import * as arcgis from '@/lib/geo/arcgis-placement';
import { resolveProductOriginMeters } from '@/lib/geo/product-origin.js';
import { displayStoreyElevationMeters } from '@/lib/geo/storey-elevation.js';

// #7666: a real STEP parse, not a mocked getter. The reference values are the
// reporter's PROJ9/QGIS oracle in #7658. This minimal fixture states only the
// placement/angle invariants and makes no claim to be an authoring-tool model.
async function siteStore(options: {
  latitude?: string; longitude?: string; position?: string; parent?: string;
  unit?: string; cycle?: boolean; multiple?: boolean; missingPlacement?: boolean;
  axis?: string; refDirection?: string; direction?: string; parent2D?: boolean; withStorey?: boolean;
} = {}) {
  const source = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('Proj0000000000000000001',$,'P',$,$,$,$,(#10),#20);
#10=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,$,$);
#20=IFCUNITASSIGNMENT((#21));
#21=IFCSIUNIT(*,.LENGTHUNIT.,${options.unit ?? '$'},.METRE.);
#30=IFCCARTESIANPOINT((${options.parent ?? (options.parent2D ? '0.,0.' : '0.,0.,0.')}));
#31=${options.direction ?? 'IFCDIRECTION((0.,1.,0.))'};
#32=${options.parent2D ? `IFCAXIS2PLACEMENT2D(#30,${options.refDirection ?? '#31'})` : `IFCAXIS2PLACEMENT3D(#30,${options.axis ?? '$'},${options.refDirection ?? '#31'})`};
#33=IFCLOCALPLACEMENT(${options.cycle ? '#36' : '$'},#32);
#34=IFCCARTESIANPOINT((${options.position ?? '0.,0.,0.'}));
#35=IFCAXIS2PLACEMENT3D(#34,$,$);
#36=IFCLOCALPLACEMENT(#33,#35);
#40=IFCSITE('Site000000000000000001',$,'Site',$,$,${options.missingPlacement ? '$' : '#36'},$,$,.ELEMENT.,${options.latitude ?? '(50,25,51,826800)'},${options.longitude ?? '(7,31,16,129200)'},0.,$,$);
${options.multiple ? "#41=IFCSITE('Site000000000000000002',$,'Other',$,$,#36,$,$,.ELEMENT.,(51,0,0),(8,0,0),0.,$,$);" : ''}
${options.withStorey ? "#42=IFCBUILDINGSTOREY('Story00000000000000001',$,'Storey',$,$,#36,$,$,.ELEMENT.,123.);" : ''}
ENDSEC;
END-ISO-10303-21;`;
  return new IfcParser().parseColumnar(new TextEncoder().encode(source).buffer as ArrayBuffer, { disableWorkerScan: true });
}

const conversion: MapConversion = { id: 50, sourceCRS: 10, targetCRS: 51,
  eastings: 3395000, northings: 5589400, orthogonalHeight: 0 };
const crs: ProjectedCRS = { id: 51, name: 'EPSG:9933', mapUnitScale: 1 };
const originalFetch = globalThis.fetch;
const originalState = useViewerStore.getState();
afterEach(() => { cleanup(); resetMapWebglSupportForTests(); globalThis.fetch = originalFetch; useViewerStore.setState(originalState, true); });

it('disables saved locations, Quick Look and placement maps when the host disallows third-party requests', () => {
  resetFeaturesForTest({ default: 'all', disable: ['privacy.third-party'] });
  try {
    const ui = render(<>
      <GatedLocationMap mapConversion={conversion} projectedCRS={crs} />
      <GatedLocationMap mapConversion={conversion} projectedCRS={crs} previewRing={[[1, 2], [1, 3], [2, 3], [1, 2]]} />
      <GatedLocationMap mapConversion={conversion} projectedCRS={crs} startPicking editable />
    </>);
    assert.equal(ui.childElementCount, 0);
    assert.equal(getMapWebglVerdict(), null);
  } finally {
    resetFeaturesForTest();
  }
});

it('starts both city and CRS drafts in ArcGIS 2D without offering an unplaced 3D scene or probing offscreen', async () => {
  useViewerStore.setState({ loading: false });
  const ui = render(<>
    <GatedLocationMap mapConversion={conversion} projectedCRS={crs} editable startPicking />
    <GatedLocationMap mapConversion={conversion} projectedCRS={crs} editable onPinChange={() => {}} />
  </>);
  await waitFor(() => ui.querySelectorAll('fieldset').length === 2, 'both placement maps become available');
  for (const group of ui.querySelectorAll('fieldset')) {
    assert.deepEqual([...group.querySelectorAll('button')].map(b => [b.textContent, b.getAttribute('aria-pressed')]),
      [['ArcGIS 2D', 'true']]);
  }
  assert.equal(getMapWebglVerdict(), null);
});

it('offers only ArcGIS 3D and 2D by default in Quick Look without requiring an IFC mesh', async () => {
  useViewerStore.setState({ loading: false });
  const ui = render(<GatedLocationMap mapConversion={conversion} projectedCRS={crs}
    previewRing={[[1, 2], [1, 3], [2, 3], [1, 2]]} />);
  await waitFor(() => !!ui.querySelector('fieldset'), 'the envelope preview becomes available');
  assert.deepEqual([...ui.querySelectorAll('fieldset button')].map(b => b.textContent), ['ArcGIS 3D', 'ArcGIS 2D']);
  assert.equal(ui.querySelector('button[aria-pressed=true]')?.textContent, 'ArcGIS 3D');
});

it('shows one map before file information while keeping CRS controls below the statistics', async () => {
  const store = await siteStore();
  store.georeferencing = { hasGeoreference: true, source: 'mapConversion', mapConversion: conversion, projectedCRS: crs };
  const model = { ...fixtureModel('mapped'), ifcDataStore: store, loadedAt: 1, fileSize: 100 };
  useViewerStore.setState({ ...fixtureModels(model), loading: false });
  const ui = render(<ModelMetadataPanel model={model} />);
  await waitFor(() => ui.textContent?.includes('ArcGIS 3D') === true, 'the model summary offers the preview');
  const maps = ui.querySelectorAll('fieldset[aria-label="Location"]');
  const file = ui.querySelector('[title="File Size"]');
  const count = ui.querySelector('[title="Total Entities"]');
  const crsButton = [...ui.querySelectorAll('button')].find(button => button.textContent?.includes('Projected CRS'));
  assert.equal(maps.length, 1);
  assert.ok(file && count && crsButton);
  assert.ok(maps[0].compareDocumentPosition(file) & Node.DOCUMENT_POSITION_FOLLOWING);
  assert.ok(count.compareDocumentPosition(crsButton) & Node.DOCUMENT_POSITION_FOLLOWING);
});

it('keeps an offscreen ArcGIS preview idle but starts it on keyboard focus', async t => {
  t.mock.method(HTMLCanvasElement.prototype, 'getContext', () => null);
  useViewerStore.setState({ loading: false });
  const ui = render(<GatedLocationMap mapConversion={conversion} projectedCRS={{ ...crs, name: 'EPSG:32632' }} />);
  const selected = () => ui.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
  await waitFor(() => selected() !== null || getMapWebglVerdict() !== null, 'the scene has settled');
  assert.equal(getMapWebglVerdict(), null, 'no WebGL context requested before the map enters view');
  const button = selected();
  assert.ok(button);
  assert.equal(button.textContent, 'ArcGIS 3D');
  act(() => button.focus());
  assert.equal(getMapWebglVerdict()?.supported, false, 'keyboard users reach the same WebGL capability gate');
});

it('clears a pending scene measurement without reporting an ArcGIS cancellation as a placement failure', async t => {
  const logged = t.mock.method(console, 'error', () => undefined);
  let pending = deferred<never>();
  const view = { analyses: new Collection<Analysis>(), whenAnalysisView: () => pending.promise };
  const ui = render(<AnalysisToolbar view={view} />);
  const distance = ui.querySelector<HTMLButtonElement>('button[title="Distance"]');
  const clear = [...ui.querySelectorAll('button')].find(button => button.textContent === 'Clear');
  assert.ok(distance && clear);
  act(() => distance.click());
  assert.equal(distance.getAttribute('aria-pressed'), 'true');
  act(() => clear.click());
  await act(async () => pending.reject(createAbortError()));
  assert.equal(distance.getAttribute('aria-pressed'), 'false');
  assert.equal(logged.mock.callCount(), 0);

  pending = deferred<never>();
  const failure = new Error('Could not start measurement');
  act(() => distance.click());
  await act(async () => pending.reject(failure));
  assert.deepEqual(logged.mock.calls.map(call => call.arguments[1]), [failure]);
});

it('ArcGIS uses the selected IfcSite for a placeholder operation but honors a real edited origin', async () => {
  const dataStore = await siteStore({ latitude: '(40,45,0)', longitude: '(-73,-59,0)' });
  const projectedCRS = { id: 51, name: 'EPSG:32632', mapUnitScale: 1 };
  const empty = { ...conversion, eastings: 0, northings: 0 };
  const site = await arcgis.resolveArcgisPlacement({ dataStore, projectedCRS, mapConversion: empty });
  assert.equal(site?.lat, 40.75);
  assert.equal(site?.lon, -(73 + 59 / 60));
  const edited = await arcgis.resolveArcgisPlacement({
    dataStore, projectedCRS, mapConversion: { ...empty, eastings: 500000, xAxisAbscissa: 0, xAxisOrdinate: 1 },
  });
  assert.ok(edited && Math.abs(edited.lon - 9) < 1e-6);
  assert.equal(edited.headingDeg, 90);
  assert.equal(await arcgis.resolveArcgisPlacement({ siteLocation: true, mapConversion: empty }), null);
});

it('compares the full storey placement, not its relative Elevation or the upper-storey rendering origin', async () => {
  const dataStore = await siteStore({ position: '0.,0.,1600.', withStorey: true });
  const frame = {
    hasLargeCoordinates: true, siteOrigin: { x: 0, y: 0, z: 1600 },
    wasmRtcOffset: { x: 0, y: 0, z: 1630 }, originShift: { x: 0, y: 2, z: 0 },
    originalBounds: { min: { x: 0, y: -35, z: 0 }, max: { x: 20, y: 5, z: 30 } },
    shiftedBounds: { min: { x: 0, y: -37, z: 0 }, max: { x: 20, y: 3, z: 30 } },
  };
  const input = { dataStore, coordinateInfo: frame, mapConversion: { ...conversion, eastings: 0, northings: 0 }, projectedCRS: crs };
  const placement = await arcgis.resolveArcgisPlacement(input);
  assert.ok(placement);
  const source = arcgis.sceneElevationSource(placement, input);
  assert.equal(source.referenceHeight, 1600);
  assert.deepEqual(source.storeys, [{ name: 'Storey', height: 1600 }]);
  assert.equal(arcgis.elevationShift(source, 0, 1599.75, 'storey', 0, 0), -0.25);
  assert.equal(arcgis.elevationShift(source, 0, 1599.75, 'storey', 0, -2), -2.25);
  assert.equal(arcgis.elevationShift(source, 0, 1599.75, 'ifc', 0, 0), 0);
  assert.equal(source.storeys[0].height, 1600);
});

it('keeps terrain, original placement, and IFC distinct on civil models including sea level and missing terrain', () => {
  const source = { reference: 'origin' as const, referenceHeight: 12, storeys: [], edited: false };
  assert.equal(arcgis.elevationShift(source, 5, 0, 'terrain', -1, 1), -11);
  assert.equal(arcgis.elevationShift(source, 5, 0, 'storey', -1, 0), null);
  assert.equal(arcgis.elevationShift(source, 5, null, 'terrain', -1, 0), null);
  assert.equal(arcgis.elevationShift(source, 5, null, 'original', -1, 0), 5);
  assert.equal(arcgis.elevationShift(source, 5, null, 'ifc', -1, -3), -3);
  assert.equal(arcgis.elevationShift(source, 5, 0, 'ifc', -1, NaN), null);
});

it('#7666 DB_REF oracle stays quiet; a genuine 100m disagreement appears and clears on model/CRS edits', async () => {
  markMapWebglUnsupported('probe_no_context');
  const store = await siteStore();
  let change!: (next: { dataStore?: IfcDataStore; mapConversion: MapConversion; projectedCRS: ProjectedCRS }) => void;
  function Panel() {
    const [input, setInput] = useState<{ dataStore?: IfcDataStore; mapConversion: MapConversion; projectedCRS: ProjectedCRS }>({ dataStore: store, mapConversion: conversion, projectedCRS: crs });
    change = setInput;
    return <LocationMap {...input} />;
  }
  const ui = render(<Panel />);
  await waitFor(() => ui.querySelector('a[href*="google.com/maps"]') !== null, 'real DB_REF origin resolves');
  assert.equal(ui.querySelector('output'), null, 'the corrected datum agrees with the independent PROJ oracle');
  const shifted = { ...conversion, eastings: conversion.eastings + 100 };
  act(() => change({ dataStore: store, mapConversion: shifted, projectedCRS: crs }));
  await waitFor(() => ui.textContent?.includes('IfcSite RefLatitude/RefLongitude differs') === true, 'a genuine disagreement is visible');
  assert.match(ui.querySelector('output')!.textContent!, /about 100 m/);
  assert.match(ui.textContent!, /datum in the source model/);
  act(() => change({ dataStore: store, mapConversion: shifted, projectedCRS: { ...crs, name: 'Unresolvable custom CRS' } }));
  await waitFor(() => ui.textContent?.includes('Could not resolve projection') === true, 'unresolved CRS settles');
  assert.equal(ui.querySelector('output'), null);
  act(() => change({ dataStore: store, mapConversion: shifted, projectedCRS: crs }));
  await waitFor(() => ui.querySelector('output') !== null, 'diagnostic recovers');
  act(() => change({ dataStore: undefined, mapConversion: shifted, projectedCRS: crs }));
  await waitFor(() => ui.querySelector('a[href*="google.com/maps"]') !== null, 'replacement without site resolves');
  assert.equal(ui.querySelector('output'), null, 'another model cannot inherit the site diagnostic');
});

it('#7666 transforms the nested site origin with parent rotation, mm project units, map feet and scaled axes', async () => {
  // Parent rotates local (3000,4000)mm to (-4,3)m, then adds (10,20)m.
  const store = await siteStore({ unit: '.MILLI.', parent: '10000.,20000.,0.', position: '3000.,4000.,0.' });
  const reference = readSiteLocationReference(store)!;
  assert.deepEqual(reference.origin, { x: 6, y: 23, z: 0 });
  // Map rotation (0,2) normalizes to (0,1); Scale bridges mm->feet and
  // FactorX/Y scale (6,23)m to (12,69)m, rotated to (-69,12)m.
  const feet = { ...crs, name: 'EPSG:32632', mapUnitScale: 0.3048 };
  const scaled = { ...conversion, eastings: 500000 / 0.3048, northings: 4000000 / 0.3048,
    scale: 0.001 / 0.3048, xAxisAbscissa: 0, xAxisOrdinate: 2, factorX: 2, factorY: 3 };
  const origin = await reprojectPointToLatLon(scaled.eastings, scaled.northings, feet, 0.001);
  const placed = await reprojectPointToLatLon((500000 - 69) / 0.3048, (4000000 + 12) / 0.3048, feet, 0.001);
  assert.ok(origin && placed);
  assert.equal(await siteLocationDisagreement({ ...reference, location: placed }, origin, scaled, feet, 0.001), null);
  assert.ok((await siteLocationDisagreement({ ...reference, location: origin }, origin, scaled, feet, 0.001))! > 69,
    'raw MapConversion E/N is not the site origin');
});

it('#7666 whole-second angles admit their rounding error while millionths retain a five-metre floor', async () => {
  const coarse = readSiteLocationReference(await siteStore({ latitude: '(50,25,52)', longitude: '(7,31,16)' }))!;
  const fine = readSiteLocationReference(await siteStore())!;
  const origin = await reprojectPointToLatLon(conversion.eastings, conversion.northings, crs);
  assert.ok(origin);
  assert.equal(await siteLocationDisagreement(coarse, origin, conversion, crs, 1), null,
    'whole-second rounding of the reported oracle must not trigger');
  assert.ok(coarse.precisionMetres > 15);
  assert.ok(fine.precisionMetres < 0.001);
  for (const [metres, expected] of [[4, false], [6, true], [30, true]] as const) {
    const location = { ...origin, lat: origin.lat + metres / 6371000 * 180 / Math.PI };
    const distance = await siteLocationDisagreement({ ...fine, location }, origin, conversion, crs, 1);
    assert.equal(distance !== null, expected);
  }
  const far = { ...origin, lat: origin.lat + 40 / 6371000 * 180 / Math.PI };
  assert.ok((await siteLocationDisagreement({ ...coarse, location: far }, origin, conversion, crs, 1))! >= 39);
});

it('#7666 placeholders, missing/malformed angles, ambiguous sites and broken placement chains cannot invent a warning', async () => {
  for (const options of [
    { latitude: '(0,0,0)', longitude: '(0,0,0)' },
    { latitude: '(0,0,0,0)', longitude: '(0,0,0,0)' },
    { latitude: '$' }, { longitude: '(181,0,0)' }, { latitude: '(50,60,0)' },
    { latitude: '(50,$,0)' }, { cycle: true }, { multiple: true }, { missingPlacement: true },
  ]) assert.equal(readSiteLocationReference(await siteStore(options)), undefined, JSON.stringify(options));
  const signed = readSiteLocationReference(await siteStore({ latitude: '(0,-30,0)', longitude: '(-7,-31,-16,-129200)' }))!;
  assert.equal(signed.location.lat, -0.5);
  assert.ok(Math.abs(signed.location.lon + 7.521147) < 1e-10);
});

it('#7666 neutral map operations stay quiet even before geometry metadata is available', async () => {
  markMapWebglUnsupported('probe_no_context');
  const store = await siteStore();
  const ui = render(<LocationMap dataStore={store} mapConversion={{ ...conversion, eastings: 0, northings: 0 }}
    projectedCRS={{ ...crs, name: 'EPSG:32632' }} />);
  await waitFor(() => ui.querySelector('a[href*="google.com/maps"]') !== null, 'neutral origin resolves');
  assert.equal(ui.querySelector('output'), null, 'UTM zero must not compare the site against the equator');
});

it('#7666 a pending old site comparison cannot write into a replacement model', async () => {
  markMapWebglUnsupported('probe_no_context');
  const store = await siteStore();
  let release!: (response: Response) => void;
  let requested = false;
  const response = new Promise<Response>(resolve => { release = resolve; });
  globalThis.fetch = async () => { requested = true; return response; };
  let replace!: () => void;
  function Panel() {
    const [old, setOld] = useState(true);
    replace = () => setOld(false);
    return <LocationMap dataStore={old ? store : undefined} mapConversion={conversion}
      projectedCRS={old ? { ...crs, name: 'EPSG:9997666' } : crs} />;
  }
  const ui = render(<Panel />);
  await waitFor(() => requested, 'old projection request started');
  act(replace);
  await waitFor(() => ui.querySelector('a[href*="google.com/maps"]') !== null, 'replacement origin resolves');
  await act(async () => {
    release(new Response('+proj=tmerc +lat_0=0 +lon_0=9 +k=1 +x_0=3500000 +y_0=0 +ellps=bessel +units=m +no_defs'));
    await response;
  });
  assert.equal(ui.querySelector('output'), null);
});

it('#7666 the georeferencing panel compares only its own model in a federation of one or many', async () => {
  markMapWebglUnsupported('probe_no_context');
  const store = await siteStore();
  const placeholder = await siteStore({ latitude: '(0,0,0)', longitude: '(0,0,0)' });
  const georef = { hasGeoreference: true, source: 'mapConversion' as const,
    mapConversion: { ...conversion, eastings: conversion.eastings + 100 }, projectedCRS: crs };
  for (const federated of [false, true]) {
    useViewerStore.setState({
      ...fixtureModels({ ...fixtureModel('site'), ifcDataStore: store },
        ...(federated ? [{ ...fixtureModel('other', { idOffset: 1_000_000 }), ifcDataStore: placeholder }] : [])),
      georefMutations: new Map(),
    });
    const ui = render(<GeoreferencingPanel georef={georef} modelId="site" schemaVersion="IFC4" />);
    await waitFor(() => ui.textContent?.includes('about 100 m') === true, 'the selected model site reaches the map');
    cleanup();
    if (federated) {
      const other = render(<GeoreferencingPanel georef={georef} modelId="other" schemaVersion="IFC4" />);
      await waitFor(() => other.querySelector('a[href*="google.com/maps"]') !== null, 'the other model resolves');
      assert.equal(other.querySelector('output'), null, 'a site in another model must not leak into this panel');
      cleanup();
    }
  }
});

it('#7892 an explicit missing parent RefDirection cannot produce a site warning from a guessed origin', async () => {
  markMapWebglUnsupported('probe_no_context');
  const store = await siteStore({ position: '100.,0.,0.', refDirection: '#999' });
  const ui = render(<LocationMap dataStore={store} mapConversion={conversion} projectedCRS={crs} />);
  await waitFor(() => ui.querySelector('a[href*="google.com/maps"]') !== null, 'the independent declared origin resolves');
  assert.equal(ui.querySelector('output')?.textContent ?? null, null, 'unresolved RefDirection must not generate a guessed 100m discrepancy');
  assert.equal(readSiteLocationReference(store), undefined);
});
it('#7892 site admission refuses invalid explicit Axis/RefDirection, while storey display retains tolerance', async () => {
  const invalid = [
    { refDirection: '#999' }, { axis: '#999' },
    { refDirection: '#30' }, { axis: '#30' }, // CartesianPoint has a numeric tuple but is not IfcDirection.
    { direction: 'IFCCARTESIANPOINT((0.,1.,0.))' }, // Nonzero wrong-class tuples must not pass as directions.
    { axis: '#31', refDirection: '$', direction: 'IFCCARTESIANPOINT((0.,0.,1.))' },
    { direction: 'IFCDIRECTION((0.,0.,0.))' },
    { direction: 'IFCDIRECTION((0.,$,1.))' },
    { direction: 'IFCDIRECTION((1.,0.))' }, // A 2D direction cannot define this 3D frame.
    { direction: 'IFCDIRECTION((0.,0.,1.))' }, // Explicit X parallel to default Z.
    { axis: '#31', direction: 'IFCDIRECTION((0.,0.,0.))' },
    { axis: '#31', direction: 'IFCDIRECTION((0.,$,1.))' },
    { axis: '#31', refDirection: '$', direction: 'IFCDIRECTION((1.,0.))' },
    { parent2D: true, refDirection: '#999' }, { parent2D: true, refDirection: '#30' },
    { parent2D: true, direction: 'IFCDIRECTION((0.,0.))' },
    { parent2D: true, direction: 'IFCDIRECTION((1.,0.,0.))' },
  ];
  for (const options of invalid) {
    const store = await siteStore({ ...options, position: '100.,0.,7.', withStorey: true });
    assert.equal(readSiteLocationReference(store), undefined, JSON.stringify(options));
    assert.ok(resolveProductOriginMeters(store, 40), 'display still permits its existing direction fallback');
    // This parsed storey shares the site's placed origin, independently of its authored Elevation=123.
    const expectedHeight = options.axis === '#31' && options.direction === 'IFCDIRECTION((1.,0.))' ? 0 : 7;
    assert.equal(displayStoreyElevationMeters(123, null, store, 42), expectedHeight,
      'the tolerant display path must retain the placed height instead of reverting to a relative elevation');
  }
});
it('#7892 omitted directions keep IFC defaults, including tilted Axis and 2D frames', async () => {
  for (const options of [
    { axis: '$', refDirection: '$' },
    { axis: '#31', refDirection: '$', direction: 'IFCDIRECTION((0.,1.,0.))' },
    { parent2D: true, refDirection: '$' },
    { parent2D: true, direction: 'IFCDIRECTION((0.,1.))' },
  ]) {
    const store = await siteStore({ ...options, position: '100.,0.,7.' });
    const reference = readSiteLocationReference(store);
    assert.ok(reference, JSON.stringify(options));
    assert.deepEqual(reference.origin, resolveProductOriginMeters(store, 40),
      'valid defaulted frames must agree with the existing display calculation');
  }
});
