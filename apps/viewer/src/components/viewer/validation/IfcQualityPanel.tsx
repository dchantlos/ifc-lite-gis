/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useEffect, useMemo, useState } from 'react';
import type { IfcDataStore } from '@ifc-lite/parser';
import { formatLocaleNumber, useTranslation, type TranslationKey } from '@/i18n';
import { IconButton } from '@/components/ui/icon-button';
import { PlainButton } from '@/components/ui/plain-button';
import { useChanged } from '@/hooks/useChanged';
import { CheckCircle2, AlertTriangle, XCircle, X, RefreshCw, Download, FileJson, FileText, ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { useViewerStore } from '@/store';
import { toGlobalIdFromModels } from '@/store/globalId';
import { useGisReview } from '../gis/GisWorkspace';
import { runValidation } from '@/services/validation/engine';
import { exportValidationJson } from '@/services/validation/exporters/json';
import { exportValidationPdf } from '@/services/validation/exporters/pdf';
import type {
  RuleCategory,
  RuleResult,
  Severity,
  ValidationProgress,
  ValidationReport,
} from '@/services/validation/types';

const reports = new WeakMap<IfcDataStore, ValidationReport>();

const CATEGORY_LABEL: Record<RuleCategory, TranslationKey> = {
  schema: 'exportDialog.schemaLabel',
  georeferencing: 'properties.locationMap.heading',
  hierarchy: 'hierarchy.panel.title',
  mvd: 'validationPanel.qualityMvd',
};

const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1, pass: 2 };

function SeverityIcon({ severity }: { severity: Severity }) {
  if (severity === 'pass') return <CheckCircle2 className="h-4 w-4 text-ok shrink-0" aria-hidden />;
  if (severity === 'warning') return <AlertTriangle className="h-4 w-4 text-warn shrink-0" aria-hidden />;
  return <XCircle className="h-4 w-4 text-danger shrink-0" aria-hidden />;
}

function groupByCategory(results: RuleResult[], rulesById: Map<string, RuleCategory>): Map<RuleCategory, RuleResult[]> {
  const out = new Map<RuleCategory, RuleResult[]>();
  for (const r of results) {
    const cat = rulesById.get(r.ruleId) ?? 'schema';
    const arr = out.get(cat) ?? [];
    arr.push(r);
    out.set(cat, arr);
  }
  for (const [, arr] of out) {
    arr.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  }
  return out;
}

