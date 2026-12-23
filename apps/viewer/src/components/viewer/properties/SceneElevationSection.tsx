/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { PlainButton } from '@/components/ui/plain-button';
import { formatLocaleNumber, useTranslation } from '@/i18n';
import type { TerrainProfile } from './arcgis-ground';
import type { SceneElevation } from './arcgis-scene';

export function useHeightFormat() {
  const { t, locale } = useTranslation();
  const value = (height: number, signed = false) => formatLocaleNumber(locale, height, {
    minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: signed ? 'exceptZero' : 'auto',
  });
  const metres = (height: number, signed = false) => t('properties.locationMap.elevationMeters', { value: value(height, signed) });
  return { metres, value };
}

interface Props {
  scene: SceneElevation;
  profile?: TerrainProfile;
  shift: number;
  selected: number;
  onSelect: (index: number) => void;
}

export function SceneElevationSection({ scene, profile, shift, selected, onSelect }: Props) {
  const { t } = useTranslation();
  const { metres, value } = useHeightFormat();
  const { storeys } = scene.source;
  const terrain = profile?.centre;
  const samples = profile?.samples ?? [];
  const surface = samples.filter(z => z !== null);
  const top = scene.upper + shift;
  const bottom = scene.lower + shift;
  const high = Math.max(top, ...surface, storeys[0] ? storeys[0].height + shift : top);
  const low = Math.min(bottom, ...surface, storeys.length ? storeys[storeys.length - 1].height + shift : bottom);
  const y = (z: number) => 12 + 116 * (high - z) / Math.max(0.01, high - low);
  const x = (i: number) => 76 + 240 * i / (samples.length - 1);
  // A missing cell breaks the line; don't interpolate a terrain height across a gap.
  const path = samples.map((z, i) => z === null ? '' : `${samples[i - 1] == null ? 'M' : 'L'}${x(i)} ${y(z)}`).join(' ');
  const rows = storeys.length ? storeys : [
    { name: t('elevation.highest'), height: scene.upper },
    { name: t('elevation.lowest'), height: scene.lower },
  ];
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h3 className="font-semibold">{t('elevation.section')}</h3>
        {profile && <span className="text-2xs text-muted-foreground">{t(profile.eastWest ? 'elevation.westEast' : 'elevation.southNorth')}</span>}
      </div>
      <figure className="rounded-md border border-divider bg-muted/40 p-2">
        <svg viewBox="0 0 324 142" className="w-full text-2xs tabular-nums" role="img" aria-label={t('elevation.section')}>
          <rect x="76" y={y(top)} width="240" height={Math.max(1, y(bottom) - y(top))}
            className="fill-overlay-accent-soft stroke-overlay-accent" />
          <path d="M196 6V135" strokeDasharray="3 3" className="stroke-muted-foreground/50" />
          <text x="70" y="16" textAnchor="end" className="fill-muted-foreground">{value(high)}</text>
          <text x="70" y="132" textAnchor="end" className="fill-muted-foreground">{value(low)}</text>
          {storeys.map((level, i) => (
            <line key={i} x1="76" x2="316" y1={y(level.height + shift)} y2={y(level.height + shift)}
              className={i === selected ? 'stroke-overlay-accent' : 'stroke-muted-foreground/60'} strokeWidth={i === selected ? 2.5 : 1}>
              <title>{level.name} · {metres(level.height + shift)}</title>
            </line>
          ))}
          {storeys[selected] && <circle cx="76" cy={y(storeys[selected].height + shift)} r="3.5" className="fill-overlay-accent" />}
          {path && <path d={path} fill="none" strokeWidth="2" className="stroke-warn" />}
          {terrain != null && <circle cx="196" cy={y(terrain)} r="3.5" className="fill-warn stroke-background" />}
        </svg>
        <figcaption className="flex flex-wrap gap-x-3 gap-y-1 text-2xs text-muted-foreground">
          <span className="flex items-center gap-1"><span className="size-2.5 border border-overlay-accent bg-overlay-accent-soft" />{t('spatial.extent')}</span>
          {surface.length > 0 && <span className="flex items-center gap-1"><span className="h-0.5 w-3 bg-warn" />{t('siteContext.category.terrain')}</span>}
        </figcaption>
      </figure>
      <p className="text-2xs leading-relaxed text-muted-foreground">{t('elevation.sectionHint')}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-right text-2xs tabular-nums">
          <thead className="text-muted-foreground">
            <tr className="[&>th]:pb-1 [&>th]:font-medium">
              <th scope="col" className="text-left">{t(storeys.length ? 'common.storey' : 'spatial.extent')}</th>
              <th scope="col">{t('elevation.ifc')}</th>
              <th scope="col">{t('common.preview')}</th>
              <th scope="col">{t('elevation.delta')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ name, height }, index) => (
              <tr key={index} className={`border-t border-divider ${storeys.length && selected === index ? 'bg-active-surface font-semibold' : ''}`}>
                <th scope="row" className="max-w-32 text-left font-normal">
                  {storeys.length ? (
                    <PlainButton row className="min-h-7 truncate px-1 hover:bg-active-surface-hover"
                      title={name} aria-pressed={selected === index} onClick={() => onSelect(index)}>
                      {name}
                    </PlainButton>
                  ) : name}
                </th>
                <td className="px-1 py-1">{value(height)}</td>
                <td className="px-1">{value(height + shift)}</td>
                <td className="pr-1">{terrain == null ? '—' : value(height + shift - terrain, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
