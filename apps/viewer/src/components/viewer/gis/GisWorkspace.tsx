/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { createContext, Suspense, useContext, useMemo, useState, type ReactNode } from 'react';
import { ChunkErrorBoundary } from '@/components/ChunkErrorBoundary';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { toast } from '@/components/ui/toast';
import { useChanged } from '@/hooks/useChanged';
import { useTranslation } from '@/i18n';
import { isFeatureEnabled } from '@/lib/features';
import { getEffectiveGeoreference, type EffectiveGeoreference } from '@/lib/geo/effective-georef';
import { hasUsableMapGeoref } from '@/lib/geo/map-georef-guard';
import { lazyChunk } from '@/lib/lazy-chunk';
import { GIS_PRESET, isLayoutPresetOffered } from '@/lib/panels/layout-presets';
import { useViewerStore, type ViewerState } from '@/store';
import { applyLayoutPreset, restoreBimWorkspace, useLayoutPreset } from '@/store/layoutPreset';
import { resolveEntityRef } from '@/store/resolveEntityRef';
import { planPaneWidth, splitFits, useSplitWidth } from '../model/model-layout';

const GisReviewBar = lazyChunk(() => import('./GisReviewBar'));
const GisLocationMap = lazyChunk(() => import('./GisLocationMap'));

export function GisWorkspaceSwitch() {
  const { t } = useTranslation();
  const gis = useLayoutPreset(s => s.record?.active === 'gis');
  const modeling = useViewerStore(s => s.workspaceMode === 'model');
  if (modeling || (!gis && !isLayoutPresetOffered(GIS_PRESET))) return null;
  return (
    <SegmentedControl
      className="mr-2 shrink-0 bg-muted" size="sm" label={t('gis.workspace')}
      value={gis ? 'gis' : 'bim'}
      options={[{ value: 'bim', label: 'BIM' }, { value: 'gis', label: 'GIS' }]}
      onValueChange={value => {
        if ((value === 'gis') === gis) return;
        try {
          if (value === 'gis') applyLayoutPreset('gis');
          else restoreBimWorkspace();
        } catch (error) {
          console.error('[GIS] Could not switch workspace', error);
          toast.error(t('gis.switchFailed'));
        }
      }}
    />
  );
}

export type GisView = 'model' | 'map' | 'split';

export interface GisReview {
  modelId: string | null;
  georef: EffectiveGeoreference | null;
  view: GisView;
  showLocation: boolean;
}

const GisContext = createContext<GisReview | null>(null);
export const useGisReview = () => useContext(GisContext);

function reviewModelId(state: ViewerState, picked: string | null): string | null {
  const { models, selectedModelId, selectedEntity, selectedEntityId, activeModelId, siteContextModels } = state;
  if (picked && models.has(picked)) return picked;
  if (selectedModelId && models.has(selectedModelId)) return selectedModelId;
  const owner = selectedEntity?.modelId ?? (selectedEntityId !== null ? resolveEntityRef(selectedEntityId).modelId : null);
  if (owner && models.has(owner)) return owner;
  if (activeModelId && models.has(activeModelId) && !siteContextModels.has(activeModelId)) return activeModelId;
  for (const id of models.keys()) if (!siteContextModels.has(id)) return id;
  return models.keys().next().value ?? null;
}

/** Keep the review target separate from both the selection and the editing model. */
export function GisWorkspace({ children }: { children: ReactNode }) {
  const preset = useLayoutPreset(s => s.record?.active === 'gis');
  const enabled = useViewerStore(s => preset && !s.isMobile && s.workspaceMode !== 'model') && isLayoutPresetOffered(GIS_PRESET);
  const [picked, setPicked] = useState<string | null>(null);
  const [location, setLocation] = useState(false);
  const [preferred, setPreferred] = useState<GisView>('split');
  const selection = useViewerStore(s => enabled ? s.selectedEntity : null);
  const id = useViewerStore(s => enabled ? s.selectedEntityId : null);
  const selectedModel = useViewerStore(s => enabled ? s.selectedModelId : null);
  const hasSelection = useViewerStore(s => enabled && (!!s.selectedLandXmlSource || (!s.selectedModelId
    && (!!s.selectedEntity || s.selectedEntityId !== null || s.selectedEntities.length > 0 || s.selectedEntitiesSet.size > 0))));
  if (useChanged([enabled, selection, id, selectedModel, hasSelection])) {
    setPicked(null);
    setLocation(false);
    if (!enabled) setPreferred('split');
  }
  const modelId = useViewerStore(s => enabled ? reviewModelId(s, picked) : null);
  const dataStore = useViewerStore(s => !enabled ? null : modelId ? s.models.get(modelId)?.ifcDataStore : s.ifcDataStore);
  const coordinates = useViewerStore(s => !enabled ? null : (modelId ? s.models.get(modelId)?.geometryResult : s.geometryResult)?.coordinateInfo);
  const edits = useViewerStore(s => enabled ? s.georefMutations.get(modelId ?? '__legacy__') : undefined);
  const georef = useMemo(() => getEffectiveGeoreference(dataStore, coordinates ?? undefined, edits),
    [dataStore, coordinates, edits]);
  const width = useSplitWidth();
  const canMap = isFeatureEnabled('privacy.third-party') && hasUsableMapGeoref(georef);
  const view = !canMap || (preferred === 'split' && !splitFits(width)) ? 'model' : preferred;
  const review = useMemo(() => enabled ? { modelId, georef, view, showLocation: location || !hasSelection } : null,
    [enabled, modelId, georef, view, location, hasSelection]);
  return (
    <GisContext.Provider value={review}>
      {review && (
        <ChunkErrorBoundary label="GIS" layout="inline">
          <Suspense fallback={null}>
            <GisReviewBar review={review} hasSelection={hasSelection} canMap={canMap} canSplit={splitFits(width)}
              onView={setPreferred} onLocation={setLocation} onPick={setPicked} />
          </Suspense>
        </ChunkErrorBoundary>
      )}
      {children}
    </GisContext.Provider>
  );
}

/** The viewport stays at the same React position (and size in Map view) so its GPU device and camera survive. */
export function GisMapSplit({ children, width }: { children: ReactNode; width: number }) {
  const review = useGisReview();
  const mapOnly = review?.view === 'map';
  return (
    <div className="relative flex min-h-0 flex-1">
      <div inert={mapOnly} className={mapOnly ? 'invisible absolute inset-0' : 'min-w-0 flex-1'}>
        {children}
      </div>
      {review && review.view !== 'model' && (
        <div className="min-w-0 overflow-auto border-l border-divider bg-panel"
          style={{ width: mapOnly ? '100%' : planPaneWidth('split', width) }}>
          <ChunkErrorBoundary label="GIS">
            <Suspense fallback={null}>
              <GisLocationMap key={review.modelId} review={review} />
            </Suspense>
          </ChunkErrorBoundary>
        </div>
      )}
    </div>
  );
}
