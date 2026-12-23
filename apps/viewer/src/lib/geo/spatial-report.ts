/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { GeoreferenceInfo, MapConversion } from '@ifc-lite/parser';
import type { SpatialInspection } from './spatial-inspection';
import type { ControlResult, ReferenceFiles } from './survey-control';

function parameters(op?: MapConversion) {
  if (!op) return null;
  if (op.operation === 'rigidOperation') {
    return { FirstCoordinate: op.eastings, SecondCoordinate: op.northings, Height: op.orthogonalHeight };
  }
  return {
    Eastings: op.eastings, Northings: op.northings, OrthogonalHeight: op.orthogonalHeight,
    XAxisAbscissa: op.xAxisAbscissa, XAxisOrdinate: op.xAxisOrdinate, Scale: op.scale,
    FactorX: op.factorX, FactorY: op.factorY, FactorZ: op.factorZ,
  };
}

function declaration(geo?: GeoreferenceInfo | null) {
  if (!geo || geo.source === 'siteLocation') return null;
  const crs = geo.projectedCRS;
  return {
    crs: crs ? { Name: crs.name, Description: crs.description, GeodeticDatum: crs.geodeticDatum,
      VerticalDatum: crs.verticalDatum, MapUnit: crs.mapUnitResolved === false ? null : crs.mapUnit,
      MapProjection: crs.mapProjection, MapZone: crs.mapZone, WellKnownText: crs.wellKnownText } : null,
    operation: parameters(geo.mapConversion),
  };
}

/** Only inspection evidence, never the source, renderer state, provider credentials or a publishing verdict. */
export function spatialReport(data: SpatialInspection, controls: ControlResult[], files: ReferenceFiles) {
  const { source, check, horizontal, vertical, extent, bounds } = data;
  return {
    version: 1, reviewedAt: new Date().toISOString(), source, schema: data.schema,
    authored: declaration(data.authored), current: declaration(data.effective),
    operationSource: check?.effectiveSource ?? null, operationForGeometry: parameters(data.used),
    rotationDegrees: data.rotation, axisScales: data.reference?.localToProjected && [
      data.reference.localToProjected.scaleX, data.reference.localToProjected.scaleY, data.reference.localToProjected.scaleZ,
    ],
    horizontal, vertical, horizontalConflict: data.horizontalConflict,
    projectUnitMetres: data.projectUnit, projectUnitDeclared: check?.facts.lengthUnitDeclared ?? null,
    mapUnitMetres: data.mapUnit, unresolvedMapUnit: data.unresolvedUnit, unitMismatch: data.unitMismatch,
    hypotheticalSiteShiftMetres: data.unitSensitivity, duplicateTransformAdjusted: data.adjusted,
    coordinateUnits: { point: 'IFC XYZ metres', grid: 'E/N/H metres', wgs84: 'degrees' },
    origin: data.origin, site: data.site, centre: data.centre, boundsMetres: bounds,
    gridBoundsMetres: extent ? { east: extent.east, north: extent.north, height: extent.height } : null,
    boundsLongitudeLatitude: extent?.ring ?? null,
    sitePlacementId: check?.facts.coordinates?.sitePlacementId, siteLocation: check?.facts.siteLocation,
    arcgisAnchor: data.anchor,
    arcgisHeightMode: data.absolute === null ? null : data.absolute ? 'absolute' : 'terrain-relative',
    checks: check ? { level: check.level, findings: check.findings.map(({ code, severity, message, evidence }) =>
      ({ code, severity, message, evidence })), skipped: check.skipped } : null,
    controlUnits: { surveyed: 'E/N in horizontal CRS units, height in metres', residuals: 'model minus control, metres' },
    controls, referenceFiles: files, referenceFilesApplied: false,
  };
}
