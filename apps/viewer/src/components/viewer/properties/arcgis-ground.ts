/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type Extent from '@arcgis/core/geometry/Extent.js';
import Multipoint from '@arcgis/core/geometry/Multipoint.js';
import Point from '@arcgis/core/geometry/Point.js';
import ElevationLayer from '@arcgis/core/layers/ElevationLayer.js';
import type MapView from '@arcgis/core/views/MapView.js';
import type SceneView from '@arcgis/core/views/SceneView.js';
import { isFeatureEnabled } from '@/lib/features';
import type { LatLon } from '@/lib/geo/reproject';

// The SDK's default missing-cell value is zero, indistinguishable from sea level.
const NO_DATA = -99999;
const options = (signal: AbortSignal) => ({
  noDataValue: NO_DATA, returnSampleInfo: true, signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
});

function height(z: number | null | undefined, resolution?: number) {
  return z != null && Number.isFinite(z) && z !== NO_DATA && resolution !== -1 ? z : null;
}

export async function sampleGround(view: MapView | SceneView, { lat, lon }: LatLon, signal: AbortSignal) {
  const ground = view.map?.ground;
  if (!ground || !isFeatureEnabled('privacy.third-party')) return null;
  const point = new Point({ longitude: lon, latitude: lat, spatialReference: { wkid: 4326 } });
  const { geometry, sampleInfo } = await ground.queryElevation(point, options(signal));
  return height(geometry.z, sampleInfo?.[0]?.demResolution);
}

export interface TerrainProfile {
  eastWest: boolean;
  samples: (number | null)[];
  centre: number | null;
  resolution?: number;
  source?: string;
}

/** A single request along the longer map axis, including the exact centre of the displayed mesh. */
export async function sampleProfile(view: SceneView, bounds: Extent, signal: AbortSignal): Promise<TerrainProfile> {
  const ground = view.map?.ground;
  if (!ground?.layers.some(layer => layer.visible) || !isFeatureEnabled('privacy.third-party')) throw new Error('No terrain source available.');
  const request = options(signal);
  // ArcGIS caches a rejected layer.load() promise. Retry that same source without replacing the scene.
  for (const layer of ground.layers.toArray()) {
    if (!(layer instanceof ElevationLayer) || !layer.visible || layer.loadStatus !== 'failed' || !layer.url) continue;
    const replacement = new ElevationLayer({ url: layer.url, id: layer.id, title: layer.title });
    try {
      await replacement.load({ signal: request.signal });
      request.signal.throwIfAborted();
      const index = ground.layers.indexOf(layer);
      if (index < 0) throw new Error('The terrain source changed during sampling.');
      ground.layers.splice(index, 1, replacement);
    } catch (error) {
      replacement.destroy();
      throw error;
    }
    layer.destroy();
  }
  const { center, spatialReference, width, height: depth } = bounds;
  const eastWest = (spatialReference.isGeographic ? width * Math.cos(center.y * Math.PI / 180) : width) >= depth;
  const intervals = 32;
  const points = Array.from({ length: intervals + 1 }, (_, i) => {
    const f = i / intervals - 0.5;
    return eastWest ? [center.x + width * f, center.y] : [center.x, center.y + depth * f];
  });
  const line = new Multipoint({ spatialReference, points });
  const { geometry, sampleInfo } = await ground.queryElevation(line, request);
  const samples = geometry.points.map((p, i) => height(p[2], sampleInfo?.[i]?.demResolution));
  if (samples.length !== points.length) throw new Error('Incomplete terrain profile.');
  const cell = sampleInfo?.[intervals / 2];
  return { eastWest, samples, centre: samples[intervals / 2], resolution: cell?.demResolution, source: cell?.source?.title ?? undefined };
}
