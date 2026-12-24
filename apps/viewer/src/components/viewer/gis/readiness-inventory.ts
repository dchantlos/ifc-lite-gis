/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { EntityFlags, RelationshipType, sourceEntityClasses, yieldForPaint } from '@ifc-lite/data';
import { isValidIfcGuid } from '@ifc-lite/encoding';
import { getInheritanceChainAcrossSchemas, type IfcDataStore } from '@ifc-lite/parser';
import { iterateEffectiveEntityIds, type MutablePropertyView } from '@ifc-lite/mutations';
import { findPropertyInSets } from '@ifc-lite/query';
import { iterateEffectiveChartRows } from '@/lib/charts/datasets/effective-elements';
import { isProductClass } from '@/lib/compare/compareScope';
import { createListDataProvider } from '@/lib/lists/adapter';
import { isPhysicalObjectType } from '@/lib/physical-objects';
import type { Target } from './readiness-checks';

export interface ReviewObject {
  expressId: number;
  ifcClass: string;
  GlobalId: string;
  Name: string;
  evidence?: string;
}

function group(type: string) {
  const chain = getInheritanceChainAcrossSchemas(type.toUpperCase());
  return {
    product: isProductClass(type),
    element: isPhysicalObjectType(type),
    door: chain.includes('IfcDoor'),
    space: chain.includes('IfcSpace'),
    slab: chain.includes('IfcSlab'),
    utility: chain.includes('IfcDistributionElement'),
    transport: ['IfcRoad', 'IfcRailway', 'IfcBridge', 'IfcMarineFacility', 'IfcCourse', 'IfcPavement', 'IfcTrackElement']
      .some(parent => chain.includes(parent)),
  };
}

/** Keep the first object too: neither occurrence of an ambiguous key is safe for a join. */
function keyIndex() {
  const first = new Map<string, number>();
  const duplicate = new Set<number>();
  return {
    duplicate,
    add(key: string, id: number) {
      const previous = first.get(key);
      if (previous === undefined) first.set(key, id);
      else { duplicate.add(previous); duplicate.add(id); }
    },
    get size() { return first.size; },
  };
}

export async function inventory(store: IfcDataStore, overlay: MutablePropertyView | undefined, target: Target, signal: AbortSignal) {
  const view = overlay?.hasPendingChanges() ? overlay : undefined;
  const provider = createListDataProvider(store, '', undefined, view);
  const objects = new Map<number, ReviewObject>();
  const ids = keyIndex(), names = keyIndex(), references = keyIndex();
  const doorValues = new Map<number, string>();
  const invalid: number[] = [], unnamed: number[] = [], proxies: number[] = [], doorIds: number[] = [];
  const missingReferences: number[] = [], unrepresented: number[] = [], untyped: number[] = [];
  const missingSlabShapes: number[] = [], missingSpaceShapes: number[] = [];
  const projects: number[] = [], buildings: number[] = [], storeys: number[] = [], spaces: number[] = [], unnamedSpaces: number[] = [];
  const utilities: number[] = [], unnamedUtilities: number[] = [];
  const transport = new Map<string, number>();
  let components = 0, slabs = 0, doorRefs = 0, alignments = 0, ports = 0;
  const reference = (sets: ReturnType<typeof provider.getPropertySets>) =>
    findPropertyInSets(sets, 'Pset_DoorCommon', 'Reference');
  const groups = new Map<string, ReturnType<typeof group>>();
  let start = performance.now(), rows = 0;
  for (const { expressId, type, flags } of iterateEffectiveChartRows(store, view)) {
    if (++rows % 1024 === 0 && performance.now() - start > 16) {
      await yieldForPaint();
      signal.throwIfAborted();
      start = performance.now();
    }
    let membership = groups.get(type);
    if (!membership) {
      membership = group(type);
      groups.set(type, membership);
    }
    if (type === 'IfcProject') projects.push(expressId);
    if (!membership.product) continue;
    const GlobalId = provider.getEntityGlobalId(expressId);
    const Name = provider.getEntityName(expressId);
    const item = { expressId, ifcClass: type, GlobalId, Name };
    objects.set(expressId, item);
    const valid = isValidIfcGuid(GlobalId);
    if (!valid) invalid.push(expressId);
    else ids.add(GlobalId, expressId);
    if (membership.element) {
      components++;
      if (!(flags & EntityFlags.HAS_GEOMETRY)) unrepresented.push(expressId);
      if (target === 'database' || target === 'assets') {
        if (Name.trim()) names.add(Name.trim(), expressId);
        else unnamed.push(expressId);
      }
      if (target === 'assets' && !view && !store.relationships?.getRelated(expressId, RelationshipType.DefinesByType, 'inverse').length) {
        untyped.push(expressId);
      }
      if (type === 'IfcBuildingElementProxy') proxies.push(expressId);
    }
    if (type === 'IfcBuilding') buildings.push(expressId);
    if (type === 'IfcBuildingStorey') storeys.push(expressId);
    if (type === 'IfcAlignment') alignments++;
    if (type === 'IfcDistributionPort') ports++;
    if (membership.slab) {
      slabs++;
      if (!(flags & EntityFlags.HAS_GEOMETRY)) missingSlabShapes.push(expressId);
    }
    if (membership.space) {
      spaces.push(expressId);
      if (!(flags & EntityFlags.HAS_GEOMETRY)) missingSpaceShapes.push(expressId);
      if (!Name.trim()) unnamedSpaces.push(expressId);
    }
    if (membership.utility) {
      utilities.push(expressId);
      if (!Name.trim()) unnamedUtilities.push(expressId);
    }
    if (membership.transport) transport.set(type, (transport.get(type) ?? 0) + 1);
    if (membership.door && (target === 'indoors' || target === 'assets')) {
      doorIds.push(expressId);
      const property = reference(provider.getPropertySets(expressId)) ?? reference(provider.getTypePropertySets?.(expressId) ?? []);
      const value = typeof property?.value === 'string' ? property.value.trim() : '';
      if (value) {
        doorRefs++;
        doorValues.set(expressId, value);
        references.add(value, expressId);
      } else missingReferences.push(expressId);
    }
  }
  let connections = 0;
  if (target === 'utilities') {
    for (const _rel of iterateEffectiveEntityIds(store, view, ['IfcRelConnectsPorts'])) connections++;
  }
  signal.throwIfAborted();
  const invalidIds = new Set(invalid);
  return {
    objects, invalid, duplicate: [...ids.duplicate], unnamed, duplicateNames: [...names.duplicate], proxies,
    projects, buildings, storeys, spaces, unnamedSpaces, utilities, unnamedUtilities, transport, alignments, ports,
    components, unrepresented, missingSlabShapes, missingSpaceShapes, slabs, doors: doorIds.length, connections,
    untyped: view || !store.relationships ? null : untyped,
    badDoorIds: doorIds.filter(id => invalidIds.has(id) || ids.duplicate.has(id)), doorRefs, distinctReferences: references.size,
    referenceIssues: [...references.duplicate, ...missingReferences], doorValues,
    hasStepIndex: store.sourceKind !== 'tabular' && !sourceEntityClasses(store).next().done,
    object(id: number): ReviewObject {
      return objects.get(id) ?? {
        expressId: id, ifcClass: provider.getEntityTypeName(id),
        GlobalId: provider.getEntityGlobalId(id), Name: provider.getEntityName(id),
      };
    },
  };
}

export type ReadinessInventory = Awaited<ReturnType<typeof inventory>>;
