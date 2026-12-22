/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import Basemap from '@arcgis/core/Basemap.js';
import SceneLayer from '@arcgis/core/layers/SceneLayer.js';
import VectorTileLayer from '@arcgis/core/layers/VectorTileLayer.js';
import SolidEdges3D from '@arcgis/core/symbols/edges/SolidEdges3D.js';
import MeshSymbol3D from '@arcgis/core/symbols/MeshSymbol3D.js';
import type SceneView from '@arcgis/core/views/SceneView.js';
import type { ResolvedTheme } from '@/lib/theme-preference';
import { OVERLAY_PALETTES } from '@/lib/viewport-ui/overlay-theme';

// Esri Gray Canvas base tiles only. The reference layers put place names over the IFC.
const CANVAS = {
  dark: '5e9b3685f4c24d8781073dd928ebda50',
  light: '291da5eab3a0412593b66d384379f89f',
};

export function previewBasemap(theme: ResolvedTheme) {
  const buildings = new SceneLayer({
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
  });
  return new Basemap({
    id: `ifc-preview-${theme}`,
    baseLayers: [new VectorTileLayer({ portalItem: { id: CANVAS[theme] } }), buildings],
  });
}

export function previewMeshSymbol(basemap: Basemap) {
  const dark = basemap.id === 'ifc-preview-dark';
  const palette = OVERLAY_PALETTES[dark ? 'dark' : 'light'];
  return new MeshSymbol3D({ symbolLayers: [{
    type: 'fill',
    material: { color: palette['highlight-primary'], colorMixMode: 'replace' },
    edges: new SolidEdges3D({ size: 0.65, color: dark ? palette['highlight-muted'] : palette['overlay-ink-muted'] }),
  }] });
}

export function updatePreviewTheme(view: Pick<SceneView, 'map' | 'graphics'>, theme: ResolvedTheme) {
  if (!view.map) return;
  const previous = view.map.basemap;
  const next = previewBasemap(theme);
  view.map.basemap = next;
  for (const graphic of view.graphics) {
    if (graphic.geometry?.type === 'mesh') graphic.symbol = previewMeshSymbol(next);
  }
  previous?.destroy();
}
