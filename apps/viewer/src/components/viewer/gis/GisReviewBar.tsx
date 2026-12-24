/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { Suspense, useRef, useState } from 'react';
import { ClipboardCheck, ClipboardList, Globe, Layers, MapPin, MessagesSquare, MousePointer2, Table2 } from 'lucide-react';
import { ChunkErrorBoundary } from '@/components/ChunkErrorBoundary';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { usePanelControls } from '@/hooks/usePanelControls';
import { useAsyncRun } from '@/hooks/useAsyncRun';
import { useTranslation } from '@/i18n';
import { isFeatureEnabled } from '@/lib/features';
import { lazyChunk } from '@/lib/lazy-chunk';
import { modelSource } from '@/lib/model-source-format';
import { isPanelOffered } from '@/lib/panels/availability';
import { panelTitleKey } from '@/lib/panels/registry';
import { useViewerStore } from '@/store';
import type { GisReview, GisView } from './GisWorkspace';
import type { InspectionResult, InspectionSnapshot } from './SpatialInspector';

const SpatialInspector = lazyChunk(() => import('./SpatialInspector'));
const PublishingReadiness = lazyChunk(() => import('./PublishingReadiness'));

interface Props {
  review: GisReview;
  hasSelection: boolean;
  canMap: boolean;
  canSplit: boolean;
  onView: (view: GisView) => void;
  onLocation: (location: boolean) => void;
  onPick: (id: string | null) => void;
}

const action = 'h-7 shrink-0 gap-1 px-2 text-xs aria-pressed:bg-active-surface aria-pressed:text-active [&_svg]:size-3.5';
const reviewPanels = [
  { id: 'lists', Icon: Table2, label: 'gis.tables' },
  { id: 'validation', Icon: ClipboardCheck, label: panelTitleKey('validation') },
  { id: 'bcf', Icon: MessagesSquare, label: 'gis.issues' },
] as const;

