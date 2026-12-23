/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * AnalysisToolbar — interactive analysis-objects controller for an ArcGIS
 * SceneView.
 *
 * Replaces the Direct/Area measurement widgets with the lower-level
 * `view.analyses` collection so we can add: AreaMeasurement, Dimension,
 * DirectLineMeasurement, LineOfSight, and Viewshed.
 *
 * Each tool: instantiate the analysis, push to `view.analyses`, then call
 * `analysisView.place({ signal })` to start the interactive placement loop.
 * Clicking another tool aborts the previous placement.
 */

import { useEffect, useRef, useState } from 'react';
import { useTranslation, type TranslationKey } from '@/i18n';
import { Button } from '@/components/ui/button';
import {
  Ruler,
  Square,
  GitMerge,
  Eye,
  Mountain,
  X,
} from 'lucide-react';
import type SceneView from '@arcgis/core/views/SceneView';
import AreaMeasurementAnalysis from '@arcgis/core/analysis/AreaMeasurementAnalysis';
import DimensionAnalysis from '@arcgis/core/analysis/DimensionAnalysis';
import DirectLineMeasurementAnalysis from '@arcgis/core/analysis/DirectLineMeasurementAnalysis';
import LineOfSightAnalysis from '@arcgis/core/analysis/LineOfSightAnalysis';
import ViewshedAnalysis from '@arcgis/core/analysis/ViewshedAnalysis';
import * as promiseUtils from '@arcgis/core/core/promiseUtils';

type AnalysisKind = 'area' | 'dimension' | 'distance' | 'lineOfSight' | 'viewshed';

interface ToolDef {
  kind: AnalysisKind;
  labelKey: TranslationKey;
  Icon: React.ComponentType<{ className?: string }>;
}

const TOOLS: readonly ToolDef[] = [
  { kind: 'distance',    labelKey: 'section2d.tools.distance', Icon: Ruler },
  { kind: 'area',        labelKey: 'section2d.tools.area', Icon: Square },
  { kind: 'dimension',   labelKey: 'section2d.tools.dimension', Icon: GitMerge },
  { kind: 'lineOfSight', labelKey: 'properties.locationMap.lineOfSight', Icon: Eye },
  { kind: 'viewshed',    labelKey: 'properties.locationMap.viewshed', Icon: Mountain },
];

function createAnalysis(kind: AnalysisKind) {
  switch (kind) {
    case 'area':        return new AreaMeasurementAnalysis();
    case 'dimension':   return new DimensionAnalysis();
    case 'distance':    return new DirectLineMeasurementAnalysis();
    case 'lineOfSight': return new LineOfSightAnalysis();
    case 'viewshed':    return new ViewshedAnalysis();
  }
}

export interface AnalysisToolbarProps {
  view: SceneView | null;
  /** Visual size variant. `compact` for inline panels, `default` for fullscreen. */
  size?: 'compact' | 'default';
}

export function AnalysisToolbar({ view, size = 'default' }: AnalysisToolbarProps) {
  const { t } = useTranslation();
  const [active, setActive] = useState<AnalysisKind | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const stopActive = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setActive(null);
  };

  const startTool = async (kind: AnalysisKind) => {
    if (!view) {
      console.warn('[AnalysisToolbar] no view available');
      return;
    }
    stopActive();

    const analysis = createAnalysis(kind);
    view.analyses.add(analysis);

    const controller = new AbortController();
    abortRef.current = controller;
    setActive(kind);

    try {
      // The analyses collection holds the union; narrow per-branch so
      // whenAnalysisView<T> picks the right concrete AnalysisView3D type.
      const place = async (signal: AbortSignal): Promise<void> => {
        switch (analysis.declaredClass) {
          case 'esri.analysis.AreaMeasurementAnalysis': {
            const av = await view.whenAnalysisView(analysis as AreaMeasurementAnalysis);
            while (!signal.aborted) await av.place({ signal });
            break;
          }
          case 'esri.analysis.DimensionAnalysis': {
            const av = await view.whenAnalysisView(analysis as DimensionAnalysis);
            while (!signal.aborted) await av.place({ signal });
            break;
          }
          case 'esri.analysis.DirectLineMeasurementAnalysis': {
            const av = await view.whenAnalysisView(analysis as DirectLineMeasurementAnalysis);
            while (!signal.aborted) await av.place({ signal });
            break;
          }
          case 'esri.analysis.LineOfSightAnalysis': {
            const av = await view.whenAnalysisView(analysis as LineOfSightAnalysis);
            while (!signal.aborted) await av.place({ signal });
            break;
          }
          case 'esri.analysis.ViewshedAnalysis': {
            const av = await view.whenAnalysisView(analysis as ViewshedAnalysis);
            while (!signal.aborted) await av.place({ signal });
            break;
          }
          default:
            console.warn('[AnalysisToolbar] unknown analysis class', analysis.declaredClass);
        }
      };
      await place(controller.signal);
    } catch (err) {
      if (!(err instanceof Error && promiseUtils.isAbortError(err))) {
        console.error('[AnalysisToolbar] place failed', err);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setActive((curr) => (curr === kind ? null : curr));
      }
    }
  };

  const clearAll = () => {
    stopActive();
    if (view) view.analyses.removeAll();
  };

  // Cleanup on unmount.
  useEffect(() => () => { abortRef.current?.abort(); }, []);

  const btnSize = size === 'compact' ? 'h-6 px-1.5 text-2xs' : 'h-8 px-2 text-xs';
  const iconSize = size === 'compact' ? 'h-3 w-3' : 'h-3.5 w-3.5';

  return (
    <div className="flex flex-wrap items-center gap-1 p-1 bg-popover/95 text-popover-foreground backdrop-blur-sm border border-border rounded shadow-sm">
      {TOOLS.map(({ kind, labelKey, Icon }) => {
        const label = t(labelKey);
        const isActive = active === kind;
        return (
          <Button
            key={kind}
            type="button"
            variant="toggle"
            disabled={!view}
            onClick={() => (isActive ? stopActive() : startTool(kind))}
            className={`gap-1 ${btnSize}`}
            aria-pressed={isActive}
            title={label}
          >
            <Icon className={iconSize} />
            {size === 'default' && <span className="sr-only @2xl:not-sr-only">{label}</span>}
          </Button>
        );
      })}
      <Button
        type="button"
        variant="ghost"
        disabled={!view}
        onClick={clearAll}
        className={`ml-auto gap-1 hover:text-danger ${btnSize}`}
        title={t('measure.clearAll')}
      >
        <X className={iconSize} />
        {size === 'default' && <span className="sr-only @2xl:not-sr-only">{t('common.clear')}</span>}
      </Button>
    </div>
  );
}
