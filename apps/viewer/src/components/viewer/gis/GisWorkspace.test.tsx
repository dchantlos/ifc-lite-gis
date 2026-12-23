/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import '@/test/setup-dom.js';
Object.assign(globalThis, { __APP_VERSION__: '0.0.0-test' });
import assert from 'node:assert/strict';
import { afterEach, beforeEach, it } from 'node:test';
import { act } from 'react';
import { resetFeaturesForTest } from '@/lib/features';
import { useViewerStore } from '@/store';
import { resetLayout } from '@/store/layoutReset';
import { toGlobalIdFromModels } from '@/store/globalId';
import { installLayout } from '@/test/dom-layout.js';
import { georefCheckFixture } from '@/test/georef-check-fixture.js';
import { parseStep } from '@/test/properties-panel-harness.js';
import { click, mouseDown, settle, type, waitFor } from '@/test/render.js';
import { fixtureModel, fixtureModels } from '@/test/store-fixture.js';
import { renderViewerLayout } from '@/test/viewer-layout-harness.js';

const initial = useViewerStore.getState();
let restore: () => void;

beforeEach(() => {
  restore = installLayout();
  resetFeaturesForTest();
  resetLayout();
});
afterEach(() => {
  resetLayout();
  resetFeaturesForTest();
  useViewerStore.setState(initial, true);
  restore();
});

function button(root: Element, name: string) {
  const match = [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === name);
  assert.ok(match, `missing ${name}`);
  return match;
}

async function enter(ui: HTMLElement) {
  const gis = ui.querySelector('input[value="gis"]');
  assert.ok(gis);
  click(gis);
  const find = () => ui.querySelector<HTMLElement>('section[aria-label="GIS inspection"]');
  await waitFor(() => !!find(), 'GIS review bar');
  return find()!;
}

async function inspect(bar: HTMLElement) {
  const open = [...bar.querySelectorAll('button')].find(b => b.textContent?.includes('Spatial reference'));
  assert.ok(open);
  click(open);
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  await waitFor(() => !!dialog()?.querySelector('[role="tab"]'), 'spatial reference inspector');
  return dialog()!;
}

it('inspects the selected IFC, not the active file, and compares survey control without changing the source', async () => {
  const [first, second] = await Promise.all([georefCheckFixture('no-georef'), georefCheckFixture('clean-lv95-mm')]);
  const ui = renderViewerLayout();
  const { models, activeModelId } = fixtureModels(
    { ...fixtureModel('first'), name: 'local.ifc', ifcDataStore: first, loadedAt: 1, maxExpressId: 100 },
    { ...fixtureModel('second', { idOffset: 1_000_000 }), name: 'survey.ifc', ifcDataStore: second,
      loadedAt: 2, maxExpressId: 100, sourceContentHash: 'survey-revision' },
  );
  const ref = { modelId: 'second', expressId: 24 };
  act(() => useViewerStore.setState({ models, activeModelId, ifcDataStore: first,
    selectedEntity: ref, selectedEntityId: toGlobalIdFromModels(models, ref.modelId, ref.expressId) }));
  const dialog = await inspect(await enter(ui));
  assert.match(dialog.textContent ?? '', /survey\.ifc/);
  assert.match(dialog.textContent ?? '', /EPSG:2056/);
  assert.match(dialog.textContent ?? '', /EPSG:5728/);
  mouseDown(button(dialog, 'Placement'));
  assert.match(dialog.textContent ?? '', /survey-revision/);
  mouseDown(button(dialog, 'Survey control'));
  const input = (name: string) => dialog.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  type(input('x'), '10');
  type(input('e'), '2600013');
  type(input('n'), '1199654');
  type(input('height'), '538');
  click(button(dialog, 'Compare point'));
  const row = dialog.querySelector('tbody tr');
  assert.ok(row);
  assert.deepEqual([...row.querySelectorAll('td')].map(cell => cell.textContent).slice(0, 4), ['-3 m', '-4 m', '5 m', '2 m']);
  assert.deepEqual(useViewerStore.getState().selectedEntity, ref);
  assert.equal(useViewerStore.getState().activeModelId, 'first');
  assert.equal(useViewerStore.getState().georefMutations.size, 0);
});

