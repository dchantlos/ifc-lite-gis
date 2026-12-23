/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { GeometryProcessor, type CoordinateInfo } from '@ifc-lite/geometry';
import { IfcParser } from '@ifc-lite/parser';
import { sourceBoundsFromShifted } from '@/hooks/ingest/federatedLandXmlStreamingBounds';
import { hashSource, memoryChunks } from '@/lib/model-placement/source-identity-hash';
import { inspectSpatialReference, type SpatialInspection } from '@/lib/geo/spatial-inspection';
import { createEmptyBounds, updateBoundsFromPositions } from '@/utils/localParsingUtils';

export type QuickLookMessage =
  | { status: 'measuring' | 'complete'; inspection: SpatialInspection }
  | { status: 'failed'; message: string };

/** Retain only the streaming bounds. No IFC meshes or entity tables cross into the viewer. */
async function measure(bytes: Uint8Array): Promise<CoordinateInfo | undefined> {
  const processor = new GeometryProcessor({
    preferNative: false, enableInstancing: false, tessellationQuality: 'lowest', skipSmallCuts: true, skipVoids: true,
  });
  const bounds = createEmptyBounds();
  try {
    for await (const event of processor.processStreaming(bytes, undefined, 512)) {
      if (event.type === 'unitRefused') return undefined;
      // Streaming camera bounds sample vertices. A long alignment may change direction between those samples.
      if (event.type === 'batch') {
        for (const mesh of event.meshes) updateBoundsFromPositions(bounds, mesh.positions, undefined, mesh.origin);
      }
      if (event.type === 'complete') {
        if (!event.totalMeshes || !Number.isFinite(bounds.min.x)) return undefined;
        const info = event.coordinateInfo;
        return { ...info, shiftedBounds: bounds, originalBounds: sourceBoundsFromShifted(bounds, info.originShift) };
      }
    }
    throw new Error('IFC measurement ended before completion.');
  } finally {
    processor.dispose();
  }
}

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  const send = (message: QuickLookMessage) => self.postMessage(message);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const contentId = await hashSource(bytes.length, memoryChunks(bytes));
    const store = await new IfcParser().parseColumnar(bytes.buffer, { disableWorkerScan: true });
    const source = { name: file.name, contentId, provisional: true };
    send({ status: 'measuring', inspection: await inspectSpatialReference(store, undefined, source) });
    const info = await measure(bytes);
    const inspection = await inspectSpatialReference(store, info, source);
    send({ status: 'complete', inspection });
  } catch (error) {
    console.error('[GIS] Quick Look failed', error);
    send({ status: 'failed', message: error instanceof Error ? error.message : String(error) });
  }
};
