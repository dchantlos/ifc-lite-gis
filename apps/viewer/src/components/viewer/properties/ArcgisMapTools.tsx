/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { Crosshair, Layers, Search, X } from 'lucide-react';
import type MapView from '@arcgis/core/views/MapView';
import type SceneView from '@arcgis/core/views/SceneView';
import type Layer from '@arcgis/core/layers/Layer';
import { addressToLocations } from '@arcgis/core/rest/locator';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { PlainButton } from '@/components/ui/plain-button';
import { Popover, PopoverContent, PopoverPortal, PopoverTrigger } from '@/components/ui/popover';
import { usePortalContainer } from '@/components/ui/portal-container';
import { toast } from '@/components/ui/toast';
import { useAsyncRun } from '@/hooks/useAsyncRun';
import { useTranslation } from '@/i18n';
import { isFeatureEnabled } from '@/lib/features';
import { useViewerStore } from '@/store';
import { loadArcgisLayer, publicLayerSource } from './AddLayerPanel';
import { updatePreviewTheme, type PreviewBasemap } from './arcgis-preview';

type View = MapView | SceneView;
type Reference = { source: string; visible: boolean };
export interface ArcgisOptions {
  basemap: PreviewBasemap;
  layers: Reference[];
}
export interface ArcgisControls {
  options: ArcgisOptions;
  setOptions: Dispatch<SetStateAction<ArcgisOptions>>;
}

const LOCATOR = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer';

async function findPlaces(text: string, signal: AbortSignal) {
  if (!isFeatureEnabled('privacy.third-party')) throw new Error('Third-party services are disabled.');
  const candidates = await addressToLocations(LOCATOR, {
    address: { SingleLine: text }, outSpatialReference: { wkid: 4326 }, maxLocations: 5, forStorage: false,
  }, { signal, authMode: 'anonymous' });
  return candidates.flatMap(({ address, location }) => address && location ? [{ address, location }] : []);
}

function PlaceSearch({ view, close }: { view: View; close: () => void }) {
  const { t } = useTranslation();
  const search = useAsyncRun<Awaited<ReturnType<typeof findPlaces>>>({ key: view, label: 'ArcGIS search' });
  const [text, setText] = useState('');
  return (
    <form className="space-y-2" onSubmit={event => {
      event.preventDefault();
      if (text.trim()) void search.start(({ signal }) => findPlaces(text.trim(), signal));
    }}>
      <p>{t('properties.locationMap.navigationOnly')}</p>
      <div className="flex items-center gap-1">
        <Input value={text} placeholder={t('properties.locationMap.searchPlaceholder')} aria-label={t('properties.locationMap.searchTooltip')}
          onChange={event => { setText(event.target.value); search.reset(); }} className="h-8 min-w-0 text-xs" />
        <Button type="submit" size="sm" disabled={!text.trim() || search.busy}>{t(search.busy ? 'common.loading' : 'commands.category.search')}</Button>
      </div>
      {search.state.kind === 'failed' && <p role="alert" className="text-destructive">{t('properties.locationMap.searchFailed')}</p>}
      {search.state.kind === 'succeeded' && (search.state.result.length ? search.state.result.map(({ address, location }, index) => (
        <PlainButton row key={index} className="px-2 py-1 text-left hover:bg-accent" onClick={() => {
          // Temporary geocodes can navigate the map, but must not become editable pins.
          void view.goTo({ target: location, zoom: 16 }).catch(error => {
            if (error?.name !== 'AbortError') {
              console.warn('[ArcGIS] Could not navigate to the result', error);
              toast.error(t('properties.locationMap.searchFailed'));
            }
          });
          close();
        }}>{address}</PlainButton>
      )) : <output>{t('properties.globe.noResults')}</output>)}
    </form>
  );
}

async function attachLayer(view: View, { source, visible }: Reference, signal: AbortSignal) {
  const layer = await loadArcgisLayer(source);
  try {
    signal.throwIfAborted();
    if (!view.map || view.destroyed) throw new DOMException('View closed', 'AbortError');
    layer.visible = visible;
    view.map.add(layer);
    await layer.load({ signal });
    await view.whenLayerView(layer);
    signal.throwIfAborted();
    return layer;
  } catch (error) {
    view.map?.remove(layer);
    layer.destroy();
    throw error;
  }
}

function useReferenceLayers(view: View, layers: Reference[]) {
  const [initial] = useState(layers);
  const [loaded, setLoaded] = useState(() => new Map<string, Layer | null>());
  // Each SDK view owns its layers. Only the public sources and visibility travel between views.
  useEffect(() => {
    const controller = new AbortController();
    for (const entry of initial) {
      void attachLayer(view, entry, controller.signal).then(layer => {
        if (!controller.signal.aborted) setLoaded(prev => new Map(prev).set(entry.source, layer));
      }).catch(error => {
        if (controller.signal.aborted) return;
        console.warn('[ArcGIS] Reference layer unavailable in this view', error);
        setLoaded(prev => new Map(prev).set(entry.source, null));
      });
    }
    return () => controller.abort();
  }, [initial, view]);
  return { loaded, setLoaded };
}

