/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { yieldForPaint } from '@ifc-lite/data';
import type { IDSDocument } from '@ifc-lite/ids';
import type { IfcDataStore } from '@ifc-lite/parser';
import { resolve as t } from '@/i18n/registry';
import { formatLocaleNumber } from '@/i18n/intlFormat';
import type { SpatialInspection } from '@/lib/geo/spatial-inspection';
import { buildLoadReport, hasOmittedTypeRecords } from '@/lib/loadReport';
import { runValidation } from '@/services/validation/engine';
import { HIERARCHY_RULES, SCHEMA_RULES } from '@/services/validation/rules';
import { useViewerStore, type ViewerState } from '@/store';
import { findingDetail } from '../properties/georef-finding-detail';
import { inspectLoaded } from './SpatialInspector';
import { inventory, type ReadinessInventory, type ReviewObject } from './readiness-inventory';

export const targets = ['building', 'object', 'indoors', 'database', 'assets', 'transport', 'utilities', 'custom'] as const;
export type Target = typeof targets[number];
export const statuses = ['blocker', 'warning', 'unverified', 'pass'] as const;
export type Status = typeof statuses[number];
type Scope = 'source' | 'placement' | 'viewer' | 'handover';

export interface Finding {
  code: string;
  status: Status;
  scope: Scope;
  title: string;
  evidence: string;
  guidance: string;
  owner: string;
  ifcRevision: 'required' | 'confirm' | 'no';
  affected: ReviewObject[];
}

function collector(data: ReadinessInventory) {
  const findings: Finding[] = [];
  function add(code: string, scope: Scope, status: Status, title: string, evidence: string, guidance: string,
    ids: number[] = [], owner: 'author' | 'surveyor' | 'analyst' | 'owner' =
      scope === 'source' ? 'author' : scope === 'placement' ? 'surveyor' : scope === 'viewer' ? 'analyst' : 'owner',
    detail?: (id: number) => string | undefined) {
    const ifcRevision = status === 'pass' || scope === 'viewer' || scope === 'handover' ? 'no'
      : scope === 'source' && status === 'blocker' ? 'required' : 'confirm';
    const affected = [...new Set(ids)].map(id => detail ? { ...data.object(id), evidence: detail(id) } : data.object(id));
    findings.push({ code, scope, status, title, evidence, guidance, owner: t(`readiness.owner.${owner}`), ifcRevision, affected });
  }
  return { findings, add };
}
type Add = ReturnType<typeof collector>['add'];

function spatialChecks(add: Add, spatial: SpatialInspection, locale: string) {
  const { reference, horizontal, vertical, crs, siteOnly, check, unitMismatch, unitSensitivity, unresolvedUnit } = spatial;
  const crsLabel = [horizontal.epsg ? `EPSG:${horizontal.epsg}` : crs?.name, horizontal.name].filter(Boolean).join(' · ');
  add('crs', 'placement', reference && !spatial.horizontalConflict ? 'pass' : 'blocker', t('spatial.reference'),
    siteOnly ? t('properties.georef.check.code.SITE_LOCATION_ONLY') : spatial.horizontalConflict ? t('spatial.conflict')
      : reference ? crsLabel || t('spatial.custom') : [crsLabel, t('spatial.noGrid')].filter(Boolean).join(' · '),
    t('readiness.fix.crs'));
  const metres = (value: number) => `${formatLocaleNumber(locale, value, { maximumFractionDigits: 10 })} m`;
  const units = spatial.mapUnit && horizontal.unit ? `${metres(spatial.mapUnit)} / ${metres(horizontal.unit)}` : '';
  const difference = unitSensitivity === null ? t('spatial.unitMismatch')
    : t('spatial.sensitivity', { distance: metres(Number(unitSensitivity.toFixed(3))) });
  add('units', 'placement', unresolvedUnit ? 'blocker' : unitMismatch || check?.facts.lengthUnitDeclared === false ? 'warning'
    : !units ? 'unverified' : 'pass', t('readiness.units'),
    [units, unitMismatch ? difference : '', check?.facts.lengthUnitDeclared === false ? t('spatial.inferred') : ''].filter(Boolean).join(' · ')
    || t('spatial.unverified'), t('readiness.fix.units'));
  add('vertical', 'placement', vertical.conflict ? 'blocker' : vertical.id ? 'pass' : 'warning',
    t('spatial.vertical'), vertical.conflict ? t('spatial.conflict') : [vertical.id ?? crs?.verticalDatum, vertical.name]
      .filter(Boolean).join(' · ') || t('gis.notSpecified'), t('readiness.fix.vertical'));
  const flags = check?.findings.filter(f => f.severity !== 'info'
    && !['VERTICAL_DATUM_MISSING', 'NO_GEOREFERENCE', 'SITE_LOCATION_ONLY', 'CRS_WITHOUT_OPERATION',
      'CRS_NOT_RESOLVABLE', 'OPERATION_WITHOUT_CRS'].includes(f.code)) ?? [];
  const evidence = flags.map(f => findingDetail(f, t));
  if (spatial.adjusted) evidence.push(t('spatial.adjusted'));
  if (horizontal.datumShift && horizontal.datumShift !== 'as-defined') evidence.push(t('spatial.approximate'));
  if (evidence.length || !check || check.skipped.length) {
    add('operation', 'placement', flags.some(f => f.severity === 'error') ? 'blocker' : evidence.length ? 'warning' : 'unverified',
      t('properties.georef.check.heading'), [...evidence, ...(check?.skipped.map(item => `${t('spatial.skipped')}: ${item.code}`) ?? [])]
        .join(' ') || t('spatial.noCheck'), t('readiness.fix.crs'));
  }
  add('survey', 'handover', 'unverified', t('spatial.control'), t('readiness.survey'), t('readiness.fix.survey'), [], 'surveyor');
}