it('distinguishes the two foot definitions at a placed site without reporting a survey error', async () => {
  const store = await parseStep(`ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('0AAAAAAAAAAAAAAAAAAAAA',$,'Test',$,$,$,$,(#10),#4);
#3=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#4=IFCUNITASSIGNMENT((#5));
#5=IFCCONVERSIONBASEDUNIT(#6,.LENGTHUNIT.,'FOOT',#7);
#6=IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0);
#7=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.3048),#3);
#10=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#12,$);
#11=IFCCARTESIANPOINT((0.,0.,0.));
#12=IFCAXIS2PLACEMENT3D(#11,$,$);
#13=IFCCARTESIANPOINT((3000000.,1500000.,5000.));
#14=IFCAXIS2PLACEMENT3D(#13,$,$);
#15=IFCLOCALPLACEMENT($,#14);
#16=IFCSITE('0GeorefCheckSite000001',$,'Site',$,$,#15,$,$,.ELEMENT.,$,$,$,$,$);
#20=IFCPROJECTEDCRS('EPSG:2232',$,$,$,$,$,#5);
#21=IFCMAPCONVERSION(#10,#20,0.,0.,0.,1.,0.,1.);
ENDSEC;
END-ISO-10303-21;`);
  const ui = renderViewerLayout();
  const bar = await enter(ui);
  act(() => useViewerStore.setState({
    ...fixtureModels({ ...fixtureModel('foot'), ifcDataStore: store, loadedAt: 1 }), ifcDataStore: store,
  }));
  const dialog = await inspect(bar);
  assert.match(dialog.textContent ?? '', /International foot \(0\.3048 m\)/);
  assert.match(dialog.textContent ?? '', /US survey foot/);
  assert.match(dialog.textContent ?? '', /2\.045 m\. This is not a measured error/);
  mouseDown(button(dialog, 'Survey control'));
  assert.match(dialog.textContent ?? '', /No independent control points checked/);
  assert.equal(dialog.querySelector<HTMLInputElement>('input[name="z"]')?.valueAsNumber, 1524);
  await settle();
});

it('does not present an approximate IfcSite point as a declared projection or allow a grid residual', async () => {
  const store = await georefCheckFixture('site-only');
  const ui = renderViewerLayout();
  const bar = await enter(ui);
  act(() => useViewerStore.setState({
    ...fixtureModels({ ...fixtureModel('site'), ifcDataStore: store, loadedAt: 1 }), ifcDataStore: store,
  }));
  const dialog = await inspect(bar);
  assert.doesNotMatch(dialog.textContent ?? '', /EPSG:4326/);
  mouseDown(button(dialog, 'Survey control'));
  assert.match(dialog.textContent ?? '', /No usable projected transformation/);
  assert.equal(dialog.querySelector('form'), null);
  await settle();
});

it('uses the original rotated IFC frame, not the federation frame, and treats sidecars as evidence only', async () => {
  const store = await georefCheckFixture('clean-lv95-rotated');
  const ui = renderViewerLayout();
  const bar = await enter(ui);
  const box = { min: { x: -5, y: -2, z: -4 }, max: { x: 5, y: 2, z: 4 } };
  const coordinateInfo = {
    originShift: { x: 10, y: 20, z: -30 }, hasLargeCoordinates: true,
    wasmRtcOffset: { x: 100, y: 200, z: 300 }, shiftedBounds: box,
    originalBounds: { min: { x: 5, y: 18, z: -34 }, max: { x: 15, y: 22, z: -26 } },
  };
  act(() => useViewerStore.setState({
    ...fixtureModels({ ...fixtureModel('rotated'), loadedAt: 1, ifcDataStore: store,
      preAlignment: { coordinateInfo, positions: [], normals: [], origins: [], geometryAabbs: [], instancedGeometryAabbs: undefined },
      geometryResult: { meshes: [], totalVertices: 0, totalTriangles: 0,
        coordinateInfo: { ...coordinateInfo, wasmRtcOffset: { x: 9, y: 9, z: 9 } } },
    }), ifcDataStore: store,
  }));
  const dialog = await inspect(bar);
  assert.match(dialog.textContent ?? '', /10 m × 8 m × 4 m/);
  assert.match(dialog.textContent ?? '', /318 m – 322 m/);
  mouseDown(button(dialog, 'Placement'));
  assert.match(dialog.textContent ?? '', /110 · 230 · 320/);
  assert.match(dialog.textContent ?? '', /30°/);
  mouseDown(button(dialog, 'Reference files'));
  function choose(extension: string, content: string) {
    const input = dialog.querySelector<HTMLInputElement>(`input[accept=".${extension}"]`)!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([content], `site.${extension}`)] });
    act(() => { input.dispatchEvent(new window.Event('change', { bubbles: true })); });
  }
  choose('prj', 'PROJCS["Other",UNIT["Meter",1],AUTHORITY["EPSG","3414"]]');
  await waitFor(() => !!dialog.textContent?.includes('PRJ and model disagree'), 'conflicting horizontal reference');
  choose('wld3', '0,0,0 2,3,4\n10,0,0 12,3,4');
  await waitFor(() => !!dialog.textContent?.includes('10, 0, 0 → 12, 3, 4'), 'two WLD3 vectors');
  choose('wld3', '0,0,0 2,3,4\n10,0,0 12,3,NaN');
  await waitFor(() => !!dialog.textContent?.includes('Invalid .wld3'), 'invalid pair refused');
  assert.doesNotMatch(dialog.textContent ?? '', /10, 0, 0 → 12, 3, 4/);
  assert.equal(useViewerStore.getState().georefMutations.size, 0);
  await settle();
});

