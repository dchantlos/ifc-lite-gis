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
import { click, settle, waitFor } from '@/test/render.js';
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
  assert.equal(bar.querySelector('input[value="map"]'), null);
  await waitFor(() => !!ui.querySelector('[title="VerticalDatum"]'), 'offline inspector');
  assert.equal(ui.querySelector('fieldset[aria-label="Location"]'), null);
  click(button(bar, 'Data validation'));
  assert.equal(useViewerStore.getState().sidebarActivePanel, 'validation');
  await settle();
});
