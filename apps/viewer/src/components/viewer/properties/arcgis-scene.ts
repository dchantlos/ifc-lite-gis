/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import '@arcgis/core/assets/esri/themes/light/main.css';
import WebScene from '@arcgis/core/WebScene';
import { isAbortError } from '@arcgis/core/core/promiseUtils';
import { whenOnce } from '@arcgis/core/core/reactiveUtils';
import SceneView from '@arcgis/core/views/SceneView';
import Graphic from '@arcgis/core/Graphic';
import type Extent from '@arcgis/core/geometry/Extent';
import Mesh from '@arcgis/core/geometry/Mesh';
import Point from '@arcgis/core/geometry/Point';
import { geographicToWebMercator } from '@arcgis/core/geometry/support/webMercatorUtils';
import { resolve } from '@/i18n/registry';
import type { ArcgisPlacement, SceneElevationSource } from '@/lib/geo/arcgis-placement';
import type { ResolvedTheme } from '@/lib/theme-preference';
import { envelopeGraphic, previewMap, previewMeshSymbol, type PreviewBasemap } from './arcgis-preview';
import type { ScenePayload } from './arcgis-scene-transfer';
import { sampleGround, sampleProfile, type TerrainProfile } from './arcgis-ground';

export function createArcgisView(container: HTMLDivElement, previewTheme?: ResolvedTheme, style?: PreviewBasemap) {
  const map = previewTheme
    ? previewMap(previewTheme, '3d', style)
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
  const graphic = envelopeGraphic(ring, view.map?.basemap);
  view.graphics.add(graphic);
  await view.goTo({ target: graphic, tilt: 0 }, { animate: false, signal });
}

export async function showLocationPin(view: SceneView, placement: ArcgisPlacement, signal: AbortSignal) {
  const pin = new Graphic({
    geometry: sceneAnchor(view, placement),
    symbol: { type: 'point-3d', symbolLayers: [{
      type: 'object', width: 6, depth: 6, height: 30,
      resource: { primitive: 'cylinder' }, material: { color: [0, 200, 255, 0.9] },
    }] },
  });
  view.graphics.add(pin);
  await view.goTo({ center: [placement.lon, placement.lat], zoom: 18, tilt: 48 }, { animate: false, signal })
    .catch(error => { if (!isAbortError(error)) console.warn('[ArcGIS] Could not frame the pin', error); });
  return pin;
}

// ArcGIS fits a bounding sphere, leaving long, thin structures tiny on wide screens.
// Measure the tilted extent, leaving a margin for perspective as the camera moves closer.
function screenCoverage(view: SceneView, extent: Extent) {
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
  return coverage;
}

export interface SceneElevation {
  source: SceneElevationSource;
  lower: number;
  upper: number;
  originalShift: number;
  originalMode: 'ifc' | 'terrain' | 'workspace';
  originalTransparency: number;
  terrainMissing: boolean;
  sample: (signal: AbortSignal) => Promise<TerrainProfile>;
  preview: (shift: number, transparency: number, underground: boolean) => void;
  fit: () => Promise<void>;
}

async function frameModel(view: SceneView, graphic: Graphic, mesh: Mesh, tilt: number, signal: AbortSignal, waitForGround: boolean) {
  const fit = () => view.goTo({ target: graphic, tilt }, { animate: false, signal });
  await fit();
  if (signal.aborted || view.interacting) return;
  // The first move requests local terrain. Coarse tiles can put the camera hundreds of metres away.
  if (waitForGround && view.groundView.updating) {
    await whenOnce(() => !view.groundView.updating || view.interacting, { signal });
    if (signal.aborted || view.interacting) return;
    await fit();
  }
  if (signal.aborted || !mesh.extent || view.interacting) return;
  const coverage = screenCoverage(view, mesh.extent);
  if (coverage && coverage < 0.75) {
    const scale = view.scale * Math.max(0.5, coverage / 0.75);
    await view.goTo({ target: mesh.extent.center, tilt, scale }, { animate: false, signal });
  }
}

