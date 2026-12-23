/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Applying and undoing a workspace layout preset (#6926).
 *
 * Applying is always an explicit user action. Before the first preset is
 * applied, the user's own layout (rail order / hidden set / mode / width,
 * docked pane, split and its ratio, Assistant placement) is captured and
 * persisted, so "Restore my layout" brings it back exactly, also after a
 * reload. Applying a preset again keeps that original capture. The one
 * "Reset layout" (`layoutReset.ts`) discards the capture, since it replaces
 * the user's layout with the shipped default anyway.
 */

import { create } from 'zustand';
import { LAYOUT_PRESET_STORAGE_KEY as STORAGE_KEY, layoutPresetResetEpoch, subscribeLayoutPresetReset } from './layout-preset-reset';
import { getViewerStoreApi } from './index.js';
import type { SidebarLayoutSnapshot } from './slices/sidebarSlice.js';
import { getLayoutPreset, planLayoutPreset, type LayoutPresetId, type LayoutPresetPlan, type WorkspaceLayoutState } from '@/lib/panels/layout-presets';
import { isWorkspacePanelId, migratePanelId, type WorkspacePanelId } from '@/lib/panels/registry';
import { activeBottomPanel, isBottomPanel, isBottomPanelDocked, type BottomPanelId } from '@/lib/panels/bottom-panels';
import { isPanelOffered } from '@/lib/panels/availability';
import { isFeatureEnabled } from '@/lib/features';
import { isAssistantPlacement, setAssistantPlacement, useAssistantPlacement, watchSplitRestore, type AssistantPlacement } from '@/lib/assistant/placement';
import { closePanelWindow } from '@/services/panel-windows';

type ViewerStoreApi = ReturnType<typeof getViewerStoreApi>;

/** The user's layout as a preset could change it. */
export interface WorkspaceLayoutSnapshot {
  sidebar: SidebarLayoutSnapshot;
  primary: WorkspacePanelId;
  secondary: WorkspacePanelId | null;
  splitRatio: number;
  assistantPlacement: AssistantPlacement;
  assistantDisplacedSecondary?: WorkspacePanelId | null;
}

interface PresetRecord {
  version: 1;
  active: LayoutPresetId;
  previous: WorkspaceLayoutSnapshot;
  /** BIM returns to the live layout, even when it was a customized preset. */
  bim?: { active: Exclude<LayoutPresetId, 'gis'>; layout: WorkspaceLayoutSnapshot };
  docks?: { leftCollapsed: boolean; bottom: BottomPanelId | null };
}

function panelId(value: unknown): WorkspacePanelId | null {
  return typeof value === 'string' ? migratePanelId(value) ?? null : null;
}

function decodeSnapshot(value: unknown): WorkspaceLayoutSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const previous = value as Record<string, unknown>;
  const primary = panelId(previous.primary);
  const secondary = previous.secondary === null ? null : panelId(previous.secondary);
  if (!primary || (previous.secondary !== null && !secondary) || !previous.sidebar || typeof previous.sidebar !== 'object'
    || typeof previous.splitRatio !== 'number' || !isAssistantPlacement(previous.assistantPlacement)) return null;
  return {
    // The sidebar blob goes through `applySidebarLayout`, which normalises any stale or foreign shape.
    sidebar: previous.sidebar as SidebarLayoutSnapshot, primary, secondary, splitRatio: previous.splitRatio,
    assistantPlacement: previous.assistantPlacement,
    assistantDisplacedSecondary: panelId(previous.assistantDisplacedSecondary),
  };
}

function decodeRecord(value: unknown): PresetRecord | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const active = typeof record.active === 'string' && getLayoutPreset(record.active)?.id;
  const previous = decodeSnapshot(record.previous);
  if (record.version !== 1 || !active || !previous) return null;
  const result: PresetRecord = { version: 1, active, previous };
  if (active !== 'gis') return result;
  const bim = record.bim as Record<string, unknown> | undefined;
  const layout = decodeSnapshot(bim?.layout);
  const preset = typeof bim?.active === 'string' && getLayoutPreset(bim.active)?.id;
  if (layout && preset && preset !== 'gis') result.bim = { active: preset, layout };
  const docks = record.docks as Record<string, unknown> | undefined;
  if (typeof docks?.leftCollapsed === 'boolean' && (docks.bottom === null || (typeof docks.bottom === 'string' && isBottomPanel(docks.bottom)))) {
    result.docks = { leftCollapsed: docks.leftCollapsed, bottom: docks.bottom };
  }
  return result;
}

function loadRecord(): PresetRecord | null {
  if (typeof window === 'undefined' || layoutPresetResetEpoch() > 0) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? decodeRecord(JSON.parse(raw)) : null;
  } catch (error) {
    console.warn('[layout-preset] ignoring unreadable preset record:', error);
    return null;
  }
}

function persistRecord(record: PresetRecord | null): void {
  try {
    if (record) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    console.warn('[layout-preset] failed to persist preset record:', error);
  }
}

export const useLayoutPreset = create<{ record: PresetRecord | null }>(() => ({ record: loadRecord() }));
subscribeLayoutPresetReset(() => useLayoutPreset.setState({ record: null }));

function setRecord(record: PresetRecord | null): void {
  persistRecord(record);
  useLayoutPreset.setState({ record });
}

function detachedIds(state: ReturnType<ViewerStoreApi['getState']>): Set<WorkspacePanelId> {
  return new Set<WorkspacePanelId>([...state.floatingPanels.map((panel) => panel.id), ...state.poppedOutIds]);
}

