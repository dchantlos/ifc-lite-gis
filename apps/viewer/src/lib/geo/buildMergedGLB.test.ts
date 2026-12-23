/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { MeshData } from '@ifc-lite/geometry';
import { resolveArcgisPlacement } from './arcgis-placement.js';
import { buildMergedGLB } from './buildMergedGLB.js';

function roadSection(expressId: number, origin?: MeshData['origin']): MeshData {
  return {
    expressId, origin, ifcType: 'IfcSlab', color: [0.7, 0.7, 0.7, 1],
    positions: new Float32Array([-10, 0, 0, 10, 0, 0, 0, 1, 1]),
    normals: new Float32Array(9), indices: new Uint32Array([0, 1, 2]),
  };
}

it('keeps local road sections separated and elevated around the ArcGIS map pivot', () => {
  const west = roadSection(1, [100, 8, -20]);
  const east = roadSection(2, [1300, 18, -400]);
  const glb = buildMergedGLB([west, east], { x: 700, y: 0, z: -210 });
  const jsonSize = new DataView(glb).getUint32(12, true);
  const { accessors } = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonSize)));
  const positions = new Float32Array(glb, 28 + jsonSize, 18);
  assert.deepEqual(positions.subarray(0, 3), new Float32Array([-610, 8, 190]));
  assert.deepEqual(positions.subarray(9, 12), new Float32Array([590, 18, -190]));
  assert.deepEqual(accessors[0].min, [-610, 8, -190]);
  assert.deepEqual(accessors[0].max, [610, 19, 191]);
  assert.deepEqual(west.origin, [100, 8, -20]);
});

it('subtracts the horizontal pivot only once for meshes with world-space vertices', () => {
  const glb = buildMergedGLB([roadSection(1)], { x: 8, y: 0, z: 4 });
  const jsonSize = new DataView(glb).getUint32(12, true);
  assert.deepEqual([...new Float32Array(glb, 28 + jsonSize, 3)], [-18, 0, -4]);
});

it('places the site datum, not the upper-storey render origin, at its surveyed elevation', async () => {
  const bounds = { min: { x: -20, y: -40, z: -30 }, max: { x: 20, y: 10, z: 30 } };
  const placement = await resolveArcgisPlacement({
    siteLocation: true,
    mapConversion: { id: 1, sourceCRS: 0, targetCRS: 1, eastings: -105, northings: 40, orthogonalHeight: 0 },
    lengthUnitScale: 0.3048,
    coordinateInfo: {
      originalBounds: bounds, shiftedBounds: bounds, hasLargeCoordinates: false,
      siteOrigin: { x: 900000, y: 510000, z: 1600 },
      wasmRtcOffset: { x: 900040, y: 509910, z: 1632 },
      originShift: { x: 0, y: 0, z: 0 },
    },
  });
  assert.ok(placement);
  const ground = roadSection(1, [0, -32, 0]);
  const basement = roadSection(2, [0, -36, 0]);
  const glb = buildMergedGLB([ground, basement], placement.pivot);
  const positions = new Float32Array(glb, 28 + new DataView(glb).getUint32(12, true), 18);
  assert.deepEqual([...positions.subarray(0, 3)], [30, 0, 90]);
  assert.equal(positions[1] + placement.elevation, 1600);
  assert.equal(positions[10] + placement.elevation, 1596);
  assert.equal(placement.clampToTerrain, false);
});

it('keeps a local elevated deck above terrain when the renderer has shifted vertically', async () => {
  const placement = await resolveArcgisPlacement({
    mapConversion: { id: 1, sourceCRS: 2, targetCRS: 3, eastings: 500000, northings: 5500000, orthogonalHeight: 0 },
    projectedCRS: { id: 3, name: 'EPSG:32632', mapUnitScale: 1 },
    coordinateInfo: {
      originalBounds: { min: { x: 0, y: -5, z: 0 }, max: { x: 100, y: 25, z: 30 } },
      shiftedBounds: { min: { x: 0, y: -15, z: 0 }, max: { x: 100, y: 15, z: 30 } },
      hasLargeCoordinates: true, originShift: { x: 0, y: 10, z: 0 },
    },
  });
  assert.ok(placement);
  const glb = buildMergedGLB([roadSection(1, [50, 8, 15])], placement.pivot);
  const first = new Float32Array(glb, 28 + new DataView(glb).getUint32(12, true), 3);
  assert.deepEqual([...first], [-10, 18, 0]);
  assert.equal(placement.clampToTerrain, true);
});