async function qualityChecks(add: Add, store: IfcDataStore, data: ReadinessInventory, building: boolean,
  edited: boolean, signal: AbortSignal) {
  // The original IFC quality engine reads STEP, not pending edits. Don't mix its old result with live checks.
  if (!data.hasStepIndex || edited) {
    add('quality', 'source', 'unverified', t('validationPanel.ifcQuality'), t('readiness.sourceNeeded'), t('readiness.fix.project'));
    if (data.projects.length !== 1) add('project', 'source', 'blocker', 'IfcProject', `IfcProject: ${data.projects.length}`,
      t('readiness.fix.project'), data.projects);
    if (building) {
      const missingName = data.buildings.filter(id => !data.object(id).Name.trim());
      if (!data.buildings.length || missingName.length) add('building', 'source', data.buildings.length ? 'warning' : 'blocker',
        'IfcBuilding', data.buildings.length ? t('readiness.absent', { fields: 'Name' }) : 'IfcBuilding: 0', t('readiness.fix.building'), missingName);
    }
    return;
  }
  const rules = SCHEMA_RULES.filter(rule => building || ['schema.version-detected', 'schema.ifcproject-exists'].includes(rule.id));
  if (building && data.buildings.length && data.storeys.length) {
    rules.push(...HIERARCHY_RULES.filter(rule => rule.id === 'hier.containment-chain'));
  }
  const report = await runValidation(store, { rules, onProgress: () => signal.throwIfAborted() });
  for (const rule of rules) {
    const results = report.ruleResults.filter(r => r.ruleId === rule.id);
    const issues = results.filter(r => r.severity !== 'pass');
    const chain = rule.id === 'hier.containment-chain';
    const label = chain ? 'IfcRelAggregates' : rule.id === 'schema.version-detected' ? t('exportDialog.schemaLabel')
      : rule.id === 'schema.ifcproject-exists' ? 'IfcProject' : rule.id === 'schema.ifcsite-exists' ? 'IfcSite' : 'IfcBuilding';
    const affected = issues.flatMap(r => r.entityId ? [r.entityId] : []);
    const severity = !results.length || issues.some(r => r.evaluationFailed) ? 'unverified'
      : issues.some(r => r.severity === 'error') && label !== 'IfcSite' && !chain
      ? 'blocker' : issues.length ? 'warning' : 'pass';
    const found = results.filter(r => r.entityId != null).length;
    const evidence = severity === 'unverified' ? t('readiness.evaluationFailed') : chain
      ? t('readiness.parents', { count: affected.length }) : rule.id === 'schema.version-detected' ? store.schemaVersion || t('gis.notSpecified')
        : [`${label}: ${found}`, ...affected.slice(0, 4).map(id => {
          const obj = data.object(id);
          const missing = [!obj.Name.trim() && 'Name', !obj.GlobalId.trim() && 'GlobalId'].filter(Boolean);
          return `#${id} · ${missing.length ? t('readiness.absent', { fields: missing.join(', ') }) : t('spatial.unverified')}`;
        })].join(' · ');
    add(rule.id, 'source', severity, label, evidence,
      t(chain || label === 'IfcSite' ? 'readiness.fix.chain' : label === 'IfcBuilding' ? 'readiness.fix.building' : 'readiness.fix.project'),
      affected);
  }
}

