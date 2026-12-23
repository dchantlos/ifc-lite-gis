/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { lookupEpsgByCode } from '@ifc-lite/data';
import { createCrsEngine, type CrsTransformer } from '@ifc-lite/geo';
import { extractWktSpatialMetadata } from '@ifc-lite/geo/wkt';
import { localViewerToProjected, type CoordinateInfo, type ModelSpatialReference, type Vec3 } from '@ifc-lite/geometry';
import { computeAngleToGridNorth, extractGeoreferencingOnDemand, type IfcDataStore } from '@ifc-lite/parser';
import type { MutablePropertyView } from '@ifc-lite/mutations';
import type { GeorefMutationData } from '@/store/slices/mutationSlice';
import { ifcToViewerAxes, viewerToIfcAxes } from './coordinate-frame';
import { getEffectiveGeoreference, getIfcLengthUnitScale } from './effective-georef';
import { diagnoseModelGeoreference, getOrCollectGeorefFacts } from './georef-diagnosis';
import { resolveMapUnitToMetreScale } from './geo-scale';
import { declaredEpsg, declaredVerticalEpsg, spatialReferenceFromIfc } from './ifc-spatial-reference';
import { suggestAbsoluteAltitudeForKmz } from './kmz-altitude-hint';
import { effectiveMapConversionForGeometry } from './map-absolute';
import { hasUsableMapGeoref, usesSiteWhenAvailable } from './map-georef-guard';
import { viewerPointToPlacementWorld } from './placement-rotation';

/** Independent of the map's optional online EPSG / datum grid loaders. */
const offline = createCrsEngine();
const zero = { x: 0, y: 0, z: 0 };

export interface InspectionSource {
  name: string;
  contentId?: string;
  revision?: string;
  provisional: boolean;
  aligned?: boolean;
  edited?: boolean;
}

export function inspectionBounds(info?: CoordinateInfo) {
  if (!info) return null;
  const { min, max } = info.shiftedBounds;
  if (![min.x, min.y, min.z, max.x, max.y, max.z].every(Number.isFinite)
    || max.x < min.x || max.y < min.y || max.z < min.z) return null;
  const size = { x: max.x - min.x, y: max.z - min.z, z: max.y - min.y };
  if (Math.max(size.x, size.y, size.z) === 0) return null;
  const fromViewer = (p: Vec3) => viewerToIfcAxes(viewerPointToPlacementWorld(p, info));
  const lower = fromViewer({ x: min.x, y: min.y, z: max.z });
  const upper = fromViewer({ x: max.x, y: max.y, z: min.z });
  if (![...Object.values(lower), ...Object.values(upper), ...Object.values(size)].every(Number.isFinite)) return null;
  const centre = { x: lower.x + size.x / 2, y: lower.y + size.y / 2, z: lower.z + size.z / 2 };
  return { lower, upper, centre, size };
}

/** IFC world metres, before any rendering or federation shifts, to grid metres. */
export function gridPoint(reference: ModelSpatialReference, point: Vec3) {
  const { x, y, z } = ifcToViewerAxes(point);
  const grid = localViewerToProjected(reference, [x, y, z]);
  return grid?.every(Number.isFinite) ? grid : null;
}

function locate(point: Vec3, reference: ModelSpatialReference | null, transformer: CrsTransformer | null) {
  const grid = reference && gridPoint(reference, point);
  const geo = grid && transformer?.toWgs84(grid);
  return { point, grid, wgs84: geo ? { longitude: geo[0], latitude: geo[1] } : null };
}

async function verticalReference(value: string | undefined, wktId: string | undefined) {
  const id = declaredVerticalEpsg(value);
  if (wktId && id && wktId !== id) return { conflict: true, id: null, name: null };
  const code = wktId ?? id;
  const entry = code && await lookupEpsgByCode(code.slice(5));
  return entry && entry.kind === 'Vertical'
    ? { conflict: false, id: code, name: entry.name }
    : { conflict: false, id: null, name: null };
}

function projectedExtent(bounds: NonNullable<ReturnType<typeof inspectionBounds>>, reference: ModelSpatialReference, crs: CrsTransformer) {
  const { lower, upper } = bounds;
  const corners = [lower, { ...lower, x: upper.x }, upper, { ...upper, x: lower.x }];
  const grid: (readonly [number, number, number])[] = [];
  const ring: [number, number][] = [];
  for (const corner of corners) {
    const p = gridPoint(reference, corner);
    if (!p) return null;
    grid.push(p);
    const geo = crs.toWgs84(p);
    if (geo) ring.push([geo[0], geo[1]]);
  }
  const range = (axis: 0 | 1 | 2) => [Math.min(...grid.map(p => p[axis])), Math.max(...grid.map(p => p[axis]))];
  const polygon = ring.length === 4 && bounds.size.x > 0 && bounds.size.y > 0;
  return { grid, east: range(0), north: range(1), height: range(2), ring: polygon ? [...ring, ring[0]] : null };
}