export function captureWorkspaceLayout(store: ViewerStoreApi = getViewerStoreApi()): WorkspaceLayoutSnapshot {
  const state = store.getState();
  return {
    sidebar: state.serializeSidebarLayout(),
    primary: state.sidebarActivePanel,
    secondary: state.sidebarSecondaryPanel,
    splitRatio: state.sidebarSplitRatio,
    assistantPlacement: useAssistantPlacement.getState().placement,
    assistantDisplacedSecondary: useAssistantPlacement.getState().displacedSecondary,
  };
}

function currentState(store: ViewerStoreApi): WorkspaceLayoutState {
  const state = store.getState();
  return {
    order: state.sidebarOrder,
    hiddenIds: state.sidebarHiddenIds,
    pinnedIds: state.sidebarPinnedIds,
    expanded: state.sidebarMode === 'expanded',
    primary: state.sidebarActivePanel,
    secondary: state.sidebarSecondaryPanel,
    detached: detachedIds(state),
    assistantPlacement: useAssistantPlacement.getState().placement,
  };
}

/** What applying would change. Reads only; the preview never touches the layout. */
export function previewLayoutPreset(id: LayoutPresetId, store: ViewerStoreApi = getViewerStoreApi()): LayoutPresetPlan {
  const preset = getLayoutPreset(id);
  if (!preset) throw new Error(`Unknown layout preset ${id}`);
  return planLayoutPreset(currentState(store), preset);
}

export function applyLayoutPreset(id: LayoutPresetId, store: ViewerStoreApi = getViewerStoreApi()): LayoutPresetPlan {
  const plan = previewLayoutPreset(id, store);
  const current = useLayoutPreset.getState().record;
  const record: PresetRecord = { version: 1, active: id, previous: current?.previous ?? captureWorkspaceLayout(store) };
  const state = store.getState();
  if (id === 'gis') {
    record.bim = current && current.active !== 'gis'
      ? { active: current.active, layout: captureWorkspaceLayout(store) } : current?.bim;
    const bottom = activeBottomPanel(state);
    record.docks = current?.docks ?? {
      leftCollapsed: state.leftPanelCollapsed,
      bottom: bottom && isBottomPanelDocked(state, bottom) ? bottom : null,
    };
  }
  state.applySidebarLayout(
    { ...state.serializeSidebarLayout(), mode: 'expanded', order: plan.order, hiddenIds: plan.hiddenIds, pinnedIds: plan.pinnedIds },
    { backup: false },
  );
  if (plan.primary) {
    state.showWorkspacePanel(plan.primary, 'programmatic');
    if (plan.secondary) {
      closePanelWindow(plan.secondary);
      store.getState().setSidebarSecondaryPanel(plan.secondary);
    } else {
      store.getState().setSidebarSecondaryPanel(null);
    }
  }
  if (id !== 'gis' && isFeatureEnabled('ai.assistant')) setAssistantPlacement(plan.assistantPlacement);
  setRecord(record);
  return plan;
}

/** Put back the layout captured before the first preset was applied. */
export function restoreLayoutBeforePreset(store: ViewerStoreApi = getViewerStoreApi()): boolean {
  const record = useLayoutPreset.getState().record;
  if (!record) return false;
  restoreLayout(store, record.previous, record.docks);
  setRecord(null);
  return true;
}

export function restoreBimWorkspace(store: ViewerStoreApi = getViewerStoreApi()): void {
  const record = useLayoutPreset.getState().record;
  if (record?.active !== 'gis') return;
  restoreLayout(store, record.bim?.layout ?? record.previous, record.docks);
  setRecord(record.bim ? { version: 1, active: record.bim.active, previous: record.previous } : null);
}

function restoreLayout(store: ViewerStoreApi, previous: WorkspaceLayoutSnapshot, docks?: PresetRecord['docks']): void {
  const state = store.getState();
  const detached = detachedIds(state);
  const secondary = previous.secondary && isWorkspacePanelId(previous.secondary) && !detached.has(previous.secondary) ? previous.secondary : null;
  // Persist the sidebar layout first so write rejection throws atomically before changing splits/panels.
  state.applySidebarLayout(previous.sidebar, { backup: false });
  if (docks) {
    state.setLeftPanelCollapsed(docks.leftCollapsed);
    const current = activeBottomPanel(state);
    const target = docks.bottom && !detached.has(docks.bottom) && isPanelOffered(docks.bottom) ? docks.bottom : null;
    if (target && target !== current) state.showWorkspacePanel(target, 'programmatic');
    else if (!target && current && isBottomPanelDocked(state, current)) state.toggleBottomPanel(current, 'programmatic');
  }
  if (!detached.has(previous.primary)) state.showWorkspacePanel(previous.primary, 'programmatic');
  if (secondary === 'assistant') watchSplitRestore(store);
  store.getState().setSidebarSecondaryPanel(secondary);
  store.getState().setSidebarSplitRatio(previous.splitRatio);
  if (store.getState().sidebarMode !== previous.sidebar.mode) {
    store.getState().setSidebarMode(previous.sidebar.mode);
  }
  if (isFeatureEnabled('ai.assistant')) {
    setAssistantPlacement(previous.assistantPlacement);
    useAssistantPlacement.setState({ displacedSecondary: previous.assistantDisplacedSecondary ?? null });
  }
}
