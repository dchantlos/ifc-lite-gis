/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { extractWktHorizontalCrs, extractWktSpatialMetadata } from '@ifc-lite/geo/wkt';
import type { Vec3 } from '@ifc-lite/geometry';
import { gridPoint, type SpatialInspection } from './spatial-inspection';

export interface ControlPoint {
  name: string;
  ifcMetres: Vec3;
  surveyed: { east: number; north: number; heightMetres?: number };
}

/** Signed differences are model minus independent control. There is no vertical transformation. */
export function compareControl(inspection: SpatialInspection, point: ControlPoint) {
  const { reference, horizontal, vertical } = inspection;
  const { east, north, heightMetres } = point.surveyed;
  const placed = reference && gridPoint(reference, point.ifcMetres);
  if (!placed || !horizontal.unit || inspection.horizontalConflict || inspection.unresolvedUnit) return null;
  const deltaEast = placed[0] - east * horizontal.unit;
  const deltaNorth = placed[1] - north * horizontal.unit;
  const horizontalMetres = Math.hypot(deltaEast, deltaNorth);
  const deltaHeight = heightMetres === undefined ? null : placed[2] - heightMetres;
  if (!Number.isFinite(horizontalMetres) || (deltaHeight !== null && !Number.isFinite(deltaHeight))) return null;
  return { ...point, deltaEast, deltaNorth, horizontalMetres, deltaHeight, verticalCrs: vertical.id };
}

export type ControlResult = NonNullable<ReturnType<typeof compareControl>>;

function triple(value: string): [number, number, number] | null {
  const parts = value.split(',');
  if (parts.length !== 3 || !parts.every(s => /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s))) return null;
  const [x, y, z] = parts.map(Number);
  return [x, y, z].every(Number.isFinite) ? [x, y, z] : null;
}

/** A WLD3 describes two displacements within its companion PRJ. It is not independent survey control. */
export function readWorldPairs(text: string) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length !== 2) return null;
  const pairs: { from: [number, number, number]; to: [number, number, number] }[] = [];
  for (const line of lines) {
    const fields = line.trim().split(/\s+/);
    if (fields.length !== 2) return null;
    const from = triple(fields[0]), to = triple(fields[1]);
    if (!from || !to) return null;
    pairs.push({ from, to });
  }
  if (pairs[0].from.every((value, i) => value === pairs[1].from[i])
    || pairs[0].to.every((value, i) => value === pairs[1].to[i])) return null;
  return pairs;
}

export function readProjectionFile(text: string, inspection: SpatialInspection) {
  const horizontal = extractWktHorizontalCrs(text);
  const name = horizontal?.match(/^\w+\[\s*"([^"]+)"/)?.[1];
  if (!name) return null;
  const { horizontalId, verticalId, horizontalUnitToMetres } = extractWktSpatialMetadata(text);
  const { epsg, unit } = inspection.horizontal;
  const horizontalConflict = !!horizontalId && !!epsg && horizontalId !== `EPSG:${epsg}`;
  const verticalConflict = !!verticalId && !!inspection.vertical.id && verticalId !== inspection.vertical.id;
  const unitConflict = !!unit && horizontalUnitToMetres !== undefined && Math.abs(unit - horizontalUnitToMetres) > 1e-10;
  return { name, horizontalId, verticalId, horizontalUnitToMetres, horizontalConflict, verticalConflict, unitConflict };
}

export interface ReferenceFiles {
  prj?: { filename: string; metadata: NonNullable<ReturnType<typeof readProjectionFile>> };
  wld3?: { filename: string; pairs: NonNullable<ReturnType<typeof readWorldPairs>> };
}