export async function inspectSpatialReference(store: IfcDataStore, info: CoordinateInfo | undefined, source: InspectionSource,
  edits?: GeorefMutationData, view?: MutablePropertyView | null) {
  const authored = extractGeoreferencingOnDemand(store);
  const effective = getEffectiveGeoreference(store, info, edits);
  const projectUnit = getIfcLengthUnitScale(store);
  const check = (await diagnoseModelGeoreference(store, edits, effective?.projectedCRS?.mapUnitScale, view))?.report;
  const facts = check?.facts;
  // IfcSite latitude/longitude is an approximate hint, not an authored projected CRS.
  const siteOnly = effective?.source === 'siteLocation' && !edits?.projectedCRS;
  const crs = siteOnly ? undefined : effective?.projectedCRS;
  const operation = siteOnly ? undefined : effective?.mapConversion;
  const wkt = crs?.wellKnownText ? extractWktSpatialMetadata(crs.wellKnownText) : undefined;
  const transformer = crs ? await offline.resolveCrs({ name: crs.name, wkt: crs.wellKnownText }) : null;
  const epsg = transformer?.epsg ?? null;
  const entry = epsg !== null ? await lookupEpsgByCode(epsg) : undefined;
  const vertical = await verticalReference(crs?.verticalDatum, wkt?.verticalId);
  const nameId = declaredEpsg(crs?.name);
  const horizontalConflict = !!nameId && !!wkt?.horizontalId && nameId.id !== wkt.horizontalId;
  const unit = transformer?.linearUnit?.toMetres ?? null;
  const projected = transformer?.kind === 'projected' && (!entry || entry.kind === 'Projected' || entry.kind === 'Compound');
  const mapUnit = crs && projected ? resolveMapUnitToMetreScale(crs.mapUnitScale, projectUnit) : null;
  const unitMismatch = unit !== null && mapUnit !== null && Math.abs(unit - mapUnit) > 1e-10;
  const unresolvedUnit = edits?.projectedCRS?.mapUnit === undefined && authored?.projectedCRS?.mapUnitResolved === false;
  const invalidOperation = operation && [operation.scale, operation.factorX, operation.factorY, operation.factorZ]
    .some(value => value !== undefined && (!Number.isFinite(value) || value <= 0));
  const candidate = projected && unit && !horizontalConflict && !unresolvedUnit && !invalidOperation
    && Number.isFinite(projectUnit) && projectUnit > 0 && hasUsableMapGeoref(effective)
    ? spatialReferenceFromIfc(effective) : null;
  const reference = candidate && gridPoint(candidate, zero) ? candidate : null;
  const used = operation && mapUnit ? effectiveMapConversionForGeometry(operation, mapUnit, info) : undefined;
  const adjusted = !!used && used !== operation;
  const axis = reference?.localToProjected;
  const rotation = axis ? computeAngleToGridNorth(axis.xAxisAbscissa, axis.xAxisOrdinate) : null;
  const bounds = inspectionBounds(info);
  const extent = bounds && reference && transformer ? projectedExtent(bounds, reference, transformer) : null;
  const origin = locate(zero, reference, transformer);
  const centre = bounds && locate(bounds.centre, reference, transformer);
  const placement = facts?.coordinates?.siteOrigin;
  const sitePoint = info?.siteOrigin ?? (placement && {
    x: placement.x * projectUnit, y: placement.y * projectUnit, z: placement.z * projectUnit,
  });
  const site = sitePoint && Object.values(sitePoint).every(Number.isFinite) ? locate(sitePoint, reference, transformer) : null;
  // This is the difference between two readings of the same numbers, not a surveyed error.
  const foot = (factor: number) => Math.abs(factor - 0.3048) < 1e-10 || Math.abs(factor - 1200 / 3937) < 1e-10;
  const unitSensitivity = unitMismatch && foot(unit) && foot(mapUnit) && site?.grid && crs?.mapUnit
    ? Math.hypot(site.grid[0], site.grid[1]) * Math.abs(unit / mapUnit - 1) : null;
  const absolute = bounds && reference ? suggestAbsoluteAltitudeForKmz(info, operation, crs, projectUnit) : null;
  const siteLocation = getOrCollectGeorefFacts(store)?.siteLocation;
  const useSite = siteLocation && (siteOnly || (reference && usesSiteWhenAvailable(operation)))
    && Math.abs(siteLocation.latitude) <= 90 && Math.abs(siteLocation.longitude) <= 180
    && (siteLocation.latitude !== 0 || siteLocation.longitude !== 0);
  const anchor = useSite ? 'IfcSite' : centre?.wgs84 ? 'centre' : null;
  return {
    source, schema: store.schemaVersion, check, authored, effective, crs, operation, used, reference, anchor,
    siteOnly, origin, centre, site, bounds, extent, absolute, rotation, adjusted, horizontalConflict, vertical,
    horizontal: { epsg, name: entry?.name, kind: transformer?.kind, assumed: nameId?.fromName && !crs?.wellKnownText,
      datumShift: transformer?.datumShift, unit, unitName: entry?.unit ?? transformer?.linearUnit?.name },
    projectUnit, mapUnit, unitMismatch, unresolvedUnit, unitSensitivity,
  };
}

export type SpatialInspection = Awaited<ReturnType<typeof inspectSpatialReference>>;