function contentChecks(add: Add, d: ReadinessInventory, target: Target) {
  const building = target === 'building' || target === 'indoors';
  const count = (label: string, number: number) => `${label}: ${number}`;
  const presence = (code: string, label: string, number: number, guidance: string, missing: Status = 'blocker') =>
    add(code, 'source', number ? 'pass' : missing, label, count(label, number), guidance);
  const bad = [...d.invalid, ...d.duplicate];
  add('identity', 'source', !d.objects.size || bad.length ? 'blocker' : 'pass', 'IfcProduct.GlobalId',
    t('readiness.identity', { total: d.objects.size, invalid: d.invalid.length, duplicates: d.duplicate.length }),
    t('readiness.fix.identity'), bad);
  if (building) {
    presence('storeys', 'IfcBuildingStorey', d.storeys.length, t('readiness.fix.storeys'));
    const unnamed = d.storeys.filter(id => !d.object(id).Name.trim());
    if (unnamed.length) add('storey-names', 'source', 'warning', 'IfcBuildingStorey.Name',
      t('readiness.missing', { count: unnamed.length, total: d.storeys.length }), t('readiness.fix.storeys'), unnamed);
  }
  if (target === 'indoors') {
    presence('slabs', 'IfcSlab', d.slabs, t('readiness.fix.slabs'));
    presence('spaces', 'IfcSpace', d.spaces.length, t('readiness.fix.spaces'));
    for (const [type, total, missing] of [
      ['IfcSlab', d.slabs, d.missingSlabShapes], ['IfcSpace', d.spaces.length, d.missingSpaceShapes],
    ] as const) {
      if (missing.length) add(`${type}.Representation`, 'source', missing.length === total ? 'blocker' : 'warning',
        `${type}.Representation`, t('readiness.represented', { count: total - missing.length, total }),
        t('readiness.fix.indoorGeometry'), missing);
    }
    if (d.unnamedSpaces.length) add('space-names', 'source', 'warning', 'IfcSpace.Name',
      t('readiness.missing', { count: d.unnamedSpaces.length, total: d.spaces.length }), t('readiness.fix.spaces'), d.unnamedSpaces);
  }
  if (target === 'indoors' || (target === 'assets' && d.doors)) {
    const invalid = d.badDoorIds;
    add('doors', 'source', !d.doors ? 'warning' : invalid.length ? 'blocker' : 'pass', 'IfcDoor.GlobalId',
      t('readiness.validIds', { count: d.doors - invalid.length, total: d.doors }), t('readiness.fix.doors'), invalid);
    if (d.doors) add('door-reference', 'handover', !d.doorRefs ? 'unverified'
      : d.referenceIssues.length ? 'warning' : 'pass', 'Pset_DoorCommon.Reference',
      t('readiness.keys', { populated: d.doorRefs, total: d.doors, distinct: d.distinctReferences }),
      t('readiness.fix.reference'), d.referenceIssues, 'analyst',
      id => `Pset_DoorCommon.Reference: ${d.doorValues.get(id) ?? t('gis.notSpecified')}`);
  }
  if (target === 'object' || target === 'building') {
    const represented = d.components - d.unrepresented.length;
    add('representation', 'source', !represented ? 'blocker' : d.unrepresented.length ? 'warning' : 'pass', 'IfcElement.Representation',
      t('readiness.represented', { count: represented, total: d.components }), t('readiness.fix.representation'), d.unrepresented);
  }
  if (target === 'database' || target === 'assets') {
    presence('elements', 'IfcElement', d.components, t('readiness.fix.elements'));
    if (d.components) {
      add('names', 'source', d.unnamed.length ? 'warning' : 'pass', 'IfcElement.Name',
        t('readiness.missing', { count: d.unnamed.length, total: d.components }), t('readiness.fix.names'), d.unnamed);
      if (d.duplicateNames.length) add('name-join', 'handover', 'warning', t('readiness.nameKey'),
        t('readiness.duplicates', { count: d.duplicateNames.length }), t('readiness.fix.nameKey'), d.duplicateNames, 'analyst');
      if (target === 'assets') add('types', 'source', !d.untyped ? 'unverified' : d.untyped.length ? 'warning' : 'pass',
        'IfcRelDefinesByType', d.untyped ? t('readiness.missing', { count: d.untyped.length, total: d.components }) : t('spatial.skipped'),
        t('readiness.fix.types'), d.untyped ?? []);
    }
  }
  if (target === 'transport') {
    const entries = [...d.transport].map(([type, n]) => count(type, n));
    add('transport', 'source', entries.length ? 'pass' : d.alignments ? 'warning' : 'blocker', t('readiness.transport'),
      entries.join(' · ') || t('gis.notSpecified'), t('readiness.fix.transport'));
    presence('alignment', 'IfcAlignment', d.alignments, t('readiness.fix.alignment'), 'warning');
  }
  if (target === 'utilities') {
    presence('network', 'IfcDistributionElement', d.utilities.length, t('readiness.fix.network'));
    if (d.utilities.length) {
      add('utility-names', 'source', d.unnamedUtilities.length ? 'warning' : 'pass', 'IfcDistributionElement.Name',
        t('readiness.missing', { count: d.unnamedUtilities.length, total: d.utilities.length }),
        t('readiness.fix.names'), d.unnamedUtilities);
      presence('ports', 'IfcDistributionPort', d.ports, t('readiness.fix.ports'), 'warning');
      if (d.ports) presence('connections', 'IfcRelConnectsPorts', d.connections, t('readiness.fix.ports'), 'warning');
    }
  }
  if (d.proxies.length) add('proxies', 'source', 'warning', 'IfcBuildingElementProxy',
    t('readiness.proxies', { count: d.proxies.length, total: d.components }), t('readiness.fix.proxy'), d.proxies);
}

