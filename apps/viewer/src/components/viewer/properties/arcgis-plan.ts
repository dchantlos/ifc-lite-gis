/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import Graphic from '@arcgis/core/Graphic.js';
import Extent from '@arcgis/core/geometry/Extent.js';
import Point from '@arcgis/core/geometry/Point.js';
import { lngLatToXY } from '@arcgis/core/geometry/support/webMercatorUtils.js';
import type MapView from '@arcgis/core/views/MapView.js';
import type { EpsgAreaOfUse } from '@ifc-lite/data';
import { isFeatureEnabled } from '@/lib/features';
import type { LatLon } from '@/lib/geo/reproject';
import { OVERLAY_PALETTES } from '@/lib/viewport-ui/overlay-theme';
import { envelopeGraphic } from './arcgis-preview';

function point({ lat, lon }: LatLon) {
  return new Point({ longitude: lon, latitude: lat, spatialReference: { wkid: 4326 } });
}

export function planArea(area: EpsgAreaOfUse) {
  const [xmin, ymin] = lngLatToXY(area.west, Math.max(-85, area.south));
  const [east, ymax] = lngLatToXY(area.east, Math.min(85, area.north));
  const xmax = area.crossesAntimeridian ? east + 2 * lngLatToXY(180, 0)[0] : east;
  return new Extent({ xmin, xmax, ymin, ymax, spatialReference: { wkid: 3857 } });
}

export function planExtents(ring: [number, number][], ...anchors: (LatLon | null | undefined)[]) {
  const [first] = ring;
  const worldWidth = 2 * lngLatToXY(180, 0)[0];
  const [start] = lngLatToXY(...first);
  const project = (lon: number, lat: number) => {
    const [x, y] = lngLatToXY(lon, lat);
    return [x + Math.round((start - x) / worldWidth) * worldWidth, y];
  };
  const xy = ring.map(([lon, lat]) => project(lon, lat));
  const x = xy.map(p => p[0]);
  const y = xy.map(p => p[1]);
  const bounds = new Extent({
    xmin: Math.min(...x), xmax: Math.max(...x), ymin: Math.min(...y), ymax: Math.max(...y), spatialReference: { wkid: 3857 },
  });
  // Leave space for the surrounding streets. Include nearby survey anchors, but
  // don't zoom out to an entire country when the declared origin is remote.
  const span = Math.max(60, bounds.width, bounds.height);
  const box = bounds.clone();
  for (const anchor of anchors) {
    if (!anchor) continue;
    const [ax, ay] = project(anchor.lon, anchor.lat);
    if (Math.hypot(ax - bounds.center.x, ay - bounds.center.y) > span * 2.5) continue;
    box.xmin = Math.min(box.xmin, ax);
    box.xmax = Math.max(box.xmax, ax);
    box.ymin = Math.min(box.ymin, ay);
    box.ymax = Math.max(box.ymax, ay);
  }
  const context = box.expand(1.7);
  const padding = Math.max(0, (220 - Math.max(context.width, context.height)) / 2);
  context.xmin -= padding;
  context.xmax += padding;
  context.ymin -= padding;
  context.ymax += padding;
  return { model: bounds.expand(1.35), context };
}

export async function sampleGround(view: MapView, position: LatLon, signal: AbortSignal) {
  const ground = view.map?.ground;
  if (!ground || !isFeatureEnabled('privacy.third-party')) return null;
  // ArcGIS otherwise reports missing cells as zero, indistinguishable from sea level.
  const noDataValue = -99999;
  const { geometry } = await ground.queryElevation(point(position), {
    noDataValue, signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  const z = geometry.z;
  return z != null && Number.isFinite(z) && z !== noDataValue ? z : null;
}

function marker(geometry: Point, kind: 'site' | 'origin' | 'picked') {
  const ink = OVERLAY_PALETTES.light;
  return new Graphic({
    geometry,
    symbol: {
      type: 'simple-marker', style: kind === 'site' ? 'diamond' : kind === 'origin' ? 'circle' : 'square',
      color: kind === 'picked' ? ink['overlay-accent'] : ink['overlay-ink'],
      size: kind === 'origin' ? 8 : 11, outline: { color: ink['overlay-halo'], width: 1.5 },
    },
  });
}

export async function showPlan(view: MapView, signal: AbortSignal, {
  ring, location, site, area,
}: {
  ring?: [number, number][] | null;
  location?: LatLon | null;
  site?: LatLon;
  area?: EpsgAreaOfUse;
}) {
  const extents = ring?.length ? planExtents(ring, location, site) : null;
  if (extents && ring) view.graphics.add(envelopeGraphic(ring, view.map?.basemap));
  if (location) view.graphics.add(marker(point(location), 'origin'));
  if (site) view.graphics.add(marker(point(site), 'site'));
  const target = location ?? site;
  const options = { animate: false, signal };
  const context = area ? planArea(area).expand(1.1) : extents?.context;
  if (context) await view.goTo(context, options);
  else if (target) await view.goTo({ target: point(target), zoom: 16 }, options);
  signal.throwIfAborted();
  const initial = view.viewpoint.clone();
  const center = view.center.clone();
  let scale = view.scale;
  const home = () => {
    if (context) view.extent = context.clone();
    else view.viewpoint = initial.clone();
    scale = view.scale;
  };
  // Refit Map/Split when the pane narrows, without undoing an analyst's pan or zoom.
  view.on('resize', () => {
    if (!view.interacting && view.scale === scale && Math.hypot(view.center.x - center.x, view.center.y - center.y) < view.resolution) home();
  });
  return { home, envelope: extents?.model };
}

/** Consume drags only when they start on the draft marker. Panning must never change a pick. */
export function bindPlanPin(view: MapView, pick: (position: LatLon) => void) {
  let pin: Graphic | undefined;
  let dragging = false;
  function move(target: Point, commit: boolean) {
    const normalized = target.clone().normalize();
    const { latitude: lat, longitude: lon } = normalized;
    if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (!pin) {
      pin = marker(target, 'picked');
      view.graphics.add(pin);
    } else {
      pin.geometry = target;
    }
    if (commit) pick({ lat, lon });
  }
  view.on('click', event => {
    if (event.button === 0 && event.mapPoint) move(event.mapPoint, true);
  });
  view.on('drag', event => {
    if (event.action === 'start') {
      const screen = pin?.geometry instanceof Point ? view.toScreen(pin.geometry) : null;
      dragging = event.button === 0 && !!screen && Math.hypot(screen.x - event.origin.x, screen.y - event.origin.y) <= 14;
    }
    if (!dragging) return;
    event.stopPropagation();
    const target = view.toMap(event);
    if (target) move(target, event.action === 'end');
    if (event.action === 'end') dragging = false;
  });
  return () => {
    if (pin) view.graphics.remove(pin);
    pin = undefined;
    dragging = false;
  };
}
