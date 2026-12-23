/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import '@arcgis/core/assets/esri/themes/light/main.css';
import WebScene from '@arcgis/core/WebScene';
import { whenOnce } from '@arcgis/core/core/reactiveUtils';
import SceneView from '@arcgis/core/views/SceneView';
import Graphic from '@arcgis/core/Graphic';
import type Extent from '@arcgis/core/geometry/Extent';
import Mesh from '@arcgis/core/geometry/Mesh';
import Point from '@arcgis/core/geometry/Point';
import Polygon from '@arcgis/core/geometry/Polygon';
import { geographicToWebMercator } from '@arcgis/core/geometry/support/webMercatorUtils';
import type { ArcgisPlacement } from '@/lib/geo/arcgis-placement';
import type { ResolvedTheme } from '@/lib/theme-preference';
import { previewBasemap, previewMeshSymbol } from './arcgis-preview';
import { OVERLAY_PALETTES, tokenToRgba } from '@/lib/viewport-ui/overlay-theme';
import type { ScenePayload } from './arcgis-scene-transfer';

export function createArcgisView(container: HTMLDivElement, previewTheme?: ResolvedTheme) {
  const map = previewTheme
    ? new WebScene({ basemap: previewBasemap(previewTheme), ground: 'world-elevation' })
    : new WebScene({ portalItem: { id: '200b728276b34f6db53d787b98f20d14' } });
  return new SceneView({
    container, map,
    ...(previewTheme ? { ui: { components: [] } } : { qualityProfile: 'high' }),
    // Illuminate the model independently of longitude. Daylight can still switch to a real sun.
    environment: { lighting: { type: 'virtual', directShadowsEnabled: false } },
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

export async function showModelEnvelope(view: SceneView, ring: [number, number][], signal: AbortSignal) {
  const palette = OVERLAY_PALETTES[view.map?.basemap?.id === 'ifc-preview-dark' ? 'dark' : 'light'];
  const ink = palette['highlight-primary'];
  const [r, g, b] = tokenToRgba(ink);
  const graphic = new Graphic({
    geometry: new Polygon({ spatialReference: { wkid: 4326 }, rings: [ring.slice().reverse()] }),
    symbol: { type: 'simple-fill', color: [r * 255, g * 255, b * 255, 0.25], outline: { color: ink, width: 2 } },
  });
  view.graphics.add(graphic);
  await view.goTo({ target: graphic, tilt: 0 }, { animate: false, signal });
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
  void view.goTo({ center: [placement.lon, placement.lat], zoom: 18, tilt: 48 }, { animate: false })
    .catch(error => { if (error?.name !== 'AbortError') console.warn('[ArcGIS] Could not frame the pin', error); });
  return pin;
}

// ArcGIS fits a bounding sphere, leaving long, thin structures tiny on wide screens.
// Measure the tilted extent, leaving a margin for perspective as the camera moves closer.
function closerScale(view: SceneView, extent: Extent) {
  const corner = extent.center.clone();
  let coverage = 0;
  for (const x of [extent.xmin, extent.xmax]) {
    for (const y of [extent.ymin, extent.ymax]) {
      for (const z of [extent.zmin, extent.zmax]) {
        corner.x = x;
        corner.y = y;
        corner.z = z;
        const point = view.toScreen(corner);
        if (!point) return;
        coverage = Math.max(coverage, Math.abs(2 * point.x / view.width - 1), Math.abs(2 * point.y / view.height - 1));
      }
    }
  }
  if (coverage > 0 && coverage < 0.75) return view.scale * Math.max(0.5, coverage / 0.75);
}

export async function showSceneMesh(view: SceneView, { placement, glb }: ScenePayload, signal: AbortSignal, pin?: Graphic) {
  const anchor = sceneAnchor(view, placement);
  const url = URL.createObjectURL(glb);
  try {
    const mesh = await Mesh.createFromGLTF(anchor, url);
    if (signal.aborted) return;
    await mesh.load();
    if (signal.aborted) return;
    if (Math.abs(placement.headingDeg) > 1e-6) mesh.rotate(0, 0, placement.headingDeg, { origin: anchor });
    if (placement.clampToTerrain && view.map?.ground) {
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
    const graphic = new Graphic({
      geometry: mesh,
      symbol: pin && view.map?.basemap ? previewMeshSymbol(view.map.basemap)
        : { type: 'mesh-3d', symbolLayers: [{ type: 'fill' }] },
    });
    if (pin) view.graphics.remove(pin);
    view.graphics.add(graphic);
    const tilt = pin ? 48 : 55;
    const fit = () => view.goTo({ target: graphic, tilt }, { animate: false, signal });
    await fit();
    if (signal.aborted || view.interacting) return;
    // The first move requests local terrain. Coarse tiles can push the camera
    // up by hundreds of metres and view.scale still measures to sea level.
    if (!placement.clampToTerrain && view.groundView.updating) {
      await whenOnce(() => !view.groundView.updating || view.interacting, { signal });
      if (signal.aborted || view.interacting) return;
      await fit();
    }
    if (signal.aborted || !mesh.extent || view.interacting) return;
    const scale = closerScale(view, mesh.extent);
    if (scale) await view.goTo({ target: mesh.extent.center, tilt, scale }, { animate: false, signal });
  } finally {
    URL.revokeObjectURL(url);
  }
}
