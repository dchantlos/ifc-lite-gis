/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useCallback, useState } from 'react';
import { ArrowUpDown, Focus, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { RangeInput } from '@/components/ui/range-input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAsyncRun } from '@/hooks/useAsyncRun';
import { useTranslation } from '@/i18n';
import { elevationShift, type ElevationMode } from '@/lib/geo/arcgis-placement';
import type { TerrainProfile } from './arcgis-ground';
import type { SceneElevation } from './arcgis-scene';
import { SceneElevationSection, useHeightFormat } from './SceneElevationSection';

interface Preview {
  mode: ElevationMode;
  selected: number;
  offset: number;
  transparency: number;
  underground: boolean;
}

function initialPreview(scene: SceneElevation): Preview {
  const { referenceHeight, storeys } = scene.source;
  const selected = storeys.reduce((nearest, row, i) => (
    nearest < 0 || Math.abs(row.height - referenceHeight) < Math.abs(storeys[nearest].height - referenceHeight) ? i : nearest
  ), -1);
  return {
    mode: scene.originalMode === 'ifc' ? 'ifc' : 'original', selected, offset: 0,
    transparency: scene.originalTransparency, underground: false,
  };
}

interface Props {
  scene: SceneElevation;
  open: boolean;
  onClose: () => void;
  onChange: (changed: boolean) => void;
}

export function SceneElevationInspector({ scene, open, onClose, onChange }: Props) {
  const { t } = useTranslation();
  const { metres } = useHeightFormat();
  const { source, originalShift } = scene;
  const { storeys } = source;
  const [preview, setPreview] = useState(() => initialPreview(scene));
  const [entry, setEntry] = useState('0');
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState(false);
  const { state, start, busy } = useAsyncRun<TerrainProfile>({ key: scene, label: 'ArcGIS terrain profile' });
  const sample = useCallback(() => void start(({ signal }) => scene.sample(signal)), [scene, start]);
  const mountPanel = useCallback((node: HTMLElement | null) => {
    if (node && state.kind === 'idle') sample();
  }, [state.kind, sample]);
  const profile = state.kind === 'succeeded' ? state.result : undefined;
  const ground = profile?.centre ?? null;
  const { mode, selected, offset, underground, transparency } = preview;
  const shift = elevationShift(source, originalShift, ground, mode, selected, offset);
  const level = storeys[selected];
  const reference = t(source.reference === 'site' ? 'spatial.site' : 'spatial.origin');
  const inspected = level?.height ?? source.referenceHeight;

  function update(next: Preview) {
    const delta = elevationShift(source, originalShift, ground, next.mode, next.selected, next.offset);
    if (delta === null) {
      setError(true);
      return;
    }
    try {
      scene.preview(delta, next.transparency, next.underground);
      setPreview(next);
      onChange(delta !== originalShift || next.underground || next.transparency !== scene.originalTransparency);
      setError(false);
    } catch (reason) {
      console.warn('[ArcGIS] Elevation preview failed', reason);
      setError(true);
    }
  }

  function changeMode(next: ElevationMode) {
    setEntry('0');
    setInvalid(false);
    update({ ...preview, mode: next, offset: 0 });
  }

  function choose(index: number) {
    if (storeys[index]) update({ ...preview, selected: index });
  }

  function adjust(text: string) {
    setEntry(text);
    const value = Number(text);
    const valid = text.trim() !== '' && Number.isFinite(value);
    setInvalid(!valid);
    if (valid) update({ ...preview, offset: value });
  }

  function fit() {
    void scene.fit().catch(reason => {
      if (reason?.name === 'AbortError') return;
      console.warn('[ArcGIS] Could not frame the elevation preview', reason);
      setError(true);
    });
  }

  function reset() {
    setEntry('0');
    setInvalid(false);
    update(initialPreview(scene));
    fit();
  }

  if (!open) return null;
  const span = Math.max(10, Math.ceil(Math.abs(offset)));
  const display = shift === null ? null : inspected + shift;
  return (
    <aside ref={mountPanel} aria-label={t('elevation.title')} className="flex h-full min-h-0 flex-col bg-panel text-xs text-foreground">
      <div className="flex shrink-0 items-center gap-1 border-b border-divider px-3 py-2">
        <ArrowUpDown className="mr-1 size-4 shrink-0 text-overlay-accent" />
        <h2 className="flex-1 font-semibold">{t('elevation.title')}</h2>
        <IconButton label={t('section2d.zoom.fit')} size="icon-sm" onClick={fit}><Focus /></IconButton>
        <Button type="button" variant="outline" size="sm" onClick={reset}><RotateCcw />{t('common.reset')}</Button>
        <IconButton label={t('common.close')} size="icon-sm" onClick={onClose}><X /></IconButton>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        <div className="space-y-1">
          {source.modelName && <p className="truncate font-medium" title={source.modelName}>{source.modelName}</p>}
          <p className="text-muted-foreground">{t('elevation.previewOnly')}</p>
          {source.edited && <p className="text-warn">{t('spatial.edited')}</p>}
          {error && <p role="alert" className="text-destructive">{t('elevation.failed')}</p>}
        </div>

        <div className="space-y-2 rounded-md border border-divider bg-muted/40 p-3">
          <div className="flex items-baseline justify-between gap-2">
            <span>{t('elevation.centreTerrain')}</span>
            <strong className="shrink-0 tabular-nums">{ground !== null ? metres(ground) : busy ? t('common.loading') : '—'}</strong>
          </div>
          {ground !== null && profile?.resolution !== undefined && profile.resolution > 0 && (
            <p className="text-2xs text-muted-foreground">
              {profile.source && `${profile.source} · `}{t('elevation.resolution', { value: metres(profile.resolution) })}
            </p>
          )}
          {ground === null && !busy && state.kind !== 'idle' && (
            <div className="flex items-center gap-2">
              <output className="text-warn">{t('elevation.noTerrain')}</output>
              <Button size="sm" variant="outline" onClick={sample}>{t('common.retry')}</Button>
            </div>
          )}
          {scene.terrainMissing && <p className="text-warn">{t('elevation.noClamp')}</p>}
          {level ? (
            <Select value={String(selected)} onValueChange={value => choose(Number(value))}>
              <SelectTrigger className="h-8 bg-panel text-xs" aria-label={t('common.storey')}><SelectValue /></SelectTrigger>
              <SelectContent>
                {storeys.map((row, i) => <SelectItem key={i} value={String(i)}>{row.name} · {metres(row.height)}</SelectItem>)}
              </SelectContent>
            </Select>
          ) : <p className="font-medium">{reference}</p>}
          <dl aria-live="polite" className="grid grid-cols-3 gap-2 border-t border-divider pt-2 tabular-nums">
            <div><dt className="text-2xs text-muted-foreground">{t('elevation.ifc')}</dt><dd>{metres(inspected)}</dd></div>
            <div><dt className="text-2xs text-muted-foreground">{t('common.preview')}</dt><dd>{display === null ? '—' : metres(display)}</dd></div>
            <div><dt className="text-2xs text-muted-foreground">{t('elevation.delta')}</dt><dd className="font-semibold">{display === null || ground === null ? '—' : metres(display - ground, true)}</dd></div>
          </dl>
          <p className="break-words text-2xs text-muted-foreground">{t('spatial.vertical')} · {source.verticalDatum ?? t('gis.notSpecified')}</p>
          <p className="text-2xs leading-relaxed text-muted-foreground">{t('elevation.caution')}</p>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap justify-between gap-1">
            <h3 className="font-semibold">{t('spatial.heightMode')}</h3>
            <span className="tabular-nums text-muted-foreground">{t('elevation.shift')} · {shift === null ? '—' : metres(shift, true)}</span>
          </div>
          <SegmentedControl<ElevationMode> size="sm" className="flex w-full flex-col gap-0.5 [&_label>span]:py-1 [&_label>span]:text-xs" label={t('spatial.heightMode')}
            value={mode} onValueChange={changeMode} options={[
              ...(scene.originalMode === 'ifc' ? [] : [{ value: 'original' as const,
                label: t(scene.originalMode === 'workspace' ? 'elevation.workspace' : 'elevation.original') }]),
              { value: 'ifc', label: t('elevation.useIfc') },
              { value: 'terrain', label: `${t('spatial.terrain')} · ${reference}`, disabled: ground === null },
              { value: 'storey', label: t('elevation.align'), disabled: ground === null || !level },
            ]} />
          {!level && <p className="text-2xs text-muted-foreground">{t('elevation.noStoreys')}</p>}
          <label className="flex items-center justify-between gap-2">
            <span>{t('elevation.offset')}</span>
            <Input type="number" step="any" value={entry} onChange={event => adjust(event.target.value)}
              aria-invalid={invalid} className="h-8 w-28 bg-background text-right text-xs tabular-nums" />
          </label>
          {invalid && <output className="text-destructive">{t('elevation.invalid')}</output>}
          <RangeInput min={-span} max={span} step={0.01} value={offset} aria-label={t('elevation.offset')}
            onChange={event => adjust(event.target.value)} />
        </div>

        <div className="space-y-2 border-y border-divider py-3">
          <Checkbox label={t('elevation.underground')} checked={underground}
            onCheckedChange={checked => update({ ...preview, underground: checked })} />
          <label className="block space-y-1">
            <span className="flex justify-between gap-2">{t('elevation.transparency')}<span>{underground ? 100 : Math.round(transparency)}%</span></span>
            <RangeInput aria-label={t('elevation.transparency')} min={0} max={100} step={1} value={underground ? 100 : transparency} disabled={underground}
              onChange={event => update({ ...preview, transparency: event.target.valueAsNumber })} />
          </label>
        </div>
        {shift !== null && <SceneElevationSection scene={scene} profile={profile} shift={shift} selected={selected} onSelect={choose} />}
      </div>
    </aside>
  );
}
