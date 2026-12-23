/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import assert from 'node:assert/strict';
import { it } from 'node:test';
import { normalizeRoutePath, SCENE_VIEWER_PATH } from '@/route-path';
import { receiveScene, sceneLaunch, sendScene } from './arcgis-scene-transfer.js';

const placement = { lat: 1, lon: 103, elevation: 10, clampToTerrain: false, headingDeg: 0,
  pivot: { x: 0, y: -32, z: 0 }, reference: 'site', upScale: 1 } as const;

it('delivers each mesh to its own Pages popup without a window.opener', { timeout: 3000 }, async t => {
  const base = '/ifc-lite-gis/';
  const first = sceneLaunch(base);
  const second = sceneLaunch(base);
  const elevation = { reference: 'site' as const, referenceHeight: 10, lower: 4, upper: 36,
    edited: false, storeys: [{ name: 'B1', height: 6 }] };
  const url = new URL(first.url, 'https://example.github.io');
  assert.equal(url.pathname, `${base}scene-viewer/`);
  assert.equal(normalizeRoutePath(url.pathname, base), SCENE_VIEWER_PATH);
  assert.equal(url.search, '');
  const [, , b, a] = await Promise.all([
    sendScene(first.id, t.signal, async () => ({ placement, glb: new Blob(['first']), elevation, inspectElevation: true })),
    sendScene(second.id, t.signal, async () => ({ placement, glb: new Blob(['second']) })),
    receiveScene(new URL(second.url, url).hash, t.signal),
    receiveScene(url.hash, t.signal),
  ]);
  assert.equal(await a?.glb.text(), 'first');
  assert.deepEqual(a?.placement, placement);
  assert.deepEqual(a?.elevation, elevation);
  assert.equal(a?.inspectElevation, true);
  assert.equal(b?.elevation, undefined, 'a different scene must not inherit the first building’s levels');
  assert.equal(await b?.glb.text(), 'second');
});

it('surfaces a failed export to both tabs and leaves a standalone scene independent', { timeout: 3000 }, async t => {
  const { id, url } = sceneLaunch();
  assert.equal(await receiveScene('', t.signal), null);
  await Promise.all([
    assert.rejects(sendScene(id, t.signal, async () => { throw new Error('Export failed'); }), /Export failed/),
    assert.rejects(receiveScene(new URL(url, 'https://example.org').hash, t.signal), /Export failed/),
  ]);
});
