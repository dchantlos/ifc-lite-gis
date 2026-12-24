/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useState } from 'react';
import { Download, FolderOpen, Globe, LoaderCircle } from 'lucide-react';
import { detectFormat } from '@ifc-lite/parser';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useTranslation } from '@/i18n';
import { inspectLocalIfcAdmission } from '@/hooks/ingest/localIfcAdmission';
import { FORMAT_HEAD_BYTES } from '@/hooks/ingest/sourceBuffers';
import type { AsyncRunContext, AsyncRunState } from '@/hooks/useAsyncRun';
import { isFeatureEnabled } from '@/lib/features';
import { downloadBlob, modelExportFilename } from '@/lib/export/download';
import { locationBounds } from '@/lib/geo/location-bounds';
import { inspectSpatialReference, type SpatialInspection } from '@/lib/geo/spatial-inspection';
import { spatialReport } from '@/lib/geo/spatial-report';
import type { ControlResult, ReferenceFiles } from '@/lib/geo/survey-control';
import { EVENT_LOAD_FILE } from '@/lib/tours/events';
import { useViewerStore } from '@/store';
import { geometryForOwningModel } from '@/store/owningModelMeshes';
import type { QuickLookMessage } from '@/workers/gisQuickLook.worker';
import { PlacementDetails, SpatialOverview } from './SpatialOverview';
import { ReferenceEvidence, SurveyControl } from './SurveyControl';

export type InspectionSnapshot = { file: File | null; inspection: SpatialInspection };
export type InspectionResult = InspectionSnapshot | 'tooLarge' | 'notIfc' | 'unavailable';

export async function inspectLoaded(modelId: string | null): Promise<InspectionSnapshot | 'unavailable'> {
  const s = useViewerStore.getState();
  const model = modelId ? s.models.get(modelId) : null;
  const store = modelId ? model?.ifcDataStore : s.ifcDataStore;
  if (!store || store.relationshipsPending || model?.loadState === 'error') return 'unavailable';
  const key = modelId ?? '__legacy__';
  const edits = s.georefMutations.get(key);
  const view = s.mutationViews.get(key);
  const geometry = modelId ? geometryForOwningModel(s, modelId) : s.geometryResult;
  // Federation may have re-baked meshes into another model's CRS. Inspect this file's own frame.
  const original = model?.preAlignment;
  const { info, provisional } = locationBounds(key, geometry, geometry?.coordinateInfo, original);
  const inspection = await inspectSpatialReference(store, info, {
    name: model?.name ?? 'IFC',
    revision: s.sourceTags.get(key)?.revisionId,
    contentId: model?.sourceContentHash ?? (model?.processedModel && `sha256:${model.processedModel.sha256}`),
    aligned: !!original, provisional: provisional || !!model?.geometryRestorePending || !!model?.isUnboundedStreaming,
    edited: !!edits || !!view?.hasPendingChanges(),
  }, edits, view);
  return { file: null, inspection };
}

export async function readInspection(modelId: string | null, file: File | null,
  { signal, progress }: AsyncRunContext<InspectionSnapshot>): Promise<InspectionResult> {
  signal.throwIfAborted();
  if (!file) return inspectLoaded(modelId);
  const head = await file.slice(0, FORMAT_HEAD_BYTES).arrayBuffer();
  signal.throwIfAborted();
  if (detectFormat(head) !== 'ifc') return 'notIfc';
  if (inspectLocalIfcAdmission(file.size, undefined, 1)) return 'tooLarge';
  const worker = new Worker(new URL('../../../workers/gisQuickLook.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<InspectionSnapshot>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      worker.onmessage = ({ data }: MessageEvent<QuickLookMessage>) => {
        if (data.status === 'failed') reject(new Error(data.message));
        else if (data.status === 'measuring') progress({ file, inspection: data.inspection });
        else resolve({ file, inspection: data.inspection });
      };
      worker.onerror = e => reject(new Error(e.message));
      worker.onmessageerror = () => reject(new Error('Unreadable IFC inspection response'));
      worker.postMessage(file);
    });
  } finally {
    worker.terminate();
  }
}

