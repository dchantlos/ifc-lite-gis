/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

export const HANDOFF_PATH = '/open-artifact';
export const HANDOFF_CALLBACK = '/open-artifact/callback';

export const SCENE_VIEWER_PATH = '/scene-viewer';

export function viewerPath(path: string, base = import.meta.env?.BASE_URL ?? '/'): string {
  return base.replace(/\/$/, '') + path;
}

export function normalizeRoutePath(pathname: string, base = import.meta.env?.BASE_URL ?? '/'): string {
  const prefix = base.replace(/\/$/, '');
  const route = pathname === prefix ? '/' : pathname.startsWith(`${prefix}/`) ? pathname.slice(prefix.length) : pathname;
  return route.length > 1 && route.endsWith('/') ? route.slice(0, -1) : route;
}
