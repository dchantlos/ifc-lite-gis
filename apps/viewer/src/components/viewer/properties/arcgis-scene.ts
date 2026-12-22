/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import '@arcgis/core/assets/esri/themes/light/main.css';
import WebScene from '@arcgis/core/WebScene';
import SceneView from '@arcgis/core/views/SceneView';
import Graphic from '@arcgis/core/Graphic';
import Mesh from '@arcgis/core/geometry/Mesh';
import Point from '@arcgis/core/geometry/Point';
import { geographicToWebMercator } from '@arcgis/core/geometry/support/webMercatorUtils';
import type { ArcgisPlacement } from '@/lib/geo/arcgis-placement';

export const SCENE_READY = 'ifc-lite:scene-viewer-ready';
export const SCENE_PAYLOAD = 'ifc-lite:scene-payload';

export interface ScenePayload {
  placement: ArcgisPlacement;
  glb: ArrayBuffer;
}

export function createArcgisView(container: HTMLDivElement, preview: boolean) {
  // The fork's curated IFClite Basemap includes buildings, trees, labels and ground.
  const map = new WebScene({ portalItem: { id: '200b728276b34f6db53d787b98f20d14' } });
  return new SceneView({
    container, map,
    qualityProfile: preview ? 'low' : 'high',
    ...(preview ? { ui: { components: [] } } : {}),
    environment: {
      lighting: {
        type: 'sun',
        date: new Date(preview ? '2026-06-21T12:00:00Z' : '2026-06-21T18:00:00Z'),
        directShadowsEnabled: !preview,
      },
    },
  });
}

function sceneAnchor(view: SceneView, { lat, lon, elevation }: ArcgisPlacement) {
  if (![lat, lon, elevation].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw new Error('Invalid IFC location.');
  }
  const location = new Point({ longitude: lon, latitude: lat, z: elevation, spatialReference: { wkid: 4326 } });
  // SceneView projects points, but not meshes. Project the anchor before importing the GLB.
  if (!view.spatialReference.isWebMercator) return location;
  const anchor = geographicToWebMercator(location);
  if (!(anchor instanceof Point)) throw new Error('Cannot project the IFC location to Web Mercator.');
  anchor.z = elevation;
  return anchor;
}

export function showLocationPin(view: SceneView, placement: ArcgisPlacement) {
  const pin = new Graphic({
    geometry: sceneAnchor(view, placement),
    symbol: { type: 'point-3d', symbolLayers: [{
      type: 'object', width: 6, depth: 6, height: 30,
      resource: { primitive: 'cylinder' }, material: { color: [0, 200, 255, 0.9] },
    }] },
  });
  view.graphics.add(pin);
  void view.goTo({ center: [placement.lon, placement.lat], zoom: 18, tilt: 60 }, { animate: false })
    .catch(error => { if (error?.name !== 'AbortError') console.warn('[ArcGIS] Could not frame the pin', error); });
  return pin;
}

export async function showSceneMesh(view: SceneView, { placement, glb }: ScenePayload, signal: AbortSignal, pin?: Graphic) {
  const anchor = sceneAnchor(view, placement);
  const url = URL.createObjectURL(new Blob([glb], { type: 'model/gltf-binary' }));
  try {
    const mesh = await Mesh.createFromGLTF(anchor, url);
    if (signal.aborted) return;
    await mesh.load();
    if (signal.aborted) return;
    if (Math.abs(placement.headingDeg) > 1e-6) mesh.rotate(0, 0, placement.headingDeg, { origin: anchor });
    // Clamp the origin, not the lowest vertex: foundations remain below grade.
    if (view.map?.ground) {
      try {
        const { geometry } = await view.map.ground.queryElevation(anchor);
        if (geometry instanceof Point && geometry.z != null && Number.isFinite(geometry.z)) {
          mesh.offset(0, 0, geometry.z - placement.elevation);
        }
      } catch (error) {
        if (!signal.aborted) console.warn('[ArcGIS] Terrain unavailable, retaining IFC elevation', error);
      }
    }
    if (signal.aborted) return;
    const graphic = new Graphic({ geometry: mesh, symbol: { type: 'mesh-3d', symbolLayers: [{ type: 'fill' }] } });
    if (pin) view.graphics.remove(pin);
    view.graphics.add(graphic);
    await view.goTo({ target: graphic, tilt: pin ? 60 : 55 }, { animate: false });
  } finally {
    URL.revokeObjectURL(url);
  }
}
