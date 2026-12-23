/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { CoordinateInfo, GeometryResult } from '@ifc-lite/geometry';
import { compactMeshBounds } from '@ifc-lite/geometry/compact';
import { sourceBoundsFromShifted } from '@/hooks/ingest/federatedLandXmlStreamingBounds';
import { meshIsResident } from '@/lib/geometry-backing/geometry-readback';
import { releasedGeometryMetadata } from '@/lib/geometry-backing/released-geometry-metadata';
import type { PreAlignmentSnapshot } from '@/store/federation-types';
import { updateBoundsFromPositions } from '@/utils/localParsingUtils';
import { MAP_PREVIEW_VERTEX_LIMIT } from './map-georef-guard';

/** Keep the camera box (including instances), widening it with available vertices in the source model's frame. */
export function locationBounds(
  key: string, geometry: GeometryResult | null | undefined, coordinates?: CoordinateInfo, original?: PreAlignmentSnapshot,
) {
  const info = original?.coordinateInfo ?? coordinates;
  let provisional = !!info?.boundsRecoveryFallbackCount;
  if (!geometry || !info) return { info, provisional };
  if (geometry.totalVertices > MAP_PREVIEW_VERTEX_LIMIT) return { info, provisional: true };

  const bounds = structuredClone(info.shiftedBounds);
  for (const [i, mesh] of geometry.meshes.entries()) {
    if (original) {
      if (!original.positions[i]?.length) { provisional = true; continue; }
      updateBoundsFromPositions(bounds, original.positions[i], undefined, original.origins[i]);
    } else if (mesh.compact) {
      const box = compactMeshBounds(mesh);
      if (box) updateBoundsFromPositions(bounds, Array.from(box));
      else provisional = true;
    } else if (!meshIsResident(mesh)) {
      const box = releasedGeometryMetadata()?.bounds(key, mesh.expressId);
      if (box) updateBoundsFromPositions(bounds, [...box.min, ...box.max]);
      else provisional = true;
    } else {
      updateBoundsFromPositions(bounds, mesh.positions, undefined, mesh.origin);
    }
  }
  return {
    info: { ...info, shiftedBounds: bounds, originalBounds: sourceBoundsFromShifted(bounds, info.originShift) },
    provisional,
  };
}
