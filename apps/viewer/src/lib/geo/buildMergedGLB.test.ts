/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { MeshData } from '@ifc-lite/geometry';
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
  const glb = buildMergedGLB([west, east], { x: 700, z: -210 });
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
  const glb = buildMergedGLB([roadSection(1)], { x: 8, z: 4 });
  const jsonSize = new DataView(glb).getUint32(12, true);
  assert.deepEqual([...new Float32Array(glb, 28 + jsonSize, 3)], [-18, 0, -4]);
});
