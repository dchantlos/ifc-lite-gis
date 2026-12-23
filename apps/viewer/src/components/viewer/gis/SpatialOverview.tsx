/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowUp, LoaderCircle, Map as MapIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatLocaleNumber, useTranslation } from '@/i18n';
import { isFeatureEnabled } from '@/lib/features';
import type { SpatialInspection } from '@/lib/geo/spatial-inspection';
import { findingDetail } from '../properties/georef-finding-detail';
import { LocationMap } from '../properties/location-map-gate';

export function ValueRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 border-b border-divider py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium tabular-nums [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

export function useSpatialNumbers() {
  const { t, locale } = useTranslation();
  const number = (value: number, digits = 3) => formatLocaleNumber(locale, value, { maximumFractionDigits: digits });
  const metres = (value: number) => `${number(value)} m`;
  const unit = (scale: number | null) => {
    if (!scale || !Number.isFinite(scale)) return t('common.unknown');
    if (scale === 1) return 'm';
    if (scale === 0.001) return 'mm';
    if (scale === 0.01) return 'cm';
    const name = Math.abs(scale - 1200 / 3937) < 1e-10 ? t('spatial.surveyFoot')
      : Math.abs(scale - 0.3048) < 1e-10 ? t('spatial.foot') : null;
    const factor = `${number(scale, 12)} m`;
    return name ? `${name} (${factor})` : factor;
  };
  return { number, metres, unit };
}

/** An orthographic outline is useful even without basemap access. No shape or parcel is inferred. */
function ExtentPlan({ data }: { data: SpatialInspection }) {
  const { t } = useTranslation();
  const { extent, bounds, site } = data;
  if (!bounds) return <p className="p-4 text-muted-foreground">{t('spatial.noBounds')}</p>;
  const { lower, upper } = bounds;
  const xs = extent?.east ?? [lower.x, upper.x], ys = extent?.north ?? [lower.y, upper.y];
  const scale = Math.min(300 / (xs[1] - xs[0]), 130 / (ys[1] - ys[0]));
  if (!Number.isFinite(scale)) return <p className="p-4">{t('spatial.noBounds')}</p>;
  const x = (east: number) => 180 + (east - (xs[0] + xs[1]) / 2) * scale;
  const y = (north: number) => 95 - (north - (ys[0] + ys[1]) / 2) * scale;
  const corners = extent?.grid ?? [[lower.x, lower.y], [upper.x, lower.y], [upper.x, upper.y], [lower.x, upper.y]];
  const anchor = extent ? site?.grid : site && [site.point.x, site.point.y];
  const showSite = anchor && x(anchor[0]) > 6 && x(anchor[0]) < 354 && y(anchor[1]) > 6 && y(anchor[1]) < 184;
  return (
    <div className="relative bg-muted/40">
      <svg viewBox="0 0 360 190" className="w-full" role="img" aria-label={t('spatial.extent')}>
        <path d="M0 47.5H360 M0 95H360 M0 142.5H360 M90 0V190 M180 0V190 M270 0V190"
          stroke="currentColor" opacity={0.12} />
        <polygon points={corners.map(([e, n]) => `${x(e)},${y(n)}`).join(' ')}
          className="fill-current stroke-current text-overlay-accent" fillOpacity={0.14} strokeWidth={2} />
        <path d="M173 95H187 M180 88V102" stroke="currentColor" strokeWidth={2} />
        {showSite && <circle cx={x(anchor[0])} cy={y(anchor[1])} r={4} className="fill-current" />}
      </svg>
      <span className="absolute right-2 top-2 flex items-center gap-1 text-2xs">
        <ArrowUp className="size-3.5" />{t(extent ? 'spatial.north' : 'spatial.localAxes')}
      </span>
      {showSite && <span className="absolute bottom-2 left-3 flex items-center gap-1">
        <span className="size-2 rounded-full bg-foreground" />{t('spatial.site')}
      </span>}
    </div>
  );
}

function ExtentReview({ data, preview }: { data: SpatialInspection; preview: boolean }) {
  const { t } = useTranslation();
  const { number, metres } = useSpatialNumbers();
  const [map, setMap] = useState(false);
  const { bounds, centre, extent, effective, horizontal } = data;
  const basemap = preview && !!extent?.ring && isFeatureEnabled('privacy.third-party');
  return (
    <section>
      <div className="mb-2 flex min-h-7 items-center justify-between gap-2">
        <h3 className="font-semibold">{t('spatial.extent')}</h3>
        {basemap && <Button size="sm" variant="outline" className="h-7 text-xs" aria-pressed={map} onClick={() => setMap(!map)}>
          <MapIcon />{t('gis.mapView')}
        </Button>}
      </div>
      {map && basemap && effective && extent?.ring
        ? <LocationMap previewRing={extent.ring} coordinateInfo={effective.coordinateInfo} lengthUnitScale={effective.lengthUnitScale}
            mapConversion={effective.mapConversion} projectedCRS={effective.projectedCRS} />
        : <ExtentPlan data={data} />}
      {bounds && <dl>
        <ValueRow label={t('spatial.dimensions')}>{[bounds.size.x, bounds.size.y, bounds.size.z].map(v => metres(v)).join(' × ')}</ValueRow>
        <ValueRow label={t('spatial.localZ')}>{metres(bounds.lower.z)} – {metres(bounds.upper.z)}</ValueRow>
        {centre?.grid && horizontal.unit && (
          <ValueRow label={t('spatial.gridCentre')}>{number(centre.grid[0] / horizontal.unit)} · {number(centre.grid[1] / horizontal.unit)} {horizontal.unitName}</ValueRow>
        )}
        {centre?.wgs84 && <ValueRow label={t('spatial.geographic')}>{number(centre.wgs84.latitude, 7)}° · {number(centre.wgs84.longitude, 7)}°</ValueRow>}
      </dl>}
      {bounds && <p className="mt-2 leading-relaxed text-muted-foreground">{t('spatial.boundsHint')}</p>}
    </section>
  );
}

export function SpatialOverview({ data, preview, measuring }: { data: SpatialInspection; preview: boolean; measuring: boolean }) {
  const { t } = useTranslation();
  const { unit, metres } = useSpatialNumbers();
  const { horizontal, vertical, crs, check } = data;
  const fileCrs = data.authored?.source === 'siteLocation' ? null : data.authored?.projectedCRS;
  const unknown = t('gis.notSpecified');
  return (
    <div className="space-y-4">
      {data.source.provisional && data.bounds && <p className="border-l-2 border-warn px-3 py-1 text-warn">
        {t(preview ? 'spatial.provisional' : 'spatial.partial')}
      </p>}
      {data.source.edited && <p className="text-warn">{t('spatial.edited')}</p>}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <section>
          <h3 className="flex min-h-7 items-center font-semibold">{t('spatial.reference')}</h3>
          <dl>
            <ValueRow label={t('spatial.declared')}>{fileCrs?.name || (fileCrs?.wellKnownText ? t('spatial.wkt') : unknown)}</ValueRow>
            <ValueRow label={t('spatial.resolved')}>
              {horizontal.epsg ? t('spatial.epsg', { code: String(horizontal.epsg), name: horizontal.name ?? t('common.unknown') })
                : horizontal.kind ? t('spatial.custom') : t('common.unknown')}
            </ValueRow>
            {horizontal.assumed && <p className="py-1 text-warn">{t('spatial.assumed')}</p>}
            <ValueRow label={t('spatial.vertical')}>{crs?.verticalDatum || vertical.id || unknown}</ValueRow>
            {(vertical.id || crs?.verticalDatum) && <ValueRow label={t('spatial.verticalCrs')}>
              {vertical.id ? `${vertical.id} · ${vertical.name}` : t('spatial.unverified')}
            </ValueRow>}
            <ValueRow label={t('spatial.projectUnit')}>
              {unit(data.projectUnit)}{check?.facts.lengthUnitDeclared === false && ` · ${t('spatial.inferred')}`}
            </ValueRow>
            <ValueRow label={t('spatial.mapUnit')}>
              {data.unresolvedUnit ? t('common.unknown') : unit(data.mapUnit)}
              {data.mapUnit && !crs?.mapUnit && ` · ${t('spatial.inferred')}`}
            </ValueRow>
            <ValueRow label={t('spatial.nativeUnit')}>{horizontal.kind === 'geographic' ? '°' : unit(horizontal.unit)}</ValueRow>
            {data.site && <ValueRow label={t('spatial.siteHeight')}>{metres(data.site.point.z)}</ValueRow>}
            {data.anchor && <ValueRow label={t('spatial.anchor')}>{t(data.anchor === 'IfcSite' ? 'spatial.site' : 'spatial.centre')}</ValueRow>}
            <ValueRow label={t('spatial.heightMode')}>
              {data.absolute === null ? t('common.unknown') : t(data.absolute ? 'spatial.baked' : 'spatial.terrain')}
            </ValueRow>
          </dl>
        </section>
        {measuring
          ? <output className="flex items-center justify-center gap-2 bg-muted/40 p-5">
              <LoaderCircle className="size-4 shrink-0 animate-spin" />{t('spatial.measuring')}
            </output>
          : <ExtentReview data={data} preview={preview} />}
      </div>
      <section className="space-y-2 border-t border-divider pt-3">
        <h3 className="flex items-center justify-between font-semibold">
          {t('properties.georef.check.heading')}
          {check && <span className="font-mono font-normal">{t('spatial.level', { level: check.level })}</span>}
        </h3>
        {(data.horizontalConflict || vertical.conflict) && <p className="text-destructive">{t('spatial.conflict')}</p>}
        {data.unitMismatch && <p className="flex items-start gap-2 bg-warn-surface p-2 text-warn">
          <AlertTriangle className="size-4 shrink-0" />
          {data.unitSensitivity === null ? t('spatial.unitMismatch') : t('spatial.sensitivity', { distance: metres(data.unitSensitivity) })}
        </p>}
        {horizontal.datumShift && horizontal.datumShift !== 'as-defined' && <p className="text-warn">{t('spatial.approximate')}</p>}
        {!check && <p>{t('spatial.noCheck')}</p>}
        {check && !check.findings.length && !check.skipped.length && <p>{t('properties.georef.check.clean')}</p>}
        {check?.findings.map((finding, index) => (
          <p key={`${finding.code}-${index}`} className="leading-relaxed">
            <strong className={finding.severity === 'error' ? 'text-destructive' : finding.severity === 'warning' ? 'text-warn' : 'text-muted-foreground'}>
              {t(`properties.georef.check.severity.${finding.severity}`)}: </strong>
            {findingDetail(finding, t)}
          </p>
        ))}
        {check?.skipped.map((item, i) => <p key={`${item.code}-${i}`}>{t('spatial.skipped')}: {item.reason}</p>)}
        <p className="text-muted-foreground">{t('gis.verify')}</p>
      </section>
    </div>
  );
}

function PointRow({ label, position, factor }: {
  label: string; position: SpatialInspection['origin']; factor: number | null;
}) {
  const { number } = useSpatialNumbers();
  const { point, grid, wgs84 } = position;
  return (
    <tr className="border-b border-divider">
      <th scope="row" className="py-2 text-left font-medium">{label}</th>
      <td>{[point.x, point.y, point.z].map(v => number(v, 5)).join(' · ')}</td>
      <td>{grid && factor ? [grid[0] / factor, grid[1] / factor, grid[2]].map(v => number(v, 5)).join(' · ') : '—'}</td>
      <td>{wgs84 ? `${number(wgs84.latitude, 7)}° · ${number(wgs84.longitude, 7)}°` : '—'}</td>
    </tr>
  );
}

export function PlacementDetails({ data }: { data: SpatialInspection }) {
  const { t } = useTranslation();
  const { number } = useSpatialNumbers();
  const { check, horizontal, source, operation, reference, extent } = data;
  const axis = reference?.localToProjected;
  const site = check?.facts.siteLocation;
  const xyz = (...values: number[]) => values.map(v => number(v, 9)).join(' · ');
  return (
    <div className="space-y-3">
      {source.aligned && <p className="text-warn">{t('spatial.originalFrame')}</p>}
      <h3 className="font-semibold">{t('spatial.chain')}</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs tabular-nums [&_td]:px-2 [&_th]:pr-2">
          <thead><tr className="border-b border-divider text-muted-foreground">
            <th>{t('spatial.point')}</th><th>{t('spatial.xyz')}</th>
            <th>{t('spatial.grid', { unit: horizontal.unitName ?? '—' })}</th><th>{t('spatial.latLon')}</th>
          </tr></thead>
          <tbody>
            <PointRow label={t('spatial.origin')} position={data.origin} factor={horizontal.unit} />
            {data.site && <PointRow label={t('spatial.site')} position={data.site} factor={horizontal.unit} />}
            {data.centre && <PointRow label={t('spatial.centre')} position={data.centre} factor={horizontal.unit} />}
          </tbody>
        </table>
      </div>
      {site && <p>{t('spatial.siteAngles')}: {number(site.latitude, 7)}° · {number(site.longitude, 7)}°</p>}
      {data.adjusted && <p className="text-warn">{t('spatial.adjusted')}</p>}
      {!reference && <p className="text-warn">{t(data.siteOnly ? 'properties.georef.check.code.SITE_LOCATION_ONLY' : 'spatial.noGrid')}</p>}
      <dl>
        {check?.facts.coordinates?.sitePlacementId && <ValueRow label={t('spatial.sitePlacement')}>{`#${check.facts.coordinates.sitePlacementId}`}</ValueRow>}
        <ValueRow label={t('spatial.method')}>{check?.effectiveSource ?? t('common.unknown')}</ValueRow>
        {operation && <>
          <ValueRow label={t('spatial.offsets')}>{xyz(operation.eastings, operation.northings, operation.orthogonalHeight)}</ValueRow>
          <ValueRow label={t('spatial.scale')}>{number(operation.scale ?? 1, 12)}</ValueRow>
        </>}
        {axis && <>
          <ValueRow label={t('spatial.usedOffsets')}>{xyz(axis.eastings, axis.northings, axis.orthogonalHeight)}</ValueRow>
          <ValueRow label={t('spatial.scales')}>{xyz(axis.scaleX, axis.scaleY, axis.scaleZ)}</ValueRow>
          {data.rotation !== null && <ValueRow label={t('spatial.rotation')}>{number(data.rotation, 7)}°</ValueRow>}
        </>}
        {extent && <ValueRow label={t('spatial.extentGrid')}>{[extent.east, extent.north, extent.height]
          .map(range => range.map(v => number(v)).join(' – ')).join(' / ')}</ValueRow>}
        <ValueRow label={t('spatial.identity')}>{source.contentId ?? t('spatial.unverified')}</ValueRow>
        <ValueRow label={t('spatial.revision')}>{source.revision || t('gis.notSpecified')}</ValueRow>
      </dl>
      <p className="text-muted-foreground">{t('spatial.placementHint')}</p>
    </div>
  );
}