function viewerChecks(add: Add, state: ViewerState, modelId: string | null, spatial: SpatialInspection, target: Target) {
  const model = modelId ? state.models.get(modelId) : undefined;
  const report = model && buildLoadReport(model);
  const diagnostics = report?.diagnostics;
  const incomplete = report && (report.actions.length || hasOmittedTypeRecords(report));
  const issues = diagnostics ? t('readiness.diagnostics', {
    failures: diagnostics.totalCsgFailures, unchanged: diagnostics.silentNoOps,
    dropped: diagnostics.totalUnsupportedItems ?? '—', omitted: report?.omittedTypeRecords ?? '—',
  }) : t('loadReportPanel.status.unavailable');
  const mode = (report?.skipSmallCuts ? t('loadReportPanel.fastModeSuffix') : '')
    + (report?.tessellationTier === 'lowest' ? t('loadReportPanel.tierSuffix', { tier: report.tessellationTier }) : '');
  const omitted = report && !diagnostics && hasOmittedTypeRecords(report)
    ? t('loadReportPanel.omittedTypeRecords', { name: report.name, count: report.omittedTypeRecords ?? 0 }) : '';
  add('viewer', 'viewer', incomplete ? 'warning' : !diagnostics ? 'unverified' : report.isClean ? 'pass' : 'warning',
    t('readiness.viewer'), [issues + mode, omitted].filter(Boolean).join(' '), t('readiness.fix.viewer'),
    report?.affectedEntities.map(e => e.productId));
  if (model?.federationAlignmentStatus === 'failed') add('federation', 'viewer', 'warning',
    t('readiness.federation'), t('spatial.originalFrame'), t('readiness.fix.federation'));
  if (target === 'building' || target === 'object') {
    const size = spatial.bounds?.size;
    add('extent', 'viewer', !size || spatial.source.provisional ? 'unverified' : size.z <= 0 ? 'warning' : 'pass',
      t('spatial.extent'), size ? `${[size.x, size.y, size.z].map(x => x.toFixed(2)).join(' × ')} m` : t('spatial.noBounds'),
      t('readiness.fix.extent'));
  }
}