it('keeps selection and location distinct, scopes the map to the selected file and lists both files with overlapping ids', async () => {
  const [local, mapped] = await Promise.all([georefCheckFixture('crs-only'), georefCheckFixture('vertical-datum-missing')]);
  const { models, activeModelId } = fixtureModels(
    { ...fixtureModel('local'), name: 'local.ifc', loadedAt: 1, maxExpressId: 100, ifcDataStore: local },
    { ...fixtureModel('mapped', { idOffset: 1_000_000 }), name: 'mapped.ifc', loadedAt: 2, maxExpressId: 100, ifcDataStore: mapped },
  );
  const ref = { modelId: 'mapped', expressId: 24 };
  const id = toGlobalIdFromModels(models, ref.modelId, ref.expressId);
  const ids = new Set([id]);
  const ui = renderViewerLayout();
  act(() => useViewerStore.setState({ models, activeModelId, ifcDataStore: local, selectedEntity: ref, selectedEntityId: id, selectedEntityIds: ids }));
  const bar = await enter(ui);
  assert.match(bar.textContent ?? '', /EPSG:2056/);
  assert.equal(bar.querySelector<HTMLInputElement>('input[value="split"]')?.checked, true);
  assert.equal(button(bar, 'Selection').getAttribute('aria-pressed'), 'true');
  click(button(bar, 'Location'));
  await settle();
  await waitFor(() => !!ui.querySelector('[title="VerticalDatum"]'), 'vertical reference for the reviewed model');
  assert.match(ui.textContent ?? '', /Not specified/);
  assert.equal(useViewerStore.getState().activeModelId, 'local');
  assert.deepEqual(useViewerStore.getState().selectedEntity, ref);
  assert.deepEqual([...useViewerStore.getState().selectedEntityIds], [id]);
  click(button(bar, 'Selection'));
  await waitFor(() => !ui.querySelector('[title="VerticalDatum"]') && !!ui.textContent?.includes('Slab outline'), 'selected element');
  click(button(bar, 'Attribute tables'));
  const run = () => ui.querySelector('button[aria-label="Run list IFC identifiers"]');
  await waitFor(() => !!run(), 'identifier template');
  click(run()!);
  await waitFor(() => !!useViewerStore.getState().listResult, 'identifier results');
  assert.ok(ui.querySelector('button[aria-label="Showing all objects"]'), 'a GIS review starts from all matches, including hidden objects');
  const rows = useViewerStore.getState().listResult!.rows.filter(row => row.entityId === 24);
  assert.deepEqual(rows.map(row => row.values.slice(0, 4)), [
    ['local.ifc', '0GeorefCheckProxy00001', 'IfcBuildingElementProxy', 'Slab outline'],
    ['mapped.ifc', '0GeorefCheckProxy00001', 'IfcBuildingElementProxy', 'Slab outline'],
  ]);
  click(button(bar, 'Data validation'));
  assert.equal(useViewerStore.getState().sidebarActivePanel, 'validation');
  await waitFor(() => !!ui.textContent?.includes('IFC quality'), 'validation panel');
  click(button(ui, 'IFC quality'));
  await waitFor(() => !!ui.textContent?.includes('IfcMapConversion #27'), 'quality report for the selected model, not the active CRS-only file');
  assert.match(ui.textContent ?? '', /They do not establish suitability for a GIS dataset/);
  click(button(bar, 'BCF issues'));
  assert.equal(useViewerStore.getState().sidebarActivePanel, 'bcf');
  click(ui.querySelector('input[value="bim"]')!);
  assert.equal(useViewerStore.getState().listPanelVisible, false);
  assert.equal(useViewerStore.getState().selectedEntityId, id);
  await settle();
});

it('keeps offline location inspection available while withholding external maps and disabled panels', async () => {
  resetFeaturesForTest({ default: 'none', enable: ['check.validation'] });
  const ui = renderViewerLayout();
  const bar = await enter(ui);
  assert.match(bar.textContent ?? '', /Open an IFC/);
  const store = await georefCheckFixture('clean-lv95-mm');
  act(() => useViewerStore.setState({
    ...fixtureModels({ ...fixtureModel('one'), ifcDataStore: store, loadedAt: 1 }),
    ifcDataStore: store,
  }));
  await settle();
  assert.match(bar.textContent ?? '', /EPSG:2056/);
  assert.doesNotMatch(bar.textContent ?? '', /Attribute tables|BCF issues/);
  assert.equal(bar.querySelector('input[type="file"]'), null);
  assert.equal(bar.querySelector('input[value="map"]'), null);
  await waitFor(() => !!ui.querySelector('[title="VerticalDatum"]'), 'offline inspector');
  assert.equal(ui.querySelector('fieldset[aria-label="Location"]'), null);
  const dialog = await inspect(bar);
  assert.doesNotMatch(dialog.textContent ?? '', /Save report|Reference files/);
  click(button(dialog, 'Close'));
  await settle();
  click(button(bar, 'Data validation'));
  assert.equal(useViewerStore.getState().sidebarActivePanel, 'validation');
  await settle();
});