export function IfcQualityPanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const gis = useGisReview();
  const modelId = useViewerStore(s => gis?.modelId ?? s.activeModelId ?? s.models.keys().next().value);
  const name = useViewerStore(s => modelId ? s.models.get(modelId)?.name : undefined);
  const ifcDataStore = useViewerStore(s => modelId ? s.models.get(modelId)?.ifcDataStore : s.ifcDataStore);
  const streaming = useViewerStore(s => !!modelId && s.models.get(modelId)?.isUnboundedStreaming);
  const [run, setRun] = useState(0);
  const cached = ifcDataStore && !streaming ? reports.get(ifcDataStore) : undefined;
  const [report, setReport] = useState<ValidationReport | null>(cached ?? null);
  const [progress, setProgress] = useState<ValidationProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = progress !== null;

  const [expanded, setExpanded] = useState<Record<RuleCategory, boolean>>({
    schema: true,
    georeferencing: true,
    hierarchy: true,
    mvd: true,
  });

  if (useChanged([ifcDataStore, streaming, run])) {
    setError(null);
    setReport(cached ?? null);
    setProgress(null);
  }

  useEffect(() => {
    if (!ifcDataStore || cached || streaming) return;
    let current = true;
    void runValidation(ifcDataStore, {
      onProgress: p => { if (current) setProgress(p); },
    }).then(result => {
      if (!current) return;
      reports.set(ifcDataStore, result);
      setProgress(null);
      setReport(result);
    }).catch(err => {
      console.error('[IFC quality] Validation failed', err);
      if (current) {
        setError(err instanceof Error ? err.message : String(err));
        setProgress(null);
      }
    });
    return () => { current = false; };
  }, [ifcDataStore, cached, run, streaming]);

  const rulesById = useMemo(() => {
    const m = new Map<string, RuleCategory>();
    if (report) {
      // Infer category from rule id prefix (rule id encodes category-ish prefix)
      for (const r of report.ruleResults) {
        if (r.ruleId.startsWith('schema.')) m.set(r.ruleId, 'schema');
        else if (r.ruleId.startsWith('geo.')) m.set(r.ruleId, 'georeferencing');
        else if (r.ruleId.startsWith('hier.')) m.set(r.ruleId, 'hierarchy');
        else m.set(r.ruleId, 'mvd');
      }
    }
    return m;
  }, [report]);

  const grouped = useMemo(
    () => (report ? groupByCategory(report.ruleResults, rulesById) : new Map<RuleCategory, RuleResult[]>()),
    [report, rulesById],
  );

  return (
    <div className="h-full flex flex-col bg-background">
      {/* Header */}
      <div className="flex items-center justify-between p-3 border-b">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          <span className="font-medium text-sm">{t('validationPanel.ifcQuality')}</span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            disabled={!ifcDataStore || streaming || running}
            onClick={() => {
              if (ifcDataStore) reports.delete(ifcDataStore);
              setRun(value => value + 1);
            }}
          >
            <RefreshCw className={`h-3 w-3 mr-1 ${running ? 'animate-spin' : ''}`} />
            {report ? t('analysisPanel.rerun') : t('common.run')}
          </Button>

          {report && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="h-7 px-2 text-xs">
                  <Download className="h-3 w-3 mr-1" />
                  {t('exportDialog.exportButton')}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => exportValidationJson(report)}>
                  <FileJson className="h-3 w-3 mr-2" />{t('exportCommands.json.label')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void exportValidationPdf(report).catch(reason => {
                  console.error('[IFC quality] PDF export failed', reason);
                  setError(reason instanceof Error ? reason.message : String(reason));
                })}>
                  <FileText className="h-3 w-3 mr-2" />{t('exportCommands.pdf.label')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          <IconButton label={t('common.close')} size="icon-xs" onClick={onClose}><X /></IconButton>
        </div>
      </div>

      {gis && (
        <div className="border-b px-3 py-2 text-xs text-muted-foreground">
          {name && <div className="truncate font-medium text-foreground" title={name}>{name}</div>}
          {t('gis.qualityScope')}
        </div>
      )}

      {/* Error */}
      {error && (
        <div role="alert" className="p-3 bg-danger-surface border-b border-border text-sm text-danger">
          {error}
        </div>
      )}

      {/* Empty state */}
      {(!ifcDataStore || streaming) && !error && (
        <div className="flex-1 flex items-center justify-center p-6 text-sm text-muted-foreground text-center">
          {t(streaming ? 'unboundedStreaming.readOnlyReason' : 'commandPalette.availability.model')}
        </div>
      )}

      {/* Progress */}
      {running && progress && (
        <div className="p-3 border-b">
          <div className="text-xs text-muted-foreground mb-1">
            {t('validationPanel.running.rule', { current: Math.min(progress.completed + 1, progress.total), total: progress.total })}
            {progress.currentRuleId ? ` · ${progress.currentRuleId}` : ''}
          </div>
          <div className="h-1.5 bg-muted rounded overflow-hidden">
            <div
              className="h-full bg-primary transition-all"
              style={{ width: progress.total ? `${(progress.completed / progress.total) * 100}%` : '0%' }}
            />
          </div>
        </div>
      )}

      {/* Report */}
      {report && (
        <div className="flex-1 overflow-auto">
          <SummaryBar report={report} />
          <div className="p-3 space-y-3">
            {(['schema', 'georeferencing', 'hierarchy', 'mvd'] as RuleCategory[]).map((cat) => {
              const items = grouped.get(cat);
              if (!items || items.length === 0) return null;
              const counts = items.reduce(
                (acc, r) => {
                  acc[r.severity]++;
                  return acc;
                },
                { pass: 0, warning: 0, error: 0 } as Record<Severity, number>,
              );
              return (
                <div key={cat} className="border rounded">
                  <PlainButton row
                    aria-expanded={expanded[cat]}
                    onClick={() => setExpanded((p) => ({ ...p, [cat]: !p[cat] }))}
                    className="flex items-center gap-2 p-2 hover:bg-accent"
                  >
                    {expanded[cat] ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    <span className="font-medium text-sm flex-1">{t(CATEGORY_LABEL[cat])}</span>
                    <span className="text-xs text-muted-foreground">
                      <span className="text-danger">{counts.error}</span>
                      {' · '}
                      <span className="text-warn">{counts.warning}</span>
                      {' · '}
                      <span className="text-ok">{counts.pass}</span>
                    </span>
                  </PlainButton>
                  {expanded[cat] && (
                    <ul className="divide-y">
                      {items.map((r, idx) => (
                        <li key={idx} className="p-2 flex items-start gap-2">
                          <SeverityIcon severity={r.severity} />
                          <div className="flex-1 min-w-0 text-sm">
                            <div className="font-mono text-2xs text-muted-foreground">{r.ruleId}</div>
                            <div>{r.message}</div>
                          </div>
                          {r.entityId != null && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-6 px-2 text-xs shrink-0"
                              onClick={() => {
                                if (r.entityId == null) return;
                                const state = useViewerStore.getState();
                                if (modelId) state.setSelectedEntity({ modelId, expressId: r.entityId });
                                state.setSelectedEntityId(modelId ? toGlobalIdFromModels(state.models, modelId, r.entityId) : r.entityId);
                              }}
                            >
                              {t('idsStudio.header.view')}
                            </Button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function SummaryBar({ report }: { report: ValidationReport }) {
  const { t, locale } = useTranslation();
  const { pass, warning, error } = report.summary;
  const total = pass + warning + error;
  return (
    <div className="p-3 border-b">
      <div className="text-xs text-muted-foreground mb-2">
        {t('validationPanel.qualitySummary', { schema: report.schemaVersion, count: formatLocaleNumber(locale, report.entityCount), ms: report.durationMs.toFixed(0) })}
      </div>
      <div className="flex gap-2">
        <div className="flex-1 rounded bg-ok-surface text-ok p-2 text-center">
          <div className="text-lg font-semibold">{pass}</div>
          <div className="text-2xs uppercase">{t('manualValidation.verdict.pass')}</div>
        </div>
        <div className="flex-1 rounded bg-warn-surface text-warn p-2 text-center">
          <div className="text-lg font-semibold">{warning}</div>
          <div className="text-2xs uppercase">{t('manualValidation.verdict.warning')}</div>
        </div>
        <div className="flex-1 rounded bg-danger-surface text-danger p-2 text-center">
          <div className="text-lg font-semibold">{error}</div>
          <div className="text-2xs uppercase">{t('common.error')}</div>
        </div>
      </div>
      <div className="mt-2 h-1.5 rounded bg-muted overflow-hidden flex">
        {total > 0 && (
          <>
            <div className="bg-ok-solid" style={{ width: `${(pass / total) * 100}%` }} />
            <div className="bg-warn-solid" style={{ width: `${(warning / total) * 100}%` }} />
            <div className="bg-danger-solid" style={{ width: `${(error / total) * 100}%` }} />
          </>
        )}
      </div>
    </div>
  );
}