function BasemapsAndLayers({ view, options, setOptions, loaded, setLoaded }: ArcgisControls & { view: View } & ReturnType<typeof useReferenceLayers>) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const add = useAsyncRun({ key: view, label: 'ArcGIS reference layer' });
  const source = publicLayerSource(text);
  const duplicate = options.layers.some(entry => entry.source === source);
  const styles = [
    ['canvas', 'properties.locationMap.grayCanvas'], ['streets-vector', 'properties.locationMap.streets'],
    ['satellite', 'siteContext.card.imagery'],
  ] as const;
  return (
    <div className="space-y-3">
      <fieldset className="flex flex-wrap gap-1">
        <legend className="mb-1 font-semibold">{t('properties.locationMap.basemap')}</legend>
        {styles.map(([style, label]) => (
          <Button key={style} size="segment" type="button" variant={options.basemap === style ? 'default' : 'outline'}
            aria-pressed={options.basemap === style} onClick={() => setOptions(prev => ({ ...prev, basemap: style }))}>{t(label)}</Button>
        ))}
      </fieldset>
      <form className="space-y-1" onSubmit={event => {
        event.preventDefault();
        if (!source || duplicate) return;
        void add.start(async ({ signal, isCurrent }) => {
          const entry = { source, visible: true };
          const layer = await attachLayer(view, entry, signal);
          if (!isCurrent()) return;
          setLoaded(prev => new Map(prev).set(source, layer));
          setOptions(prev => ({ ...prev, layers: [...prev.layers, entry] }));
          setText('');
        });
      }}>
        <label className="block space-y-1">
          <span className="font-semibold">{t('properties.locationMap.references')}</span>
          <span className="block text-muted-foreground">{t('properties.locationMap.publicService')}</span>
          <Input value={text} className="h-8 text-xs" disabled={add.busy} onChange={event => { setText(event.target.value); add.reset(); }} />
        </label>
        <Button type="submit" size="sm" disabled={add.busy || !source || duplicate}>{t(add.busy ? 'common.loading' : 'common.add')}</Button>
        {text && (!source || duplicate) && <output className="block text-warn">{t(duplicate ? 'properties.locationMap.duplicateLayer' : 'properties.locationMap.invalidLayer')}</output>}
        {add.state.kind === 'failed' && <p role="alert" className="text-destructive">{t('properties.locationMap.layerFailed')}</p>}
      </form>
      {options.layers.map(entry => {
        const layer = loaded.get(entry.source);
        return <div key={entry.source} className="flex items-center justify-between gap-1">
          {layer ? <Checkbox checked={entry.visible} label={<span className="break-all">{layer.title ?? entry.source}</span>}
            onCheckedChange={visible => {
              layer.visible = visible;
              setOptions(prev => ({ ...prev, layers: prev.layers.map(item => item === entry ? { ...item, visible } : item) }));
            }} /> : <span className="break-all">{entry.source} · {t(layer === null ? 'properties.locationMap.layerFailed' : 'common.loading')}</span>}
          <IconButton size="icon-xs" label={t('common.remove')} disabled={layer === undefined} onClick={() => {
            if (layer) {
              view.map?.remove(layer);
              layer.destroy();
            }
            setLoaded(prev => { const next = new Map(prev); next.delete(entry.source); return next; });
            setOptions(prev => ({ ...prev, layers: prev.layers.filter(item => item !== entry) }));
          }}><X /></IconButton>
        </div>;
      })}
    </div>
  );
}

export function ArcgisMapTools({ view, onHome, ...controls }: ArcgisControls & { view: View; onHome?: () => void }) {
  const { t } = useTranslation();
  const theme = useViewerStore(state => state.theme);
  const portal = usePortalContainer();
  const [searchOpen, setSearchOpen] = useState(false);
  const { basemap, layers } = controls.options;
  const references = useReferenceLayers(view, layers);
  useEffect(() => {
    updatePreviewTheme(view, theme, basemap);
  }, [view, theme, basemap]);

  return (
    <div className="absolute right-2 top-2 flex items-center gap-0.5 rounded border bg-popover/95 p-0.5 text-xs shadow-sm">
      <IconButton label={t('properties.locationMap.returnToModel')} size="icon-xs" disabled={!onHome}
        onClick={onHome}><Crosshair /></IconButton>
      <Popover open={searchOpen} onOpenChange={setSearchOpen}>
        <PopoverTrigger asChild>
          <IconButton label={t('properties.locationMap.searchTooltip')} size="icon-xs"><Search /></IconButton>
        </PopoverTrigger>
        <PopoverPortal container={portal}>
          <PopoverContent align="end" className="max-h-80 overflow-y-auto p-3 text-xs" aria-label={t('properties.locationMap.searchTooltip')}>
            <PlaceSearch view={view} close={() => setSearchOpen(false)} />
          </PopoverContent>
        </PopoverPortal>
      </Popover>
      <Popover>
        <PopoverTrigger asChild>
          <IconButton label={t('properties.locationMap.mapLayers')} size="icon-xs"><Layers /></IconButton>
        </PopoverTrigger>
        <PopoverPortal container={portal}>
          <PopoverContent align="end" className="max-h-80 overflow-y-auto p-3 text-xs"
            aria-label={t('properties.locationMap.mapLayers')}>
            <BasemapsAndLayers {...controls} {...references} view={view} />
          </PopoverContent>
        </PopoverPortal>
      </Popover>
      {layers.length > 0 && <span className="pr-1 tabular-nums">{layers.length}</span>}
    </div>
  );
}