export default function SpatialInspector({ state, onClose }: {
  state: AsyncRunState<InspectionResult, InspectionSnapshot>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const result = state.kind === 'succeeded' ? state.result : state.kind === 'running' ? state.progress : null;
  const snapshot = typeof result === 'object' ? result : null;
  const data = snapshot?.inspection;
  const file = snapshot?.file;
  const measuring = state.kind === 'running';
  const [controls, setControls] = useState<ControlResult[]>([]);
  const [files, setFiles] = useState<ReferenceFiles>({});
  const [tab, setTab] = useState('overview');
  const [exportError, setExportError] = useState<string>();
  const canOpen = useViewerStore(s => !s.loading && !s.models.size && !s.ifcDataStore);
  const download = (snapshot: SpatialInspection) => {
    try {
      const json = JSON.stringify(spatialReport(snapshot, controls, files), null, 2);
      downloadBlob(new Blob([json], { type: 'application/json' }), modelExportFilename(snapshot.source.name, 'json', '-spatial-review'));
      setExportError(undefined);
    } catch (error) {
      console.error('[GIS] Inspection export failed', error);
      setExportError(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent scrollBody className="max-w-4xl gap-0 p-0">
        <DialogHeader className="gap-1 border-b px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2 text-base">
            <Globe className="size-4 text-overlay-accent" />{t('spatial.title')}
          </DialogTitle>
          <DialogDescription className="truncate text-xs">
            {data ? `${data.source.name} · ${data.schema}` : file?.name ?? t('common.loading')}
          </DialogDescription>
        </DialogHeader>
        {data ? (
          <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
            <TabsList scrollable className="h-10 shrink-0 justify-start border-b px-3">
              <TabsTrigger value="overview">{t('spatial.quickLook')}</TabsTrigger>
              <TabsTrigger value="placement" disabled={measuring}>{t('spatial.placement')}</TabsTrigger>
              <TabsTrigger value="controls" disabled={measuring}>{t('spatial.control')}</TabsTrigger>
              {isFeatureEnabled('files.local') && <TabsTrigger value="files" disabled={measuring}>{t('spatial.files')}</TabsTrigger>}
            </TabsList>
            <DialogBody className="px-5 py-3 text-xs">
              <TabsContent value="overview"><SpatialOverview data={data} preview={!!file} measuring={measuring} /></TabsContent>
              <TabsContent value="placement"><PlacementDetails data={data} /></TabsContent>
              <TabsContent value="controls" forceMount hidden={tab !== 'controls'}>
                <SurveyControl data={data} controls={controls} onChange={setControls} />
              </TabsContent>
              {isFeatureEnabled('files.local') && <TabsContent value="files" forceMount hidden={tab !== 'files'}>
                <ReferenceEvidence data={data} files={files} onChange={setFiles} />
              </TabsContent>}
            </DialogBody>
          </Tabs>
        ) : state.kind === 'running' ? (
          <output className="flex items-center gap-2 p-6 text-sm">
            <LoaderCircle className="size-4 animate-spin" />{t('spatial.reading')}
          </output>
        ) : (
          <p role="alert" className="break-words p-6 text-sm text-destructive">
            {state.kind === 'failed' ? t('spatial.failed', { reason: state.error instanceof Error ? state.error.message : String(state.error) })
              : t(result === 'notIfc' ? 'spatial.notIfc' : result === 'tooLarge' ? 'spatial.tooLarge' : 'spatial.unavailable')}
          </p>
        )}
        {exportError && <p role="alert" className="px-5 text-xs text-destructive">{exportError}</p>}
        <DialogFooter className="flex-wrap items-center gap-2 border-t bg-muted/30 px-5 py-3">
          {data && <span className="mr-auto text-xs text-muted-foreground">{t('spatial.readOnly')}</span>}
          {data && !measuring && isFeatureEnabled('export.files') && (
            <Button size="sm" variant="outline" onClick={() => download(data)}><Download />{t('spatial.download')}</Button>
          )}
          {data && file && canOpen && isFeatureEnabled('files.local') && (
            <Button size="sm" onClick={() => {
              onClose();
              window.dispatchEvent(new CustomEvent(EVENT_LOAD_FILE, { detail: file }));
            }}><FolderOpen />{t('spatial.open')}</Button>
          )}
          <Button variant="ghost" size="sm" onClick={onClose}>{t('common.close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
