/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, ExternalLink, MapPin } from 'lucide-react';
import type SceneView from '@arcgis/core/views/SceneView';
import type Viewpoint from '@arcgis/core/Viewpoint';
import type { GeometryResult } from '@ifc-lite/geometry';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { useDialogs } from '@/components/ui/confirm-dialog';
import { toast } from '@/components/ui/toast';
import { useChanged } from '@/hooks/useChanged';
import { useLatestRef } from '@/hooks/useLatestRef';
import { formatLocaleNumber, useTranslation } from '@/i18n';
import { resolve } from '@/i18n/registry';
import { buildMergedGLB } from '@/lib/geo/buildMergedGLB';
import { hasLocationBounds, locationBounds } from '@/lib/geo/location-bounds';
import { MAP_PREVIEW_VERTEX_LIMIT } from '@/lib/geo/map-georef-guard';
import { resolveArcgisPlacement, sceneElevationSource, type ArcgisPlacement } from '@/lib/geo/arcgis-placement';
import { displayedTranslation } from '@/lib/model-placement/state';
import { useViewerStore } from '@/store';
import type { PreAlignmentSnapshot } from '@/store/federation-types';
import { withInstancedMeshes, withReleasedExportGeometry, type InstancedModelRange } from '@/utils/instancedExport';
import { createArcgisView, showLocationPin, showModelEnvelope, showSceneMesh } from './arcgis-scene';
import { sceneLaunch, sendScene } from './arcgis-scene-transfer';
import { ArcgisMapTools, type ArcgisControls } from './ArcgisMapTools';
import type { LocationMapProps } from './LocationMap';
import { LocationMapWaiting } from './LocationMapWaiting';

const SCENE_LIMIT = 15_000_000;

// Keep the large-model pin usable without allocating a second copy of the whole scene.
async function sceneGlb(geometry: GeometryResult, range: InstancedModelRange | null, placement: ArcgisPlacement,
  limit: number, original?: PreAlignmentSnapshot) {
  if (geometry.totalVertices > limit) return null;
  return withReleasedExportGeometry(context => {
    const { meshes } = withInstancedMeshes(geometry, range, context);
    let vertices = 0;
    for (const mesh of meshes) {
      vertices += mesh.positions.length / 3;
      if (vertices > limit) return null;
    }
    // A federated mesh may have been baked into a different model's coordinate frame.
    const source = original ? meshes.map((mesh, i) => {
      const positions = original.positions[i];
      if (!positions || positions.length !== mesh.positions.length) throw new Error(resolve('spatial.noBounds'));
      return { ...mesh, positions, origin: original.origins[i] };
    }) : meshes;
    // withInstancedMeshes includes workspace translations. Carry Z as a preview, never as an IFC height.
    const rise = original ? 0 : displayedTranslation(useViewerStore.getState().modelPlacement, range?.modelId ?? '__legacy__')[2];
    const pivot = { ...placement.pivot, y: placement.pivot.y + rise };
    const { glb, minY, maxY } = buildMergedGLB(source, pivot, placement.upScale);
    return {
      glb: new Blob([glb], { type: 'model/gltf-binary' }),
      workspaceShift: rise * placement.upScale,
      lower: placement.elevation + minY, upper: placement.elevation + maxY,
    };
  }, range?.modelId ? [range.modelId] : undefined, geometry);
}

