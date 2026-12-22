/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useCallback, useState } from 'react';
import type SceneView from '@arcgis/core/views/SceneView';
import LayerList from '@arcgis/core/widgets/LayerList';
import Expand from '@arcgis/core/widgets/Expand';
import Daylight from '@arcgis/core/widgets/Daylight';
import BasemapGallery from '@arcgis/core/widgets/BasemapGallery';
import Search from '@arcgis/core/widgets/Search';
import { useTranslation } from '@/i18n';
import { AnalysisToolbar } from './AnalysisToolbar';
import { createAddLayerPanel } from './AddLayerPanel';
import { createArcgisView, SCENE_PAYLOAD, SCENE_READY, showSceneMesh, type ScenePayload } from './arcgis-scene';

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
  const [readyView, setReadyView] = useState<SceneView | null>(null);
  const [waiting, setWaiting] = useState(true);
  const [error, setError] = useState<string>();

  const mountScene = useCallback((container: HTMLDivElement | null) => {
    if (!container) return;
    const controller = new AbortController();
    const { signal } = controller;
    const view = createArcgisView(container, false);
    function fail(reason: unknown) {
      if (signal.aborted) return;
      console.error('[ArcGIS] Scene Viewer failed', reason);
      setError(reason instanceof Error ? reason.message : String(reason));
    }
    function receive(event: MessageEvent<{ type: string; payload?: ScenePayload; error?: string }>) {
      if (event.source !== window.opener || event.origin !== window.location.origin || event.data?.type !== SCENE_PAYLOAD) return;
      window.removeEventListener('message', receive);
      const { payload, error: message } = event.data;
      if (!payload?.placement || !(payload.glb instanceof ArrayBuffer)) {
        fail(new Error(message ?? 'Invalid ArcGIS scene payload.'));
        return;
      }
      void showSceneMesh(view, payload, signal).then(() => {
        if (!signal.aborted) setWaiting(false);
      }).catch(fail);
    }
    void view.when().then(() => {
      if (signal.aborted) return;
      addWidgets(view);
      setReadyView(view);
      if (!window.opener) {
        setWaiting(false);
        return;
      }
      window.addEventListener('message', receive, { signal });
      window.opener.postMessage({ type: SCENE_READY }, window.location.origin);
    }).catch(fail);
    return () => {
      controller.abort();
      view.destroy();
    };
  }, []);

  return (
    <div className="fixed inset-0 bg-background">
      <div ref={mountScene} className="absolute inset-0" />
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10">
        <AnalysisToolbar view={readyView} />
      </div>
      {(waiting || error) && (
        <div role={error ? 'alert' : 'status'} className="absolute top-4 left-1/2 -translate-x-1/2 z-10 bg-background p-2 text-xs shadow-sm">
          {error ?? t('commandPalette.availability.loading')}
        </div>
      )}
    </div>
  );
}
