/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { extractGeoreferenceCandidatesOnDemand, type IfcDataStore, type MapConversion, type ProjectedCRS } from '@ifc-lite/parser';
import type { CoordinateInfo, Vec3 } from '@ifc-lite/geometry';
import type { MutablePropertyView } from '@ifc-lite/mutations';
import { isGeographicProj4 } from '@ifc-lite/geo/proj4';
import { extractWktSpatialMetadata } from '@ifc-lite/geo/wkt';
import { levelStoreys } from '@/hooks/levelStoreys';
import { ifcToViewerAxes, totalYupOffset } from './coordinate-frame';
import { suggestAbsoluteAltitudeForKmz } from './kmz-altitude-hint';
import { viewerFrameCenter } from './map-absolute';
import { usesSiteWhenAvailable } from './map-georef-guard';
import { resolveKmzAltitude, resolveKmzHeading } from './kmz-export';
import { placementWorldToViewerPoint } from './placement-rotation';
import { resolveProductOriginMeters } from './product-origin';
import { reprojectToLatLon, resolveProjection, type LatLon } from './reproject';
import { viewerUpScaleForGeometry } from './viewer-up-scale';

export interface ArcgisPlacement extends LatLon {
  elevation: number;
  clampToTerrain: boolean;
  headingDeg: number;
  pivot: Vec3;
  upScale: number;
  reference: 'site' | 'origin';
}

interface PlacementInput {
  mapConversion?: MapConversion;
  projectedCRS?: ProjectedCRS;
  coordinateInfo?: CoordinateInfo;
  lengthUnitScale?: number;
  dataStore?: IfcDataStore;
  siteLocation?: boolean;
}

export async function resolveArcgisPlacement({
  mapConversion, projectedCRS, coordinateInfo, lengthUnitScale = 1, dataStore, siteLocation,
}: PlacementInput): Promise<ArcgisPlacement | null> {
  // Some exporters write an empty IfcMapConversion alongside a real IfcSite.
  // Do not change the authored fields or another model's federation anchor.
  const site = siteLocation ? mapConversion : dataStore && usesSiteWhenAvailable(mapConversion)
    ? extractGeoreferenceCandidatesOnDemand(dataStore)?.siteLocation?.mapConversion : undefined;
  // The render origin can be on an upper storey. Restore the IFC datum, not
  // the mesh minimum (which can include basements and foundations).
  const offsetY = totalYupOffset(coordinateInfo).y;
  const upScale = mapConversion && !siteLocation
    ? viewerUpScaleForGeometry(mapConversion, projectedCRS, lengthUnitScale, coordinateInfo) : 1;
  if (!Number.isFinite(upScale) || upScale <= 0) return null;
  const clampToTerrain = !suggestAbsoluteAltitudeForKmz(coordinateInfo, mapConversion, projectedCRS, lengthUnitScale);
  const pivotY = clampToTerrain ? 0 - offsetY : 0;
  if (site) {
    const { northings: lat, eastings: lon } = site;
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat !== 0 || lon !== 0)) {
      // RefLatitude/RefLongitude locate IfcSite, not the point chosen for rendering.
      const origin = coordinateInfo?.siteOrigin ?? (dataStore && resolveProductOriginMeters(dataStore, site.id));
      const pivot = origin
        ? placementWorldToViewerPoint(ifcToViewerAxes(origin), coordinateInfo)
        : { x: 0, y: pivotY, z: 0 };
      const elevation = clampToTerrain ? site.orthogonalHeight * lengthUnitScale : (origin?.z ?? offsetY) * upScale;
      return { lat, lon, elevation, clampToTerrain, headingDeg: 0, pivot, upScale, reference: origin ? 'site' : 'origin' };
    }
    if (siteLocation) return null;
  }
  if (!mapConversion || !projectedCRS) return null;
  const location = await reprojectToLatLon(mapConversion, projectedCRS, coordinateInfo, lengthUnitScale);
  if (!location) return null;
  const projection = await resolveProjection(projectedCRS);
  const axis = resolveKmzHeading(mapConversion, projectedCRS, lengthUnitScale, coordinateInfo);
  const { x, z } = projection && isGeographicProj4(projection) ? { x: 0, z: 0 } : viewerFrameCenter(coordinateInfo);
  const datum = resolveKmzAltitude(mapConversion, projectedCRS, lengthUnitScale, coordinateInfo) - offsetY;
  return {
    ...location,
    elevation: datum + (offsetY + pivotY) * upScale,
    clampToTerrain, upScale, reference: 'origin',
    headingDeg: Math.atan2(axis.xAxisOrdinate ?? 0, axis.xAxisAbscissa ?? 1) * 180 / Math.PI,
    pivot: { x, y: pivotY, z },
  };
}

export interface SceneElevationSource {
  modelName?: string;
  verticalDatum?: string;
  edited: boolean;
  reference: 'site' | 'origin';
  referenceHeight: number;
  storeys: { name: string; height: number }[];
}

/** The GLB and each storey must use the same pivot, not the renderer's floating origin. */
export function sceneElevationSource(
  placement: ArcgisPlacement,
  { dataStore, coordinateInfo, projectedCRS, modelName, view, edited }: PlacementInput & {
    modelName?: string; view?: MutablePropertyView; edited?: boolean;
  },
): SceneElevationSource {
  const { pivot, upScale, reference, elevation } = placement;
  const pivotZ = pivot.y + totalYupOffset(coordinateInfo).y;
  const levels = dataStore ? levelStoreys(dataStore, pivotZ, 0, view) : [];
  const wkt = projectedCRS?.wellKnownText;
  const datum = projectedCRS?.verticalDatum?.trim();
  return {
    modelName, reference, edited: !!edited || !!view?.hasPendingChanges(),
    verticalDatum: datum && datum !== '$' ? datum : wkt ? extractWktSpatialMetadata(wkt).verticalId : undefined,
    referenceHeight: reference === 'site' ? elevation : elevation - pivotZ * upScale,
    storeys: levels.map(({ name, y }) => ({ name, height: elevation + y * upScale }))
      .sort((a, b) => b.height - a.height),
  };
}

export type ElevationMode = 'original' | 'ifc' | 'terrain' | 'storey';

/** Absolute shift from the IFC, not an incremental move from the last preview. */
export function elevationShift(
  source: SceneElevationSource, originalShift: number, terrain: number | null,
  mode: ElevationMode, storey: number, offset: number,
): number | null {
  const reference = mode === 'storey' ? source.storeys[storey]?.height : source.referenceHeight;
  const base = mode === 'original' ? originalShift : mode === 'ifc' ? 0
    : terrain !== null && reference !== undefined ? terrain - reference : null;
  return base !== null && Number.isFinite(base + offset) ? base + offset : null;
}
