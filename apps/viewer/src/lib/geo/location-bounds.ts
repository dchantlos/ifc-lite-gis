/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { CoordinateInfo, EntityWorldAabb, GeometryResult } from '@ifc-lite/geometry';
import { compactMeshBounds } from '@ifc-lite/geometry/compact';
import { sourceBoundsFromShifted } from '@/hooks/ingest/federatedLandXmlStreamingBounds';
import { meshIsResident } from '@/lib/geometry-backing/geometry-readback';
import { releasedGeometryMetadata } from '@/lib/geometry-backing/released-geometry-metadata';
import type { PreAlignmentSnapshot } from '@/store/federation-types';
import { createEmptyBounds, updateBoundsFromPositions } from '@/utils/localParsingUtils';
import { totalYupOffset } from './coordinate-frame';
import { MAP_PREVIEW_VERTEX_LIMIT } from './map-georef-guard';

export function hasLocationBounds({ shiftedBounds: { min, max } }: CoordinateInfo) {
  return [min.x, min.y, min.z, max.x, max.y, max.z].every(Number.isFinite)
    && max.x >= min.x && max.y >= min.y && max.z >= min.z
    && (max.x > min.x || max.y > min.y || max.z > min.z);
}

/** Keep the camera box (including instances), widening it with available vertices in the source model's frame. */
export function locationBounds(
  key: string, geometry: GeometryResult | null | undefined, coordinates?: CoordinateInfo, original?: PreAlignmentSnapshot,
) {
  const info = original?.coordinateInfo ?? coordinates;
  let provisional = !!info?.boundsRecoveryFallbackCount;
  if (!geometry || !info) return { info, provisional };
  const recover = !hasLocationBounds(info);
  const metadataOnly = geometry.totalVertices > MAP_PREVIEW_VERTEX_LIMIT;
  if (metadataOnly && !recover) return { info, provisional: true };

  // A distant federated file can have an empty camera box at another model's RTC origin.
  // That placeholder is not a vertex; including it can displace even a small model by hundreds of km.
  const bounds = recover ? createEmptyBounds() : structuredClone(info.shiftedBounds);
  const offset = totalYupOffset(info);
  function addWorldBox(box?: EntityWorldAabb) {
    if (!box) { provisional = true; return; }
    updateBoundsFromPositions(bounds, [...box.min, ...box.max], Infinity, [-offset.x, -offset.y, -offset.z]);
  }
  if (recover) {
    const instances = original ? original.instancedGeometryAabbs : geometry.instancedGeometryAabbs;
    if (instances) for (const box of instances.values()) addWorldBox(box);
  }
  for (const [i, mesh] of geometry.meshes.entries()) {
    if (metadataOnly) {
      addWorldBox(original ? original.geometryAabbs[i] : mesh.geometryAabb);
    } else if (original) {
      if (!original.positions[i]?.length) { addWorldBox(original.geometryAabbs[i]); continue; }
      updateBoundsFromPositions(bounds, original.positions[i], undefined, original.origins[i]);
    } else if (mesh.compact) {
      const box = compactMeshBounds(mesh);
      if (box) updateBoundsFromPositions(bounds, Array.from(box), Infinity);
      else addWorldBox(mesh.geometryAabb);
    } else if (!meshIsResident(mesh)) {
      const box = releasedGeometryMetadata()?.bounds(key, mesh.expressId);
      if (box) updateBoundsFromPositions(bounds, [...box.min, ...box.max], Infinity);
      else addWorldBox(mesh.geometryAabb);
    } else {
      updateBoundsFromPositions(bounds, mesh.positions, undefined, mesh.origin);
    }
  }
  if (!Number.isFinite(bounds.min.x)) return { info, provisional: true };
  return {
    info: { ...info, shiftedBounds: bounds, originalBounds: sourceBoundsFromShifted(bounds, info.originShift) },
    provisional: provisional || metadataOnly,
  };
}