export default function ArcgisLocationMap({
  dataStore, mapConversion, projectedCRS, coordinateInfo: frame, lengthUnitScale, modelName,
  geometryResult, instancedModelRange = null, siteLocation, fill, previewRing,
  options, setOptions,
}: LocationMapProps & ArcgisControls) {
  const { t, locale } = useTranslation();
  const modelId = instancedModelRange?.modelId ?? '__legacy__';
  const original = useViewerStore(state => {
    const model = state.models.get(modelId);
    return model?.alignmentReference ? model.preAlignment : undefined;
  });
  const coordinateInfo = useMemo(() => {
    const info = original?.coordinateInfo ?? frame;
    return info && !hasLocationBounds(info) ? locationBounds(modelId, geometryResult, info, original).info : info;
  }, [modelId, geometryResult, frame, original]);
  const { confirmDialog } = useDialogs();
  const [placement, setPlacement] = useState<ArcgisPlacement | null>(null);
  const [view, setView] = useState<SceneView | null>(null);
  const [home, setHome] = useState<Viewpoint | null>(null);
  const style = useLatestRef(options.basemap);
  const [sceneError, setSceneError] = useState<string>();
  const [error, setError] = useState<string>();
  const popupRequest = useRef<AbortController | null>(null);

  // A model or origin change replaces graphics, not the view and its in-flight tile requests.
  const mountScene = useCallback((container: HTMLDivElement | null) => {
    if (!container) return;
    const scene = createArcgisView(container, useViewerStore.getState().theme, style.current);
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
  }, [style]);

  if (useChanged([dataStore, mapConversion, projectedCRS, coordinateInfo, lengthUnitScale, siteLocation, geometryResult, instancedModelRange, original, previewRing, t])) {
    setPlacement(null);
    setHome(null);
    setError(undefined);
  }

  useEffect(() => {
    if (!view) return;
    const controller = new AbortController();
    const { signal } = controller;
    view.graphics.removeAll();
    async function load() {
      if (previewRing && view) return showModelEnvelope(view, previewRing, signal);
      if (geometryResult && coordinateInfo && !hasLocationBounds(coordinateInfo)) throw new Error(t('spatial.noBounds'));
      const position = await resolveArcgisPlacement({ dataStore, mapConversion, projectedCRS, coordinateInfo, lengthUnitScale, siteLocation });
      if (signal.aborted || !view) return;
      if (!position) throw new Error(t('properties.locationMap.projectionUnresolved'));
      setPlacement(position);
      const pin = await showLocationPin(view, position, signal);
      if (signal.aborted || !geometryResult) return;
      const model = await sceneGlb(geometryResult, instancedModelRange, position, MAP_PREVIEW_VERTEX_LIMIT, original);
      if (model && !signal.aborted) await showSceneMesh(view, {
        placement: position, glb: model.glb, workspaceShift: model.workspaceShift,
      }, signal, pin);
    }
    void load().then(() => {
      if (!signal.aborted) setHome(view.viewpoint.clone());
    }).catch((reason: unknown) => {
      if (signal.aborted) return;
      console.error('[ArcGIS] Could not load the model preview', reason);
      setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => controller.abort();
  }, [view, dataStore, mapConversion, projectedCRS, coordinateInfo, lengthUnitScale, siteLocation, geometryResult, instancedModelRange, original, previewRing, t]);

  async function openScene(inspectElevation: boolean) {
    if (!geometryResult || !placement) return;
    if (geometryResult.totalVertices > SCENE_LIMIT) {
      toast.error(t('properties.locationMap.sceneTooLarge'));
      return;
    }
    if (geometryResult.totalVertices > MAP_PREVIEW_VERTEX_LIMIT && !await confirmDialog({
      description: t('properties.locationMap.largeScene'), confirmLabel: t('properties.locationMap.openScene'),
    })) return;

    const { id, url } = sceneLaunch();
    if (!window.open(url, '_blank')) {
      toast.error(t('properties.locationMap.sceneBlocked'));
      return;
    }
    popupRequest.current?.abort();
    const request = new AbortController();
    popupRequest.current = request;
    try {
      await sendScene(id, request.signal, async () => {
        const state = useViewerStore.getState();
        const elevation = sceneElevationSource(placement, {
          dataStore, coordinateInfo, projectedCRS, modelName,
          view: state.mutationViews.get(modelId), edited: state.georefMutations.has(modelId),
        });
        const model = await sceneGlb(geometryResult, instancedModelRange, placement, SCENE_LIMIT, original);
        if (!model) throw new Error(t('properties.locationMap.sceneTooLarge'));
        const { glb, lower, upper, workspaceShift } = model;
        return { placement, glb, workspaceShift, elevation: { ...elevation, lower, upper }, inspectElevation };
      });
    } catch (reason) {
      if (request.signal.aborted) return;
      console.error('[ArcGIS] Scene transfer failed', reason);
      toast.error(reason instanceof Error && reason.name !== 'TimeoutError' ? reason.message : t('properties.locationMap.mapLoadFailed'));
    } finally {
      if (popupRequest.current === request) popupRequest.current = null;
    }
  }

  const degrees = (value: number) => formatLocaleNumber(locale, value, { minimumFractionDigits: 5, maximumFractionDigits: 5 });
  return (
    <div className={`mx-2 mb-2 border border-border ${fill ? 'flex flex-1 flex-col' : ''}`}>
      <div className={`relative w-full min-w-0 min-h-44 overflow-hidden bg-muted ${fill ? 'flex-1' : 'aspect-video max-h-64'}`}>
        <div ref={mountScene} className="absolute inset-0 [&_.esri-attribution]:!bg-background/90 [&_.esri-attribution]:!text-muted-foreground [&_.esri-attribution__link]:!text-foreground" />
        {view && <ArcgisMapTools view={view} onHome={home ? () => { view.viewpoint = home.clone(); } : undefined}
          options={options} setOptions={setOptions} />}
        {!view && !sceneError && <LocationMapWaiting label={t('common.loading')} />}
        {(sceneError || error) && <div role="alert" className="absolute inset-x-2 top-2 bg-background p-2 text-xs text-destructive">{sceneError ?? error}</div>}
      </div>
      {placement && (
        <div className="flex items-center justify-center gap-1.5 border-t border-border px-2 py-2 font-mono text-2xs text-muted-foreground" title={t('spatial.anchor')}>
          <MapPin aria-hidden className="size-3.5 shrink-0 text-overlay-accent" />
          <span className="sr-only">{t('properties.locationMap.heading')}</span>
          {degrees(placement.lat)}° · {degrees(placement.lon)}°
        </div>
      )}
      {placement && geometryResult && (
        <div className="flex items-stretch border-t border-border bg-muted">
          <Button type="button" variant="ghost" size="sm" className="h-auto min-h-8 min-w-0 flex-1 gap-1.5 whitespace-normal px-2 py-1.5 hover:bg-active-surface-hover [&_svg]:size-3.5" onClick={() => void openScene(false)}>
            {t('properties.locationMap.openScene')}<ExternalLink />
          </Button>
          <IconButton label={t('elevation.open')} size="sm" className="h-auto gap-1 border-l border-border px-2" onClick={() => void openScene(true)}>
            <ArrowUpDown /><span className="hidden @xs:inline">{t('properties.locationMap.elevation')}</span>
          </IconButton>
        </div>
      )}
    </div>
  );
}
