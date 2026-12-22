/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type SceneView from '@arcgis/core/views/SceneView';
import type { GeometryResult } from '@ifc-lite/geometry';
import { Button } from '@/components/ui/button';
import { useDialogs } from '@/components/ui/confirm-dialog';
import { toast } from '@/components/ui/toast';
import { useChanged } from '@/hooks/useChanged';
import { useTranslation } from '@/i18n';
import { buildMergedGLB } from '@/lib/geo/buildMergedGLB';
import { resolveArcgisPlacement, type ArcgisPlacement } from '@/lib/geo/arcgis-placement';
import { SCENE_VIEWER_PATH, viewerPath } from '@/route-path';
import { withInstancedMeshes, withReleasedExportGeometry, type InstancedModelRange } from '@/utils/instancedExport';
import { createArcgisView, SCENE_PAYLOAD, SCENE_READY, showLocationPin, showSceneMesh } from './arcgis-scene';
import type { LocationMapProps } from './LocationMap';
import { LocationMapWaiting } from './LocationMapWaiting';

const PREVIEW_LIMIT = 5_000_000;
const SCENE_LIMIT = 15_000_000;

// Keep the large-model pin usable without allocating a second copy of the whole scene.
async function sceneGlb(geometry: GeometryResult, range: InstancedModelRange | null, placement: ArcgisPlacement, limit: number) {
  if (geometry.totalVertices > limit) return null;
  return withReleasedExportGeometry(context => {
    const { meshes } = withInstancedMeshes(geometry, range, context);
    let vertices = 0;
    for (const mesh of meshes) {
      vertices += mesh.positions.length / 3;
      if (vertices > limit) return null;
    }
    return buildMergedGLB(meshes, placement.pivot);
  }, range?.modelId ? [range.modelId] : undefined, geometry);
}

export default function ArcgisLocationMap({
  dataStore, mapConversion, projectedCRS, coordinateInfo, lengthUnitScale,
  geometryResult, instancedModelRange = null, siteLocation,
}: LocationMapProps & { siteLocation?: boolean }) {
  const { t } = useTranslation();
  const { confirmDialog } = useDialogs();
  const [placement, setPlacement] = useState<ArcgisPlacement | null>(null);
  const [view, setView] = useState<SceneView | null>(null);
  const [sceneError, setSceneError] = useState<string>();
  const [error, setError] = useState<string>();
  const popupRequest = useRef<AbortController | null>(null);

  // A model or origin change replaces graphics, not the WebScene and its in-flight tile requests.
  const mountScene = useCallback((container: HTMLDivElement | null) => {
    if (!container) return;
    const scene = createArcgisView(container, true);
    void scene.when().then(() => {
      if (!scene.destroyed) setView(scene);
    }).catch((reason: unknown) => {
      if (scene.destroyed) return;
      console.error('[ArcGIS] Could not load the WebScene', reason);
      setSceneError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => {
      popupRequest.current?.abort();
      scene.destroy();
    };
  }, []);

  if (useChanged([dataStore, mapConversion, projectedCRS, coordinateInfo, lengthUnitScale, siteLocation, geometryResult, instancedModelRange, t])) {
    setPlacement(null);
    setError(undefined);
  }

  useEffect(() => {
    if (!view) return;
    const controller = new AbortController();
    const { signal } = controller;
    view.graphics.removeAll();
    async function load() {
      const position = await resolveArcgisPlacement({ dataStore, mapConversion, projectedCRS, coordinateInfo, lengthUnitScale, siteLocation });
      if (signal.aborted || !view) return;
      if (!position) throw new Error(t('properties.locationMap.projectionUnresolved'));
      setPlacement(position);
      const pin = showLocationPin(view, position);
      if (!geometryResult) return;
      const glb = await sceneGlb(geometryResult, instancedModelRange, position, PREVIEW_LIMIT);
      if (glb && !signal.aborted) await showSceneMesh(view, { placement: position, glb }, signal, pin);
    }
    void load().catch((reason: unknown) => {
      if (signal.aborted) return;
      console.error('[ArcGIS] Could not load the model preview', reason);
      setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => controller.abort();
  }, [view, dataStore, mapConversion, projectedCRS, coordinateInfo, lengthUnitScale, siteLocation, geometryResult, instancedModelRange, t]);

  async function openScene() {
    if (!geometryResult || !placement) return;
    if (geometryResult.totalVertices > SCENE_LIMIT) {
      toast.error(t('properties.locationMap.sceneTooLarge'));
      return;
    }
    if (geometryResult.totalVertices > PREVIEW_LIMIT && !await confirmDialog({
      description: t('properties.locationMap.largeScene'), confirmLabel: t('properties.locationMap.openScene'),
    })) return;

    // The same-origin child needs its opener to acknowledge readiness before the GLB transfer.
    const popup = window.open(viewerPath(SCENE_VIEWER_PATH), '_blank');
    if (!popup) {
      toast.error(t('properties.locationMap.sceneBlocked'));
      return;
    }
    popupRequest.current?.abort();
    const request = new AbortController();
    popupRequest.current = request;
    const timeout = window.setTimeout(() => {
      request.abort();
      if (!popup.closed) toast.error(t('properties.locationMap.mapLoadFailed'));
    }, 60_000);
    request.signal.addEventListener('abort', () => window.clearTimeout(timeout), { once: true });
    window.addEventListener('message', event => {
      if (event.source !== popup || event.origin !== window.location.origin || event.data?.type !== SCENE_READY) return;
      request.abort();
      void sceneGlb(geometryResult, instancedModelRange, placement, SCENE_LIMIT).then(glb => {
        if (!glb) throw new Error(t('properties.locationMap.sceneTooLarge'));
        popup.postMessage({ type: SCENE_PAYLOAD, payload: { placement, glb } }, window.location.origin, [glb]);
      }).catch((reason: unknown) => {
        console.error('[ArcGIS] Scene transfer failed', reason);
        const message = reason instanceof Error ? reason.message : String(reason);
        toast.error(message);
        popup.postMessage({ type: SCENE_PAYLOAD, error: message }, window.location.origin);
      });
    }, { signal: request.signal });
  }

  return (
    <div className="space-y-1.5">
      <div className="relative h-64 overflow-hidden border-y border-border">
        <div ref={mountScene} className="absolute inset-0" />
        {!view && !sceneError && <LocationMapWaiting label={t('common.loading')} />}
        {(sceneError || error) && <div role="alert" className="absolute inset-x-2 top-2 bg-background p-2 text-xs text-destructive">{sceneError ?? error}</div>}
      </div>
      {placement && (
        <div className="px-3 text-xs text-muted-foreground">
          {t('properties.locationMap.heading')} · {placement.lat.toFixed(5)}, {placement.lon.toFixed(5)}
        </div>
      )}
      {placement && geometryResult && (
        <Button type="button" variant="outline" size="sm" className="w-full" onClick={openScene}>
          <ExternalLink />{t('properties.locationMap.openScene')}
        </Button>
      )}
    </div>
  );
}
