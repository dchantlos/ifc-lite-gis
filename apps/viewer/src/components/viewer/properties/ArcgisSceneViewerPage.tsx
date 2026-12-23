/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useCallback, useState } from 'react';
import { ArrowUpDown } from 'lucide-react';
import type SceneView from '@arcgis/core/views/SceneView';
import LayerList from '@arcgis/core/widgets/LayerList';
import Expand from '@arcgis/core/widgets/Expand';
import Daylight from '@arcgis/core/widgets/Daylight';
import BasemapGallery from '@arcgis/core/widgets/BasemapGallery';
import Search from '@arcgis/core/widgets/Search';
import { Button } from '@/components/ui/button';
import { useLatestRef } from '@/hooks/useLatestRef';
import { useTranslation } from '@/i18n';
import { AnalysisToolbar } from './AnalysisToolbar';
import { createAddLayerPanel } from './AddLayerPanel';
import { createArcgisView, showSceneMesh, type SceneElevation } from './arcgis-scene';
import { receiveScene } from './arcgis-scene-transfer';
import { SceneElevationInspector } from './SceneElevationInspector';

function addWidgets(view: SceneView) {
  view.ui.add(new Search({ view }), { position: 'top-left', index: 0 });
  view.ui.add(new Expand({ view, content: new LayerList({ view }), expandTooltip: 'Layers' }), 'top-right');
  view.ui.add(new Expand({
    view, content: new Daylight({ view, visibleElements: { datePicker: false } }), expandTooltip: 'Daylight',
  }), 'top-right');
  view.ui.add(new Expand({ view, content: new BasemapGallery({ view }), expandTooltip: 'Basemap gallery' }), 'top-right');
  view.ui.add(new Expand({
    view, content: createAddLayerPanel(view), expandIcon: 'plus-square', expandTooltip: 'Add layer (URL or item id)',
  }), 'top-right');
}

export default function ArcgisSceneViewerPage() {
  const { t } = useTranslation();
  const translate = useLatestRef(t);
  const [readyView, setReadyView] = useState<SceneView | null>(null);
  const [scene, setScene] = useState<SceneElevation>();
  const [inspect, setInspect] = useState(false);
  const [adjusted, setAdjusted] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const [error, setError] = useState<string>();

  const mountScene = useCallback((container: HTMLDivElement | null) => {
    if (!container) return;
    const controller = new AbortController();
    const { signal } = controller;
    const view = createArcgisView(container);
    function fail(reason: unknown) {
      if (signal.aborted) return;
      console.error('[ArcGIS] Scene Viewer failed', reason);
      setError(reason instanceof Error && reason.name !== 'TimeoutError' ? reason.message : translate.current('properties.locationMap.mapLoadFailed'));
    }
    void view.when().then(async () => {
      if (signal.aborted) return;
      addWidgets(view);
      setReadyView(view);
      const payload = await receiveScene(window.location.hash, signal);
      if (signal.aborted) return;
      if (payload) {
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
        setInspect(!!payload.elevation && !!payload.inspectElevation);
        const model = await showSceneMesh(view, payload, signal);
        if (!signal.aborted) setScene(model);
      }
      if (!signal.aborted) setWaiting(false);
    }).catch(fail);
    return () => {
      controller.abort();
      view.destroy();
    };
  }, [translate]);

  return (
    <div className="fixed inset-0 flex flex-col bg-background md:flex-row">
      <div className="@container relative min-h-0 min-w-0 flex-1">
        <div ref={mountScene} className="absolute inset-0" />
        <div className="pointer-events-none absolute inset-x-2 bottom-5 z-10 flex flex-wrap items-center justify-center gap-2 [&>*]:pointer-events-auto">
          {scene && (
            <Button type="button" variant="toggle" size="sm" aria-pressed={inspect}
              className="h-10 gap-1.5 border border-border bg-popover/95 shadow-sm"
              onClick={() => setInspect(!inspect)}>
              <ArrowUpDown />{t('properties.locationMap.elevation')}
              {adjusted && <span className="border-l pl-1.5 text-2xs">{t('common.preview')}</span>}
            </Button>
          )}
          <AnalysisToolbar view={readyView} />
        </div>
        {(waiting || error) && (
          <div role={error ? 'alert' : 'status'} className="absolute top-4 left-1/2 -translate-x-1/2 z-10 bg-background p-2 text-xs shadow-sm">
            {error ?? t('commandPalette.availability.loading')}
          </div>
        )}
      </div>
      <div className={inspect && !error ? 'h-1/2 shrink-0 border-divider max-md:border-t md:h-full md:w-96 md:border-l' : 'hidden'}>
        {scene && <SceneElevationInspector scene={scene} open={inspect} onClose={() => setInspect(false)} onChange={setAdjusted} />}
      </div>
    </div>
  );
}
