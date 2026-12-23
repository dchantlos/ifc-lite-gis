/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { extractGeoreferenceCandidatesOnDemand, type IfcDataStore, type MapConversion, type ProjectedCRS } from '@ifc-lite/parser';
import type { CoordinateInfo, Vec3 } from '@ifc-lite/geometry';
import { isGeographicProj4 } from '@ifc-lite/geo/proj4';
import { ifcToViewerAxes, totalYupOffset } from './coordinate-frame';
import { suggestAbsoluteAltitudeForKmz } from './kmz-altitude-hint';
import { viewerFrameCenter } from './map-absolute';
import { resolveKmzAltitude, resolveKmzHeading } from './kmz-export';
import { placementWorldToViewerPoint } from './placement-rotation';
import { resolveProductOriginMeters } from './product-origin';
import { reprojectToLatLon, resolveProjection, type LatLon } from './reproject';

export interface ArcgisPlacement extends LatLon {
  elevation: number;
  clampToTerrain: boolean;
  headingDeg: number;
  pivot: Vec3;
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
  const zeroOrigin = mapConversion?.eastings === 0 && mapConversion.northings === 0 && mapConversion.orthogonalHeight === 0;
  // Some exporters write an empty IfcMapConversion alongside a real IfcSite.
  // Do not change the authored fields or another model's federation anchor.
  const site = siteLocation ? mapConversion : dataStore && (zeroOrigin || !mapConversion)
    ? extractGeoreferenceCandidatesOnDemand(dataStore)?.siteLocation?.mapConversion : undefined;
  // The render origin can be on an upper storey. Restore the IFC datum, not
  // the mesh minimum (which can include basements and foundations).
  const offsetY = totalYupOffset(coordinateInfo).y;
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
      const elevation = clampToTerrain ? site.orthogonalHeight * lengthUnitScale : origin?.z ?? offsetY;
      return { lat, lon, elevation, clampToTerrain, headingDeg: 0, pivot };
    }
    if (siteLocation) return null;
  }
  if (!mapConversion || !projectedCRS) return null;
  const location = await reprojectToLatLon(mapConversion, projectedCRS, coordinateInfo, lengthUnitScale);
  if (!location) return null;
  const projection = await resolveProjection(projectedCRS);
  const axis = resolveKmzHeading(mapConversion, projectedCRS, lengthUnitScale, coordinateInfo);
  const { x, z } = projection && isGeographicProj4(projection) ? { x: 0, z: 0 } : viewerFrameCenter(coordinateInfo);
  return {
    ...location,
    elevation: resolveKmzAltitude(mapConversion, projectedCRS, lengthUnitScale, coordinateInfo) + pivotY,
    clampToTerrain,
    headingDeg: Math.atan2(axis.xAxisOrdinate ?? 0, axis.xAxisAbscissa ?? 1) * 180 / Math.PI,
    pivot: { x, y: pivotY, z },
  };
}
