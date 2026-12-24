/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useMemo, useRef, useState } from 'react';
import { Boxes, Building2, ClipboardCheck, Database, Download, FileCheck2, FileUp, Milestone, Network, RefreshCw, Tags, Warehouse } from 'lucide-react';
import type { IDSDocument } from '@ifc-lite/ids';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { useAsyncRun } from '@/hooks/useAsyncRun';
import { useTranslation } from '@/i18n';
import { isFeatureEnabled } from '@/lib/features';
import { bcfExportFilename, downloadFile, modelExportFilename } from '@/lib/export/download';
import { activeDefinition, MAX_DEFINITION_BYTES } from '@/lib/validation/definition-library-core';
import { useViewerStore } from '@/store';
import { selectOnlyEntity } from '../properties/useSelectAssembly';
import { checkReadiness, targets, type ReadinessReport, type Target } from './readiness-checks';
import { ReadinessResults } from './ReadinessResults';

const icons = {
  building: Building2, object: Boxes, indoors: Warehouse, database: Database,
  assets: Tags, transport: Milestone, utilities: Network, custom: FileCheck2,
};

interface Props {
  modelId: string | null;
  name: string;
  open: boolean;
  onClose: () => void;
  onLocate: () => void;
  onSpatial: () => void;
}

function failure(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export default function PublishingReadiness({ modelId, name, open, onClose, onLocate, onSpatial }: Props) {
  const { t, locale } = useTranslation();
  const [target, setTarget] = useState<Target>('building');
  const [includeIds, setIncludeIds] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const key = modelId ?? '__legacy__';
  const model = useViewerStore(s => modelId ? s.models.get(modelId) : undefined);
  const store = useViewerStore(s => modelId ? s.models.get(modelId)?.ifcDataStore : s.ifcDataStore);
  const geometry = useViewerStore(s => modelId ? s.models.get(modelId)?.geometryResult : s.geometryResult);
  const version = useViewerStore(s => s.mutationVersion);
  const edits = useViewerStore(s => s.georefMutations.get(key));
  const revision = useViewerStore(s => s.sourceTags.get(key)?.revisionId);
  const loading = useViewerStore(s => s.loading);
  const ids = useViewerStore(s => {
    const active = activeDefinition(s.validationDefinitions, 'ids');
    return s.idsDocument ?? (active?.kind === 'ids' ? active.document : null);
  });
  const audit = useViewerStore(s => s.idsAuditReport);
  const auditing = useViewerStore(s => s.idsAuditing || s.idsLoading);
  const local = useAsyncRun<IDSDocument>({ key: store, label: 'GIS IDS import' });
  const localDocument = local.state.kind === 'succeeded' ? local.state.result : null;
  const document = localDocument ?? ids;
  const useIds = target === 'custom' || includeIds;
  const checkedDocument = useIds ? document : null;
  const badIds = useIds && !localDocument && audit?.status === 'error';
  const subject = useMemo(() => ({ store, geometry, revision, version, edits, target, checkedDocument, locale, badIds,
    alignment: model?.federationAlignmentStatus, diagnostics: model?.diagnostics, content: model?.sourceContentHash }),
  [store, geometry, revision, version, edits, target, checkedDocument, locale, badIds,
    model?.federationAlignmentStatus, model?.diagnostics, model?.sourceContentHash]);
  const check = useAsyncRun<ReadinessReport>({ key: subject, label: 'GIS publishing readiness' });
  const report = check.state.kind === 'succeeded' ? check.state.result : null;
  const save = useAsyncRun({ key: report, label: 'GIS report export' });
  const unavailable = !store || loading || model?.isUnboundedStreaming || store.relationshipsPending
    || (model?.loadState !== undefined && model.loadState !== 'complete');
  const busy = local.busy || check.busy || save.busy;
  const run = () => void check.start(({ signal }) => checkReadiness(modelId, target, checkedDocument, locale, signal));

  function close() {
    if (check.busy) check.reset();
    if (local.busy) local.reset();
    save.reset();
    onClose();
  }

  function load(file: File) {
    check.reset();
    setIncludeIds(true);
    void local.restart(async ({ signal }) => {
      if (file.size > MAX_DEFINITION_BYTES) throw new Error(t('readiness.idsTooLarge'));
      const { auditIDSDocument, parseIDS } = await import('@ifc-lite/ids');
      const xml = await file.text();
      signal.throwIfAborted();
      const parsed = parseIDS(xml);
      const result = await auditIDSDocument(xml);
      if (result.status === 'error' || !parsed.specifications.length) {
        throw new Error([t('idsPanel.documentHasErrors'), result.issues.find(i => i.severity === 'error')?.message].join(' '));
      }
      return parsed;
    });
  }

  function download(format: 'json' | 'bcf') {
    if (!report || !isFeatureEnabled('export.files')) return;
    void save.start(async ({ signal }) => {
      const filename = modelExportFilename(report.source.name, format, `-gis-${report.target}`);
      if (format === 'json') {
        downloadFile(JSON.stringify(report, null, 2), filename, 'application/json');
      } else if (isFeatureEnabled('check.bcf')) {
        const { readinessBcf } = await import('./readiness-bcf');
        const blob = await readinessBcf(report, useViewerStore.getState().bcfAuthor);
        signal.throwIfAborted();
        downloadFile(blob, bcfExportFilename(filename));
      }
    });
  }

  if (!open) return null;
  return (
    <Dialog open onOpenChange={value => { if (!value) close(); }}>
      <DialogContent scrollBody className="max-w-4xl gap-0 p-0">
        <DialogHeader className="gap-1 border-b px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2 text-base">
            <ClipboardCheck className="size-4 text-overlay-accent" />{t('readiness.title')}
          </DialogTitle>
          <DialogDescription className="truncate text-xs" title={name}>{name} · {store?.schemaVersion}</DialogDescription>
        </DialogHeader>
        {report ? (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-5 py-2 text-xs">
              <div className="min-w-0 flex-1 space-y-1">
                <strong>{report.targetName}</strong>
                {report.ids && <span className="ml-2 break-all">{t('readiness.ids', { title: report.ids.title })}</span>}
                <p className="text-muted-foreground">{t(`readiness.goal.${report.target}`)}</p>
              </div>
              <Button variant="outline" size="sm" onClick={check.reset} disabled={busy}>{t('readiness.changeTarget')}</Button>
              <Button variant="outline" size="sm" onClick={run} disabled={busy || unavailable}>
                <RefreshCw />{t('readiness.recheck')}
              </Button>
            </div>
            <ReadinessResults report={report} spatial={() => { close(); onSpatial(); }}
              locate={expressId => {
                close();
                selectOnlyEntity({ modelId: modelId ?? 'legacy', expressId });
                onLocate();
              }} />
          </>
        ) : (
          <DialogBody className="space-y-4 px-5 py-4 text-xs">
            <fieldset className="space-y-2" disabled={busy}>
              <legend className="text-sm font-medium">{t('readiness.choose')}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {targets.map(option => {
                  const Icon = icons[option];
                  return (
                    <Button key={option} type="button" size="sm" variant="outline" aria-pressed={target === option}
                      aria-label={t(`readiness.target.${option}`)}
                      className="h-auto min-w-0 items-start justify-start gap-3 whitespace-normal px-3 py-3 text-left aria-pressed:border-foreground aria-pressed:bg-active-surface"
                      onClick={() => { setTarget(option); check.reset(); }}>
                      <Icon aria-hidden className="mt-0.5 text-overlay-accent" />
                      <span><strong>{t(`readiness.target.${option}`)}</strong>
                        <span className="mt-1 block font-normal leading-relaxed text-muted-foreground">{t(`readiness.goal.${option}`)}</span>
                      </span>
                    </Button>
                  );
                })}
              </div>
            </fieldset>
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-divider p-3">
              <Checkbox label={t('readiness.includeIds')} checked={useIds} disabled={target === 'custom' || busy}
                onCheckedChange={setIncludeIds} />
              {document && local.state.kind !== 'failed' && <span className="min-w-0 flex-1 truncate" title={document.info.title}>{document.info.title}</span>}
              {isFeatureEnabled('files.local') && <>
                <Input hidden ref={picker} type="file" accept=".ids" aria-label={t('idsPanel.loadFile')} onChange={e => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  if (file) load(file);
                }} />
                <Button type="button" variant="outline" size="sm" disabled={busy} className="ml-auto"
                  onClick={() => picker.current?.click()}><FileUp />{t('idsPanel.loadFile')}</Button>
              </>}
              {local.state.kind !== 'idle' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
                local.reset(); setIncludeIds(false);
              }}>{t('common.clear')}</Button>}
              {useIds && !document && local.state.kind === 'idle' && <p className="w-full text-muted-foreground">{t('readiness.needIds')}</p>}
              {useIds && badIds && <p role="alert" className="w-full text-danger">{t('idsPanel.documentHasErrors')}</p>}
              {local.state.kind === 'failed' && <p role="alert" className="w-full break-words text-danger">{failure(local.state.error)}</p>}
              {(local.busy || (useIds && auditing)) && <output>{t('idsPanel.audit.auditing')}</output>}
            </div>
            {unavailable && <p role="alert">{t(model?.isUnboundedStreaming ? 'unboundedStreaming.readOnlyReason' : 'spatial.unavailable')}</p>}
            {check.state.kind === 'failed' && <p role="alert" className="text-danger">{failure(check.state.error)}</p>}
          </DialogBody>
        )}
        <DialogFooter className="flex-wrap items-center gap-2 border-t bg-muted/30 px-5 py-3">
          <p className="mr-auto max-w-sm text-xs text-muted-foreground">{t('readiness.limit')}</p>
          {save.state.kind === 'failed' && <p role="alert" className="text-xs text-danger">{failure(save.state.error)}</p>}
          {!report && <Button size="sm" disabled={busy || unavailable || (useIds && (!document || auditing || badIds || local.state.kind === 'failed'))}
            onClick={run}>{check.busy ? <><Spinner size="xs" />{t('readiness.checking')}</> : t('readiness.run')}</Button>}
          {report && isFeatureEnabled('export.files') && <>
            {isFeatureEnabled('check.bcf') && <Button size="sm" variant="outline" title={t('readiness.bcf')}
              disabled={busy || (!report.counts.blocker && !report.counts.warning)} onClick={() => download('bcf')}>
              <Download />{t('idsPanel.export.exportBcf')}
            </Button>}
            <Button size="sm" disabled={busy} onClick={() => download('json')}><Download />{t('spatial.download')}</Button>
          </>}
          <Button size="sm" variant="ghost" onClick={close}>{t(busy ? 'common.cancel' : 'common.close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