export default function GisReviewBar({ review, hasSelection, canMap, canSplit, onView, onLocation, onPick }: Props) {
  const { t } = useTranslation();
  const { modelId, georef, view, showLocation } = review;
  const models = useViewerStore(s => s.models);
  const current = modelId ? models.get(modelId) : undefined;
  const picker = useRef<HTMLInputElement>(null);
  const inspection = useAsyncRun<InspectionResult, InspectionSnapshot>({ key: modelId, label: 'GIS inspection' });
  const startInspection = (file: File | null) => inspection.start(async run => {
    const { readInspection } = await import('./SpatialInspector');
    return readInspection(modelId, file, run);
  });
  const legacy = useViewerStore(s => !!s.ifcDataStore && s.models.size === 0);
  const [readiness, setReadiness] = useState<'idle' | 'open' | 'closed'>('idle');
  const ifc = legacy || (current && modelSource(current).kind === 'ifc');
  const canReview = ifc && isPanelOffered('validation');
  const loading = useViewerStore(s => s.loading);
  const expanded = useViewerStore(s => s.sidebarMode === 'expanded');
  const { openInHome, panelLocation, toggle } = usePanelControls();
  const inspecting = expanded && panelLocation('properties') === 'docked';
  const inspect = (location: boolean) => {
    if (!location) onPick(null);
    onLocation(location);
    openInHome('properties', 'ribbon');
  };
  const name = current?.name ?? t('properties.modelMetadata.ifcModel');
  const reference = georef?.source === 'siteLocation' ? t('properties.georef.check.code.SITE_LOCATION_ONLY')
    : georef?.projectedCRS?.name || (loading ? t('common.loading') : t('properties.georef.noProjectedCrs'));
  return (
    <section aria-label={t('layoutPresets.gis.title')} className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-divider bg-panel px-3 py-1">
      <MapPin className="size-4 shrink-0 text-overlay-accent" aria-hidden />
      {!modelId && !legacy ? (
        <>
          <p className="text-xs text-muted-foreground">{loading ? t('common.loading') : t('gis.start')}</p>
          {!loading && isFeatureEnabled('files.local') && <>
            <Input ref={picker} hidden type="file" accept=".ifc" aria-label={t('spatial.selectFile')}
              onChange={e => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (file) void startInspection(file);
              }} />
            <Button type="button" variant="outline" size="sm" className={action} onClick={() => picker.current?.click()}>
              <Globe />{t('spatial.quickLook')}
            </Button>
          </>}
        </>
      ) : <>
        {modelId && models.size > 1 ? (
          <Select value={modelId} onValueChange={id => { onPick(id); inspect(true); }}>
            <SelectTrigger aria-label={t('gis.reviewModel')} title={name} className="h-7 min-w-28 max-w-64 flex-1 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[...models.values()].map(model => <SelectItem key={model.id} value={model.id}>{model.name}</SelectItem>)}
            </SelectContent>
          </Select>
        ) : <span title={name} className="min-w-20 max-w-64 flex-1 truncate text-xs font-medium">{name}</span>}
        {ifc && (
          <Button type="button" size="sm" variant="outline" className={action} title={reference}
            disabled={loading || (!legacy && !current?.ifcDataStore)} onClick={() => void startInspection(null)}>
            <Globe />{t('spatial.title')}
            <span className="max-w-36 truncate font-mono text-muted-foreground">{reference}</span>
          </Button>
        )}
        {canReview && (
          <Button type="button" size="sm" variant="outline" className={action}
            disabled={loading || (!legacy && !current?.ifcDataStore)} onClick={() => setReadiness('open')}>
            <ClipboardList />{t('readiness.button')}
          </Button>
        )}
        {isFeatureEnabled('privacy.third-party') && (
          <div className="shrink-0 border-l border-divider pl-2" title={!canMap ? t('gis.needsMap') : !canSplit ? t('gis.splitHint') : undefined}>
            <SegmentedControl<GisView> size="sm" label={t('gis.view')} value={view} onValueChange={onView} options={[
              { value: 'model', label: t('gis.modelView') },
              { value: 'map', label: t('gis.mapView'), disabled: !canMap },
              { value: 'split', label: t('modelWorkspace.layout.split'), disabled: !canMap || !canSplit },
            ]} />
          </div>
        )}
        <div className="ml-auto flex max-w-full flex-wrap items-center gap-x-2">
          <div className="flex shrink-0 items-center gap-0.5">
            <Button type="button" size="sm" variant="ghost" className={action} title={t(panelTitleKey('hierarchy'))}
              aria-pressed={panelLocation('hierarchy') === 'docked'} onClick={() => toggle('hierarchy', 'ribbon')}>
              <Layers />{t('gis.contents')}
            </Button>
            <Button type="button" size="sm" variant="ghost" className={action}
              aria-pressed={inspecting && showLocation} onClick={() => inspect(true)}>
              <MapPin />{t('properties.locationMap.heading')}
            </Button>
            <Button type="button" size="sm" variant="ghost" className={action} disabled={!hasSelection}
              aria-pressed={inspecting && !showLocation} onClick={() => inspect(false)}>
              <MousePointer2 />{t('commands.category.selection')}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-0.5 border-l border-divider pl-2 empty:hidden">
            {reviewPanels.filter(({ id }) => isPanelOffered(id)).map(({ id, Icon, label }) => (
              <Button key={id} type="button" size="sm" variant="ghost" className={action}
                title={id === 'lists' ? t('gis.tablesHint') : undefined}
                aria-pressed={(id === 'lists' || expanded) && panelLocation(id) === 'docked'}
                onClick={() => id === 'lists' || expanded ? toggle(id, 'ribbon') : openInHome(id, 'ribbon')}>
                <Icon />{t(label)}
              </Button>
            ))}
          </div>
        </div>
      </>}
      {canReview && readiness !== 'idle' && <ChunkErrorBoundary label="GIS" layout="inline">
        <Suspense fallback={<output className="text-xs">{t('common.loading')}</output>}>
          <PublishingReadiness key={modelId} modelId={modelId} name={name} open={readiness === 'open'}
            onClose={() => setReadiness('closed')} onLocate={() => { onView('model'); inspect(false); }}
            onSpatial={() => void startInspection(null)} />
        </Suspense>
      </ChunkErrorBoundary>}
      {inspection.state.kind !== 'idle' && <ChunkErrorBoundary label="GIS" layout="inline">
        <Suspense fallback={<output className="text-xs">{t('common.loading')}</output>}>
          <SpatialInspector key={modelId} state={inspection.state} onClose={inspection.reset} />
        </Suspense>
      </ChunkErrorBoundary>}
    </section>
  );
}
