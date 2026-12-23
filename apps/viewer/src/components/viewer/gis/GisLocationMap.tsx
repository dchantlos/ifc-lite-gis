/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useMemo } from 'react';
import { useTranslation } from '@/i18n';
import { useViewerStore } from '@/store';
import { resolveInstancedExportGate } from '@/utils/instancedExport';
import { LocationMap } from '../properties/location-map-gate';
import type { GisReview } from './GisWorkspace';

export default function GisLocationMap({ review: { modelId, georef } }: { review: GisReview }) {
  const { t } = useTranslation();
  const models = useViewerStore(s => s.models);
  const model = modelId ? models.get(modelId) : undefined;
  const legacyStore = useViewerStore(s => s.models.size ? null : s.ifcDataStore);
  const legacyGeometry = useViewerStore(s => s.models.size ? null : s.geometryResult);
  const { instancedModelRange, canExport } = useMemo(
    () => resolveInstancedExportGate(modelId ?? undefined, models), [modelId, models],
  );
  return (
    <section aria-label={t('properties.georef.locationContext')} className="flex h-full min-h-80 flex-col">
      <LocationMap fill dataStore={model?.ifcDataStore ?? legacyStore ?? undefined}
        mapConversion={georef?.mapConversion} projectedCRS={georef?.projectedCRS}
        coordinateInfo={georef?.coordinateInfo} lengthUnitScale={georef?.lengthUnitScale}
        geometryResult={canExport ? model?.geometryResult ?? legacyGeometry : null}
        instancedModelRange={instancedModelRange} modelName={model?.name} />
      <p className="px-3 pb-2 text-xs text-muted-foreground">{t('gis.verify')}</p>
    </section>
  );
}
