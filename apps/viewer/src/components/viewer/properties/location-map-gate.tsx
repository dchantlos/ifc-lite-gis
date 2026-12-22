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

import { Suspense, useState } from 'react';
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
  const [webgl] = useState(() => probeMapWebglSupport());
  if (!webgl.supported) return <MapLibreLocationMap {...props} />;

  return (
    <div>
      <fieldset aria-label={t('properties.locationMap.heading')} className="flex gap-1 px-3 py-1.5">
        {PROVIDERS.map(name => (
          <Button key={name} type="button" size="segment" variant="toggle" className="min-h-6"
            aria-pressed={provider === name} onClick={() => setProvider(name)}>{name}</Button>
        ))}
      </fieldset>
      {provider === 'MapLibre 2D' ? <MapLibreLocationMap {...props} /> : (
        <ChunkErrorBoundary label="3D view">
          <Suspense fallback={<LocationMapWaiting label={t('common.loading')} />}>
            <ArcgisLocationMap {...props} />
          </Suspense>
        </ChunkErrorBoundary>
      )}
    </div>
  );
}
