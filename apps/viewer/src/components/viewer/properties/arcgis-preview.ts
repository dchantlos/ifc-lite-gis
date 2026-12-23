/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import Basemap from '@arcgis/core/Basemap.js';
import Graphic from '@arcgis/core/Graphic.js';
import ArcgisMap from '@arcgis/core/Map.js';
import Polygon from '@arcgis/core/geometry/Polygon.js';
import SimpleFillSymbol from '@arcgis/core/symbols/SimpleFillSymbol.js';
import SceneLayer from '@arcgis/core/layers/SceneLayer.js';
import VectorTileLayer from '@arcgis/core/layers/VectorTileLayer.js';
import SolidEdges3D from '@arcgis/core/symbols/edges/SolidEdges3D.js';
import MeshSymbol3D from '@arcgis/core/symbols/MeshSymbol3D.js';
import type SceneView from '@arcgis/core/views/SceneView.js';
import type MapView from '@arcgis/core/views/MapView.js';
import type { ResolvedTheme } from '@/lib/theme-preference';
import { OVERLAY_PALETTES, tokenToRgba } from '@/lib/viewport-ui/overlay-theme';

export type PreviewBasemap = 'canvas' | 'streets-vector' | 'satellite';

export function previewMap(theme: ResolvedTheme, dimension: '2d' | '3d', style?: PreviewBasemap) {
  return new ArcgisMap({ basemap: previewBasemap(theme, dimension, style), ground: 'world-elevation' });
}

// Esri Gray Canvas base tiles only. The reference layers put place names over the IFC.
const CANVAS = {
  dark: '5e9b3685f4c24d8781073dd928ebda50',
  light: '291da5eab3a0412593b66d384379f89f',
};

function basemapId(theme: ResolvedTheme, style: PreviewBasemap) {
  return `ifc-preview-${theme}-${style}`;
}

export function previewBasemap(theme: ResolvedTheme, dimension: '2d' | '3d' = '3d', style: PreviewBasemap = 'canvas') {
  const base = style === 'canvas' && dimension === '3d'
    ? new Basemap({ baseLayers: [new VectorTileLayer({ portalItem: { id: CANVAS[theme] } })] })
    : Basemap.fromId(style === 'canvas' ? (theme === 'dark' ? 'dark-gray-vector' : 'gray-vector') : style);
  if (!base) throw new Error(`Unknown ArcGIS basemap: ${style}`);
  base.id = basemapId(theme, style);
  if (dimension === '2d') return base;
  base.baseLayers.add(new SceneLayer({
    url: 'https://basemaps3d.arcgis.com/arcgis/rest/services/Esri3D_Buildings_v1/SceneServer/layers/0',
    elevationInfo: { mode: 'relative-to-ground' },
    popupEnabled: false,
    labelsVisible: false,
    renderer: {
      type: 'simple',
      symbol: { type: 'mesh-3d', symbolLayers: [{
        type: 'fill', material: { color: theme === 'dark' ? [82, 96, 109] : [190, 199, 208], colorMixMode: 'replace' },
      }] },
    },
  }));
  return base;
}

function mapTheme(basemap?: Basemap | null) {
  if (basemap?.id?.endsWith('-satellite')) return 'dark';
  if (basemap?.id?.endsWith('-streets-vector')) return 'light';
  return basemap?.id?.startsWith('ifc-preview-dark') ? 'dark' : 'light';
}

function envelopeSymbol(basemap?: Basemap | null) {
  const ink = OVERLAY_PALETTES[mapTheme(basemap)]['highlight-primary'];
  const [r, g, b] = tokenToRgba(ink);
  return new SimpleFillSymbol({ color: [r * 255, g * 255, b * 255, 0.25], outline: { color: ink, width: 2 } });
}

export function envelopeGraphic(ring: [number, number][], basemap?: Basemap | null) {
  const polygon = new Polygon({ spatialReference: { wkid: 4326 } });
  // The viewer XZ bounds and the inspector's IFC XY bounds have opposite winding.
  polygon.addRing(polygon.isClockwise(ring) ? ring : ring.slice().reverse());
  return new Graphic({ geometry: polygon, symbol: envelopeSymbol(basemap) });
}

export function previewMeshSymbol(basemap: Basemap) {
  const dark = mapTheme(basemap) === 'dark';
  const palette = OVERLAY_PALETTES[dark ? 'dark' : 'light'];
  return new MeshSymbol3D({ symbolLayers: [{
    type: 'fill',
    material: { color: palette['highlight-primary'], colorMixMode: 'replace' },
    edges: new SolidEdges3D({ size: 0.65, color: dark ? palette['highlight-muted'] : palette['overlay-ink-muted'] }),
  }] });
}

export function updatePreviewTheme(
  view: Pick<SceneView | MapView, 'map' | 'graphics'> & { type?: '2d' | '3d' },
  theme: ResolvedTheme, style: PreviewBasemap = 'canvas',
) {
  if (!view.map || view.map.basemap?.id === basemapId(theme, style)) return;
  const previous = view.map.basemap;
  const next = previewBasemap(theme, view.type, style);
  view.map.basemap = next;
  for (const graphic of view.graphics) {
    if (graphic.geometry?.type === 'mesh') graphic.symbol = previewMeshSymbol(next);
    if (graphic.geometry?.type === 'polygon') graphic.symbol = envelopeSymbol(next);
  }
  previous?.destroy();
}
