/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The location map's tiles come from an outside map service. A deploying
 * host can switch such requests off (`privacy.third-party`, see
 * `lib/features`); the map is then not mounted, so no tile is requested.
 * Its own module because `LocationMap.tsx` and its caller are at their size
 * budgets.
 */

import { Suspense, useCallback, useState, useSyncExternalStore } from 'react';
import { Box, Map as MapIcon } from 'lucide-react';
import { ChunkErrorBoundary } from '@/components/ChunkErrorBoundary';
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/i18n';
import { isFeatureEnabled, subscribeFeatureSelection } from '@/lib/features';
import { lazyChunk } from '@/lib/lazy-chunk';
import { getMapWebglVerdict, probeMapWebglSupport } from '@/lib/geo/map-webgl-support';
import { LocationMap as MapLibreLocationMap, type LocationMapProps } from './LocationMap';
import type { ArcgisOptions } from './ArcgisMapTools';
import { LocationMapWaiting } from './LocationMapWaiting';
import { useLocationMapReady } from './use-location-map-ready';

export type { PickedPosition } from './LocationMap';

const ArcgisLocationMap = lazyChunk(() => import('./ArcgisLocationMap'));
const ArcgisPlanMap = lazyChunk(() => import('./ArcgisPlanMap'));
const ARCGIS_VIEWS = ['ArcGIS 3D', 'ArcGIS 2D'] as const;
const PROVIDERS = import.meta.env?.VITE_SHOW_MAPLIBRE === 'true'
  ? [...ARCGIS_VIEWS, 'MapLibre 2D'] as const
  : ARCGIS_VIEWS;

export function LocationMap(props: LocationMapProps) {
  const { t } = useTranslation();
  const enabled = useSyncExternalStore(subscribeFeatureSelection, () => isFeatureEnabled('privacy.third-party'));
  const available = !!(enabled && props.mapConversion && props.projectedCRS);
  const ready = useLocationMapReady(available);
  if (!available) return null;
  if (getMapWebglVerdict()?.supported === false) return <MapLibreLocationMap key={props.instancedModelRange?.modelId} {...props} />;
  if (!ready) return <LocationMapWaiting label={t('common.loading')} />;
  const draft = !!(props.startPicking || props.onPinChange);
  return <LocationPreview key={draft ? 'draft' : 'model'} {...props} draft={draft} />;
}

function LocationPreview({ draft, ...props }: LocationMapProps & { draft: boolean }) {
  const { t } = useTranslation();
  const [provider, setProvider] = useState<typeof PROVIDERS[number]>(draft ? 'ArcGIS 2D' : 'ArcGIS 3D');
  const [options, setOptions] = useState<ArcgisOptions>({ basemap: 'canvas', layers: [] });
  const [webgl, setWebgl] = useState<boolean | null>(null);
  const startPreview = useCallback(() => setWebgl(probeMapWebglSupport().supported), []);
  // A long metadata panel can put the whole scene below the fold. Let the
  // main viewport use the GPU alone until the preview is actually reached.
  const observePreview = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      startPreview();
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (node.isConnected && entries.some(entry => entry.isIntersecting)) startPreview();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [startPreview]);
  // Keep the analyst's basemap and references, never the previous file's geometry or pending pin.
  const modelId = props.instancedModelRange?.modelId;
  if (webgl === false) return <MapLibreLocationMap key={modelId} {...props} />;
  const ArcgisMap = provider === 'ArcGIS 2D' ? ArcgisPlanMap : ArcgisLocationMap;

  return (
    <div className={`@container ${props.fill ? 'flex min-w-0 flex-1 flex-col' : ''}`}>
      <fieldset aria-label={t('properties.locationMap.heading')} className="mx-2 mt-2 flex min-w-0 flex-wrap gap-1 border border-b-0 border-border bg-muted p-1">
        {PROVIDERS.map(name => draft && name === 'ArcGIS 3D' ? null : (
          <Button key={name} type="button" size="segment" variant="ghost"
            className="min-h-7 flex-auto gap-1 px-1 text-2xs text-muted-foreground hover:bg-active-surface-hover aria-pressed:bg-active-surface aria-pressed:text-foreground aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-border [&_svg]:hidden @sm:[&_svg]:block [&_svg]:size-3.5 aria-pressed:[&_svg]:text-overlay-accent"
            onFocus={startPreview}
            aria-pressed={provider === name} onClick={() => {
              startPreview();
              if (provider !== name) props.onOriginElevation?.();
              setProvider(name);
            }}>
            {name === 'ArcGIS 3D' ? <Box /> : <MapIcon />}{name}
          </Button>
        ))}
      </fieldset>
      {provider === 'MapLibre 2D' ? <MapLibreLocationMap key={modelId} {...props} /> : webgl === null ? (
        <div ref={observePreview}><LocationMapWaiting label={t('common.loading')} /></div>
      ) : (
        <ChunkErrorBoundary key={provider} label="GIS">
          <Suspense fallback={<LocationMapWaiting label={t('common.loading')} />}>
            <ArcgisMap key={modelId} {...props} options={options} setOptions={setOptions} />
          </Suspense>
        </ChunkErrorBoundary>
      )}
    </div>
  );
}
