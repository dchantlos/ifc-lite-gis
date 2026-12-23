/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import '@arcgis/core/assets/esri/themes/light/main.css';
import { useCallback, useRef, useState } from 'react';
import { Circle, Diamond, SquareDashed } from 'lucide-react';
import MapView from '@arcgis/core/views/MapView';
import type Extent from '@arcgis/core/geometry/Extent';
import { PlainButton } from '@/components/ui/plain-button';
import { toast } from '@/components/ui/toast';
import { useChanged } from '@/hooks/useChanged';
import { useLatestRef } from '@/hooks/useLatestRef';
import { useTranslation } from '@/i18n';
import { computeFootprintGeoJSON, type LatLon } from '@/lib/geo/reproject';
import { useViewerStore } from '@/store';
import { ArcgisMapTools, type ArcgisControls } from './ArcgisMapTools';
import { bindPlanPin, showPlan } from './arcgis-plan';
import { sampleGround } from './arcgis-ground';
import { previewMap } from './arcgis-preview';
import { LocationMapPanel, useMapLocation, type LocationMapProps } from './LocationMap';
import { LOCATION_MAP_HEIGHT, LocationMapWaiting } from './LocationMapWaiting';
import { useLocationPin } from './use-location-map-editing';

type LoadedPlan = Awaited<ReturnType<typeof showPlan>> & {
  view: MapView;
  clear?: () => void;
};

export default function ArcgisPlanMap({ options, setOptions, ...props }: LocationMapProps & ArcgisControls) {
  const { t } = useTranslation();
  const { mapConversion, projectedCRS, lengthUnitScale = 1, previewRing,
    initialArea, fill, editable, siteLocation, onPinChange, onApplyPosition } = props;
  const location = useMapLocation(props);
  const coordinateInfo = location.bounds.info;
  const { latLon, locationKind, pickingOrigin, siteReference, mapState } = location;
  const site = siteLocation ? latLon ?? undefined : siteReference?.location;
  const origin = locationKind === 'origin' && !siteLocation ? latLon : null;
  const [plan, setPlan] = useState<LoadedPlan>();
  const [failed, setFailed] = useState(false);
  const live = useRef<LoadedPlan | undefined>(undefined);
  const style = useLatestRef(options.basemap);
  const clearMarker = useCallback(() => live.current?.clear?.(), []);
  const elevationAt = useCallback(async (position: LatLon, signal: AbortSignal) => {
    const view = live.current?.view;
    return view ? sampleGround(view, position, signal) : null;
  }, []);
  const editing = useLocationPin({
    editable, pickingOrigin, projectedCRS, lengthUnitScale, onPinChange, onApplyPosition, clearMarker,
    terrain: { source: 'Esri World Elevation', sample: elevationAt },
    initialOrigin: props.onOriginElevation && (plan || failed) ? latLon : undefined, onOriginElevation: props.onOriginElevation,
  });
  const { setPickedLatLon } = editing;
  const ready = pickingOrigin || mapState === 'ready';
  const mountPlan = useCallback((container: HTMLDivElement | null) => {
    if (!container || !ready) return;
    const controller = new AbortController();
    const { signal } = controller;
    let view: MapView | undefined;
    async function open(node: HTMLDivElement) {
      const map = previewMap(useViewerStore.getState().theme, '2d', style.current);
      view = new MapView({
        container: node, map, center: latLon ? [latLon.lon, latLon.lat] : [0, 20], zoom: latLon ? 15 : 1,
        constraints: { snapToZoom: false, rotationEnabled: false }, popupEnabled: false,
        ui: { components: ['zoom'] },
      });
      const ring = previewRing ?? (!pickingOrigin && mapConversion && projectedCRS && coordinateInfo
        ? await computeFootprintGeoJSON(mapConversion, projectedCRS, coordinateInfo, lengthUnitScale) : null);
      if (signal.aborted) return;
      await view.when();
      if (signal.aborted) return;
      const frame = await showPlan(view, signal, {
        ring, location: !ring && !site ? latLon : origin, site, area: pickingOrigin ? initialArea : undefined,
      });
      if (signal.aborted) return;
      const clear = editable ? bindPlanPin(view, setPickedLatLon) : undefined;
      live.current = { view, ...frame, clear };
      setPlan(live.current);
    }
    void open(container).catch(error => {
      if (signal.aborted) return;
      console.warn('[ArcGIS] Could not display the 2D map', error);
      setFailed(true);
    });
    return () => {
      controller.abort();
      live.current = undefined;
      view?.destroy();
    };
  }, [ready, style, latLon, mapConversion, projectedCRS, coordinateInfo, lengthUnitScale, previewRing,
    pickingOrigin, initialArea, origin, site, editable, setPickedLatLon]);

  if (useChanged([mountPlan])) {
    setPlan(undefined);
    setFailed(false);
    setPickedLatLon(null);
  }

  function locate(target: LatLon | Extent) {
    void plan?.view.goTo('lat' in target ? { center: [target.lon, target.lat], zoom: 18 } : target).catch(error => {
      if (error?.name === 'AbortError') return;
      console.warn('[ArcGIS] Could not centre the map', error);
      toast.error(t('properties.locationMap.mapLoadFailed'));
    });
  }

  return (
    <LocationMapPanel {...props} location={location} editing={editing} arcgis
      map={{ mapReady: ready, mapUnavailable: failed ? 'map_load_failed' : null }}>
      <div className={`flex flex-col ${fill ? 'absolute inset-0' : 'relative'}`}>
        <div className={`relative overflow-hidden bg-muted ${fill ? 'min-h-40 flex-1' : LOCATION_MAP_HEIGHT}`}>
          <div ref={mountPlan} className={`absolute inset-0 ${editable ? '[&_.esri-view-surface]:cursor-crosshair' : ''} [&_.esri-attribution]:!bg-background/90 [&_.esri-attribution]:!text-muted-foreground [&_.esri-attribution__link]:!text-foreground`} />
          {!plan && <div className="absolute inset-0 bg-muted"><LocationMapWaiting label={t('common.loading')} /></div>}
          {plan && <ArcgisMapTools view={plan.view} onHome={plan.home} options={options} setOptions={setOptions} />}
          {plan && editable && !pickingOrigin && !editing.pickedLatLon && (
            <div className="pointer-events-none absolute bottom-6 left-2 rounded border bg-popover/90 px-2 py-1 text-2xs text-muted-foreground">
              {t('properties.locationMap.clickToPlacePin')}
            </div>
          )}
        </div>
        {plan && (plan.envelope || origin || site) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-3 py-1 text-2xs text-muted-foreground">
            {plan.envelope && <PlainButton className="flex items-center gap-1 hover:text-foreground"
              onClick={() => { if (plan.envelope) locate(plan.envelope); }}>
              <SquareDashed className="size-3.5 text-overlay-accent" />{t('spatial.extent')}
            </PlainButton>}
            {origin && <PlainButton className="flex items-center gap-1 hover:text-foreground" onClick={() => locate(origin)}>
              <Circle className="size-2.5 fill-current" />{t('spatial.origin')}
            </PlainButton>}
            {site && <PlainButton className="flex items-center gap-1 hover:text-foreground" onClick={() => locate(site)}>
              <Diamond className="size-3 fill-current" />{t('spatial.site')}
            </PlainButton>}
          </div>
        )}
      </div>
    </LocationMapPanel>
  );
}
