/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import assert from 'node:assert/strict';
import { it } from 'node:test';
import WebScene from '@arcgis/core/WebScene.js';
import Graphic from '@arcgis/core/Graphic.js';
import Collection from '@arcgis/core/core/Collection.js';
import Point from '@arcgis/core/geometry/Point.js';
import Polygon from '@arcgis/core/geometry/Polygon.js';
import ArcgisMap from '@arcgis/core/Map.js';
import Mesh from '@arcgis/core/geometry/Mesh.js';
import SceneLayer from '@arcgis/core/layers/SceneLayer.js';
import VectorTileLayer from '@arcgis/core/layers/VectorTileLayer.js';
import FillSymbol3DLayer from '@arcgis/core/symbols/FillSymbol3DLayer.js';
import { previewBasemap, previewMeshSymbol, updatePreviewTheme } from './arcgis-preview.js';

it('keeps 3D buildings out of MapView and restyles the existing 2D envelope without moving it', () => {
  const map = new ArcgisMap({ basemap: previewBasemap('light', '2d') });
  const polygon = new Polygon({ rings: [[[103, 1], [103, 2], [104, 2], [104, 1], [103, 1]]] });
  const bounds = new Graphic({ geometry: polygon });
  const view = { map, graphics: new Collection([bounds]), type: '2d' } as const;
  const appearance = () => {
    const base = map.basemap!;
    assert.ok(!base.baseLayers.some(layer => layer instanceof SceneLayer));
    assert.equal(bounds.geometry, polygon);
    assert.equal(bounds.symbol?.type, 'simple-fill');
    return bounds.symbol.outline?.color?.toHex();
  };
  try {
    updatePreviewTheme(view, 'dark');
    const dark = appearance();
    updatePreviewTheme(view, 'light', 'streets-vector');
    assert.notEqual(appearance(), dark);
    updatePreviewTheme(view, 'light', 'satellite');
    assert.equal(appearance(), dark);
  } finally {
    map.destroy();
  }
});

it('changes the label-free map and IFC highlight together without replacing the geometry or its pin', () => {
  const dark = previewBasemap('dark');
  const map = new WebScene({ basemap: dark });
  const point = new Point({ longitude: 103, latitude: 1 });
  const mesh = Mesh.createBox(point);
  const model = new Graphic({ geometry: mesh, symbol: previewMeshSymbol(dark) });
  const pin = new Graphic({ geometry: point });
  const graphics = new Collection([model, pin]);
  function appearance() {
    const base = map.basemap!;
    assert.equal(base.referenceLayers.length, 0);
    const layers = base.baseLayers.toArray();
    const canvas = layers.find(layer => layer instanceof VectorTileLayer);
    assert.ok(canvas?.portalItem);
    const context = layers.filter(layer => layer instanceof SceneLayer);
    assert.equal(context.length, 1);
    assert.equal(context[0].labelsVisible, false);
    assert.equal(model.symbol?.type, 'mesh-3d');
    const fill = model.symbol.symbolLayers.getItemAt(0);
    assert.ok(fill instanceof FillSymbol3DLayer && fill.material?.color);
    return { canvas: canvas.portalItem.id, color: fill.material.color.toHex() };
  }
  try {
    const before = appearance();
    updatePreviewTheme({ map, graphics }, 'light');
    const after = appearance();
    assert.notEqual(after.canvas, before.canvas);
    assert.notEqual(after.color, before.color);
    assert.equal(model.geometry, mesh);
    assert.equal(pin.symbol, null);
    assert.ok(dark.destroyed);
  } finally {
    map.destroy();
  }
});
