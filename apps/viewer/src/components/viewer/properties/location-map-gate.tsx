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

import { Suspense, useCallback, useState } from 'react';
import { Box, Map as MapIcon } from 'lucide-react';
import { ChunkErrorBoundary } from '@/components/ChunkErrorBoundary';
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/i18n';
import { isFeatureEnabled } from '@/lib/features';
import { lazyChunk } from '@/lib/lazy-chunk';
import { getMapWebglVerdict, probeMapWebglSupport } from '@/lib/geo/map-webgl-support';
import { LocationMap as MapLibreLocationMap, type LocationMapProps } from './LocationMap';
import { LocationMapWaiting } from './LocationMapWaiting';
import { useLocationMapReady } from './use-location-map-ready';

export type { PickedPosition } from './LocationMap';

const ArcgisLocationMap = lazyChunk(() => import('./ArcgisLocationMap'));
const PROVIDERS = ['ArcGIS 3D', 'MapLibre 2D'] as const;
type Props = LocationMapProps & { siteLocation?: boolean };

export function LocationMap(props: Props) {
  const { t } = useTranslation();
  const enabled = isFeatureEnabled('privacy.third-party');
  const preview = !!(props.mapConversion && props.projectedCRS && !props.onPinChange && !props.startPicking);
  const ready = useLocationMapReady(enabled && preview);
  if (!enabled) return null;
  // The placement draft needs the 2D editor's draggable pin before there is a saved location.
  if (!preview || getMapWebglVerdict()?.supported === false) return <MapLibreLocationMap {...props} />;
  if (!ready) return <LocationMapWaiting label={t('common.loading')} />;
  return <LocationPreview {...props} />;
}

function LocationPreview(props: Props) {
  const { t } = useTranslation();
  const [provider, setProvider] = useState<typeof PROVIDERS[number]>('ArcGIS 3D');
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
  if (webgl === false) return <MapLibreLocationMap {...props} />;

  return (
    <div className={props.fill ? 'flex flex-1 flex-col' : undefined}>
      <fieldset aria-label={t('properties.locationMap.heading')} className="mx-3 mt-2 flex min-w-0 gap-1 border border-b-0 border-border bg-muted p-1">
        {PROVIDERS.map(name => (
          <Button key={name} type="button" size="segment" variant="ghost"
            className="min-h-7 flex-1 gap-1 px-1.5 text-muted-foreground hover:bg-active-surface-hover aria-pressed:bg-active-surface aria-pressed:text-foreground aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-border [&_svg]:size-3.5 aria-pressed:[&_svg]:text-overlay-accent"
            onFocus={name === 'ArcGIS 3D' ? startPreview : undefined}
            aria-pressed={provider === name} onClick={() => setProvider(name)}>
            {name === 'ArcGIS 3D' ? <Box /> : <MapIcon />}{name}
          </Button>
        ))}
      </fieldset>
      {provider === 'MapLibre 2D' ? <MapLibreLocationMap {...props} /> : webgl === null ? (
        <div ref={observePreview}><LocationMapWaiting label={t('common.loading')} /></div>
      ) : (
        <ChunkErrorBoundary label="3D view">
          <Suspense fallback={<LocationMapWaiting label={t('common.loading')} />}>
            <ArcgisLocationMap {...props} />
          </Suspense>
        </ChunkErrorBoundary>
      )}
    </div>
  );
}