async function idsChecks(add: Add, state: ViewerState, dataStore: IfcDataStore, modelId: string,
  document: IDSDocument, signal: AbortSignal) {
  const { evaluateIdsCheck } = await import('@/lib/validation/run-ids-check');
  const report = await evaluateIdsCheck({ document, dataStore, modelId, locale: state.idsLocale,
    signal, includePassingEntities: false, mutationView: state.mutationViews.get(modelId) });
  if (!report.specificationResults.length) {
    add('ids', 'handover', 'unverified', document.info.title, t('spatial.skipped'), t('readiness.fix.ids'));
  }
  for (const [index, result] of report.specificationResults.entries()) {
    const { specification, status, error, applicableCount, failedCount, entityResults } = result;
    const applicable = specification.ifcVersions.some(version => version.replace('_ADD2', '') === dataStore.schemaVersion);
    const outcome: Status = !applicable || error || status === 'not_applicable' ? 'unverified' : status === 'fail' ? 'blocker' : 'pass';
    const evidence = applicable ? error || t('readiness.idsResult', { total: applicableCount, failed: failedCount })
      : `${dataStore.schemaVersion} · ${t('spatial.skipped')} (${specification.ifcVersions.join(', ')})`;
    const failed = entityResults.filter(row => row.modelId === modelId && !row.passed);
    const reasons = new Map(failed.map(row => [row.expressId, row.requirementResults.filter(r => r.status === 'fail')
      .map(r => r.failureReason || r.checkedDescription).join(' · ')]));
    const cardinality = result.cardinalityResult?.passed === false && applicable ? result.cardinalityResult.message : null;
    add(`ids.${index + 1}`, outcome === 'unverified' ? 'handover' : 'source', outcome, t('readiness.ids', { title: specification.name }),
      cardinality ?? evidence, specification.instructions || t('readiness.fix.ids'),
      applicable ? [...reasons.keys()] : [], outcome === 'unverified' ? 'owner' : 'author', id => reasons.get(id));
  }
}

export async function checkReadiness(modelId: string | null, target: Target, document: IDSDocument | null,
  locale: string, signal: AbortSignal) {
  const state = useViewerStore.getState();
  const key = modelId ?? '__legacy__';
  const model = modelId ? state.models.get(modelId) : undefined;
  const store = modelId ? model?.ifcDataStore : state.ifcDataStore;
  if (model?.isUnboundedStreaming) throw new Error(t('unboundedStreaming.readOnlyReason'));
  if (!store || state.loading || store.relationshipsPending || (model?.loadState && model.loadState !== 'complete')) {
    throw new Error(t('spatial.unavailable'));
  }
  if (target === 'custom' && !document) throw new Error(t('readiness.needIds'));
  const started = performance.now();
  await yieldForPaint();
  signal.throwIfAborted();
  const snapshot = await inspectLoaded(modelId);
  signal.throwIfAborted();
  if (snapshot === 'unavailable') throw new Error(t('spatial.unavailable'));
  const spatial = snapshot.inspection;
  const view = state.mutationViews.get(key);
  const data = await inventory(store, view, target, signal);
  const { findings, add } = collector(data);
  await qualityChecks(add, store, data, target === 'building' || target === 'indoors', !!view?.hasPendingChanges(), signal);
  spatialChecks(add, spatial, locale);
  contentChecks(add, data, target);
  viewerChecks(add, state, modelId, spatial, target);
  if (document) await idsChecks(add, state, store, key, document, signal);
  signal.throwIfAborted();
  add('destination', 'handover', 'unverified', t('readiness.destination'), t('readiness.notTested'), t(`readiness.confirm.${target}`));
  if (spatial.source.edited) add('edits', 'handover', 'warning', t('readiness.edits'), t('spatial.edited'), t('readiness.fix.edits'));
  findings.sort((a, b) => statuses.indexOf(a.status) - statuses.indexOf(b.status));
  const counts: Record<Status, number> = { blocker: 0, warning: 0, pass: 0, unverified: 0 };
  for (const finding of findings) counts[finding.status]++;
  const decision = counts.blocker ? 'blocked' : counts.warning ? 'review' : 'verify';
  return {
    version: 1, checkedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - started),
    source: spatial.source, schema: spatial.schema, modelId: key, target, targetName: t(`readiness.target.${target}`),
    ids: document ? { title: document.info.title, version: document.info.version } : null,
    decision, counts, findings, locale, purpose: t(`readiness.goal.${target}`), limitations: t('readiness.limit'),
    spatial: { epsg: spatial.horizontal.epsg, vertical: spatial.vertical, centre: spatial.centre?.wgs84,
      unitMismatch: spatial.unitMismatch, hypotheticalSiteShiftMetres: spatial.unitSensitivity,
      adjusted: spatial.adjusted, findings: spatial.check?.findings.map(f => f.code) },
  } as const;
}

export type ReadinessReport = Awaited<ReturnType<typeof checkReadiness>>;