export async function showSceneMesh(view: SceneView, { placement, glb, elevation, workspaceShift = 0 }: ScenePayload,
  signal: AbortSignal, pin?: Graphic): Promise<SceneElevation | undefined> {
  const anchor = sceneAnchor(view, placement);
  const url = URL.createObjectURL(glb);
  try {
    const mesh = await Mesh.createFromGLTF(anchor, url);
    if (signal.aborted) return;
    await mesh.load();
    if (signal.aborted) return;
    if (Math.abs(placement.headingDeg) > 1e-6) mesh.rotate(0, 0, placement.headingDeg, { origin: anchor });
    const bounds = elevation ? mesh.extent.clone() : undefined;
    const originalZ = mesh.origin.z;
    let terrain: number | null = null;
    if (placement.clampToTerrain) {
      try {
        terrain = await sampleGround(view, placement, signal);
      } catch (error) {
        if (!signal.aborted) console.warn('[ArcGIS] Terrain unavailable, retaining IFC elevation', error);
      }
    }
    if (signal.aborted) return;
    const originalShift = workspaceShift + (terrain === null ? 0 : terrain - placement.elevation);
    if (originalShift) mesh.offset(0, 0, originalShift);
    const graphic = new Graphic({
      geometry: mesh,
      symbol: pin && view.map?.basemap ? previewMeshSymbol(view.map.basemap)
        : { type: 'mesh-3d', symbolLayers: [{ type: 'fill' }] },
    });
    if (pin) view.graphics.remove(pin);
    view.graphics.add(graphic);
    try {
      await frameModel(view, graphic, mesh, pin ? 48 : 55, signal, !placement.clampToTerrain);
    } catch (error) {
      // User navigation can interrupt goTo after the model is already visible.
      if (!isAbortError(error)) throw error;
    }
    if (signal.aborted || !elevation || !bounds) return;
    const { lower, upper } = elevation;
    if (originalZ == null || ![originalZ, lower, upper].every(Number.isFinite) || lower > upper) {
      throw new Error(resolve('spatial.noBounds'));
    }
    const ground = view.map?.ground;
    const constraint = ground?.navigationConstraint?.type;
    // Opening the inspector narrows the canvas. Keep a centred model in frame, but leave a panned view alone.
    view.on('resize', () => {
      if (signal.aborted || view.interacting || !view.width || !view.height) return;
      const center = view.toScreen(mesh.extent.center);
      if (!center || Math.hypot(center.x - view.width / 2, center.y - view.height / 2) > 2) return;
      const coverage = screenCoverage(view, mesh.extent);
      if (coverage && coverage > 0.96) view.scale *= coverage / 0.8;
    });
    return {
      source: elevation, lower, upper, originalShift,
      originalMode: workspaceShift !== 0 ? 'workspace' : terrain === null ? 'ifc' : 'terrain',
      originalTransparency: (1 - (ground?.opacity ?? 1)) * 100,
      terrainMissing: placement.clampToTerrain && terrain === null,
      sample: request => sampleProfile(view, bounds, request),
      fit: () => frameModel(view, graphic, mesh, 55, signal, false),
      preview(shift, transparency, underground) {
        if (signal.aborted) return;
        // Move the loaded SDK mesh, not the source vertices. Always target the frozen IFC height.
        const current = mesh.origin.z;
        if (current == null || !Number.isFinite(current)) throw new Error('Invalid scene mesh origin.');
        const delta = originalZ + shift - current;
        if (delta) mesh.offset(0, 0, delta);
        if (ground) {
          ground.opacity = underground ? 0 : 1 - transparency / 100;
          const type = underground ? 'none' : constraint;
          if (ground.navigationConstraint?.type !== type) ground.navigationConstraint = type ? { type } : null;
        }
      },
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
