/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslation } from '@/i18n';
import type { SpatialInspection } from '@/lib/geo/spatial-inspection';
import { compareControl, readProjectionFile, readWorldPairs, type ControlResult, type ReferenceFiles } from '@/lib/geo/survey-control';
import { useSpatialNumbers, ValueRow } from './SpatialOverview';

const field = 'h-8 text-xs tabular-nums shadow-none';

export function SurveyControl({ data, controls, onChange }: {
  data: SpatialInspection;
  controls: ControlResult[];
  onChange: (rows: ControlResult[]) => void;
}) {
  const { t } = useTranslation();
  const { metres } = useSpatialNumbers();
  const [error, setError] = useState(false);
  const point = data.site?.point ?? data.origin.point;
  const coordinates = (p: typeof point) => ({ x: String(p.x), y: String(p.y), z: String(p.z) });
  const [xyz, setXyz] = useState(() => coordinates(point));
  if (!data.reference || !data.horizontal.unit || data.horizontalConflict || data.unresolvedUnit) {
    return <p className="py-4">{t('spatial.noGrid')}</p>;
  }
  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const input = (name: string) => form.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
    const height = input('height');
    const result = compareControl(data, {
      name: input('name').value.trim() || `P${controls.length + 1}`,
      ifcMetres: { x: input('x').valueAsNumber, y: input('y').valueAsNumber, z: input('z').valueAsNumber },
      surveyed: { east: input('e').valueAsNumber, north: input('n').valueAsNumber,
        heightMetres: height.value ? height.valueAsNumber : undefined },
    });
    setError(!result);
    if (result) {
      onChange([...controls, result]);
      form.reset();
    }
  };
  return (
    <div className="space-y-4">
      <p className="leading-relaxed">{t('spatial.controlHint')}</p>
      {!data.vertical.id && <p className="border-l-2 border-warn pl-2 text-warn">{t('spatial.unverifiedHeight')}</p>}
      <form className="space-y-3" onSubmit={add}>
        <div className="flex flex-wrap items-center gap-2">
          <Input name="name" className={`${field} max-w-52`} maxLength={100} aria-label={t('spatial.pointName')} placeholder={t('spatial.pointName')} />
          {data.site && <Button type="button" variant="outline" size="sm" onClick={() => setXyz(coordinates(point))}>{t('spatial.useSite')}</Button>}
          <Button type="button" variant="outline" size="sm" onClick={() => setXyz(coordinates(data.origin.point))}>{t('spatial.origin')}</Button>
        </div>
        <fieldset className="grid grid-cols-3 gap-3">
          <legend className="mb-1.5 font-medium">{t('spatial.xyz')}</legend>
          {(['x', 'y', 'z'] as const).map(key => (
            <label key={key} className="space-y-1">{key.toUpperCase()}
              <Input type="number" step="any" name={key} className={field} required value={xyz[key]}
                onChange={e => setXyz({ ...xyz, [key]: e.currentTarget.value })} />
            </label>
          ))}
        </fieldset>
        <fieldset className="grid grid-cols-3 gap-3">
          <legend className="mb-1.5 font-medium">{t('spatial.surveyed', { unit: data.horizontal.unitName ?? '—' })}</legend>
          <label className="space-y-1">{t('spatial.east')}<Input type="number" step="any" name="e" required className={field} /></label>
          <label className="space-y-1">{t('spatial.northing')}<Input type="number" step="any" name="n" required className={field} /></label>
          <label className="space-y-1">{t('spatial.height')}<Input type="number" step="any" name="height" className={field} /></label>
        </fieldset>
        {error && <p role="alert" className="text-destructive">{t('spatial.badPoint')}</p>}
        <Button size="sm" type="submit">{t('spatial.compare')}</Button>
      </form>
      {controls.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left tabular-nums">
            <caption className="pb-2 text-left text-muted-foreground">{t('spatial.deltaHint')}</caption>
            <thead><tr>
              <th>{t('spatial.point')}</th><th>{t('spatial.delta', { axis: 'E' })}</th><th>{t('spatial.delta', { axis: 'N' })}</th>
              <th>{t('spatial.horizontal')}</th><th>{t('spatial.delta', { axis: 'Z' })}</th><th><span className="sr-only">{t('common.remove')}</span></th>
            </tr></thead>
            <tbody>{controls.map((row, i) => (
              <tr key={i} className="border-t">
                <th scope="row" className="max-w-40 break-words py-2">{row.name}</th>
                <td>{metres(row.deltaEast)}</td><td>{metres(row.deltaNorth)}</td><td>{metres(row.horizontalMetres)}</td>
                <td>{row.deltaHeight === null ? '—' : metres(row.deltaHeight)}</td>
                <td className="text-right">
                  <Button type="button" size="sm" variant="ghost" onClick={() => onChange(controls.filter((_, index) => i !== index))}>
                    {t('common.remove')}<span className="sr-only">{row.name}</span>
                  </Button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <p className="text-muted-foreground">{t('spatial.noControl')}</p>}
    </div>
  );
}

export function ReferenceEvidence({ data, files, onChange }: {
  data: SpatialInspection;
  files: ReferenceFiles;
  onChange: Dispatch<SetStateAction<ReferenceFiles>>;
}) {
  const { t } = useTranslation();
  const { unit } = useSpatialNumbers();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function read(file: File, kind: keyof ReferenceFiles) {
    setBusy(true);
    setError(undefined);
    onChange(previous => ({ ...previous, [kind]: undefined }));
    try {
      if (!file.name.toLowerCase().endsWith(`.${kind}`) || file.size > 65536) throw new Error(t('spatial.badFile', { type: kind }));
      const text = await file.text();
      if (kind === 'prj') {
        const metadata = readProjectionFile(text, data);
        if (!metadata) throw new Error(t('spatial.badFile', { type: kind }));
        onChange(previous => ({ ...previous, prj: { filename: file.name, metadata } }));
      } else {
        const pairs = readWorldPairs(text);
        if (!pairs) throw new Error(t('spatial.badFile', { type: kind }));
        onChange(previous => ({ ...previous, wld3: { filename: file.name, pairs } }));
      }
    } catch (reason) {
      console.warn('[GIS] Cannot inspect reference file', reason);
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }
  const prj = files.prj?.metadata;
  return (
    <div className="space-y-4">
      <p className="leading-relaxed">{t('spatial.filesHint')}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {(['prj', 'wld3'] as const).map(kind => (
          <label className="min-w-0 space-y-2 font-medium" key={kind}>
            {kind === 'prj' ? t('spatial.prj') : t('spatial.wld3')}
            <Input className="h-auto py-1 text-xs file:mr-2 file:rounded file:border file:border-border file:px-2 file:py-1 file:text-xs"
              type="file" accept={`.${kind}`} disabled={busy} onChange={e => {
                const file = e.currentTarget.files?.[0];
                if (file) void read(file, kind);
              }} />
          </label>
        ))}
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {prj && <>
        <dl>
          <ValueRow label={t('spatial.declaredPrj')}>{prj.name} · {prj.horizontalId ?? t('common.unknown')}</ValueRow>
          <ValueRow label={t('spatial.resolved')}>
            {data.horizontal.epsg ? t('spatial.epsg', { code: String(data.horizontal.epsg), name: data.horizontal.name ?? t('common.unknown') }) : t('common.unknown')}
          </ValueRow>
          <ValueRow label={t('spatial.verticalCrs')}>{prj.verticalId ?? t('gis.notSpecified')}</ValueRow>
          <ValueRow label={t('spatial.nativeUnit')}>{unit(prj.horizontalUnitToMetres ?? null)}</ValueRow>
        </dl>
        {prj.horizontalConflict || prj.verticalConflict || prj.unitConflict
          ? <p role="alert" className="text-warn">{t('spatial.fileConflict')}</p>
          : <p className="text-muted-foreground">{t('spatial.fileCaution')}</p>}
      </>}
      {files.wld3 && <section>
        <h3 className="font-semibold">{t('spatial.pairs')}</h3>
        {files.wld3.pairs.map(({ from, to }, i) => (
          <p key={i} className="my-2 break-words font-mono">{from.join(', ')} → {to.join(', ')}</p>
        ))}
        <p className="text-warn">{t('spatial.worldCaution')}</p>
      </section>}
    </div>
  );
}
