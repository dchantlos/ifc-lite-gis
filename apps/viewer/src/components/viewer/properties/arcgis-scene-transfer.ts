/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { ArcgisPlacement, SceneElevationSource } from '@/lib/geo/arcgis-placement';
import { SCENE_VIEWER_PATH, viewerPath } from '@/route-path';

export interface ScenePayload {
  placement: ArcgisPlacement;
  glb: Blob;
  workspaceShift?: number;
  elevation?: SceneElevationSource & { lower: number; upper: number };
  inspectElevation?: boolean;
}

const READY = 'ifc-lite:scene-viewer-ready';
const PAYLOAD = 'ifc-lite:scene-payload';
type SceneMessage = { type: string; payload?: ScenePayload; error?: string };

export function sceneLaunch(base?: string) {
  const id = crypto.randomUUID();
  return { id, url: `${viewerPath(SCENE_VIEWER_PATH, base)}/#scene=${id}` };
}

// On Pages, the service worker can isolate one tab before the other, severing
// window.opener. Only the two tabs sharing this launch's fragment should connect.
function sceneChannel(id: string) {
  return new BroadcastChannel(`ifc-lite:scene:${id}`);
}

function waitFor(channel: BroadcastChannel, type: string, signal: AbortSignal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
  return new Promise<SceneMessage>((resolve, reject) => {
    deadline.throwIfAborted();
    const cancel = () => reject(deadline.reason);
    deadline.addEventListener('abort', cancel, { once: true });
    channel.onmessage = ({ data }: MessageEvent<SceneMessage>) => {
      if (data?.type !== type) return;
      deadline.removeEventListener('abort', cancel);
      channel.onmessage = null;
      resolve(data);
    };
  });
}

export async function sendScene(id: string, signal: AbortSignal, build: () => Promise<ScenePayload>) {
  const channel = sceneChannel(id);
  try {
    await waitFor(channel, READY, signal);
    const payload = await build();
    signal.throwIfAborted();
    channel.postMessage({ type: PAYLOAD, payload });
  } catch (error) {
    if (!signal.aborted) channel.postMessage({ type: PAYLOAD, error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    channel.close();
  }
}

export async function receiveScene(hash: string, signal: AbortSignal): Promise<ScenePayload | null> {
  const id = new URLSearchParams(hash.slice(1)).get('scene');
  if (!id) return null;
  const channel = sceneChannel(id);
  try {
    signal.throwIfAborted();
    channel.postMessage({ type: READY });
    const { payload, error } = await waitFor(channel, PAYLOAD, signal);
    if (!payload?.placement || !(payload.glb instanceof Blob)) throw new Error(error ?? 'Invalid ArcGIS scene payload.');
    return payload;
  } finally {
    channel.close();
  }
}
