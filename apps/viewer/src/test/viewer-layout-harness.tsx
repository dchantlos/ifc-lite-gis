/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Renders the whole `ViewerLayout` for component tests.
 *
 * `ViewerLayout` always mounts `CommandPalette` (needs a `<BimProvider>`
 * ancestor for `useSandbox()`), `HierarchyPanel` (needs a
 * `<SourceHostProvider>`) and `FlavorDialog` (calls `useExtensionHost()`
 * unconditionally), whatever their own open state. Those three seams used to
 * be copied into each layout test; this is them, once. The desktop layout's
 * `FlavorIndicator` reads IndexedDB on mount, which happy-dom lacks.
 */

import 'fake-indexeddb/auto';
import { afterEach } from 'node:test';
import type { BimContext } from '@ifc-lite/sdk';
import { createBimContext } from '@ifc-lite/sdk';
import { BimReactContext } from '@/sdk/BimProvider.js';
import { ExtensionHostContext } from '@/sdk/ExtensionHostProvider.js';
import { ExtensionHostService } from '@/services/extensions/host.js';
import { SourceHostProvider } from '@/services/sources/SourceHostProvider.js';
import { ViewerLayout } from '@/components/viewer/ViewerLayout.js';
import { cleanup, render } from './render.js';

class StubExtensionHost extends ExtensionHostService {
  constructor() {
    super({
      sdk: createBimContext({
        transport: {
          send: () => Promise.reject(new Error('SDK transport is not exercised by this test')),
          subscribe: () => () => {},
          close: () => {},
        },
      }),
    });
  }
}

// A model load arms the extension miner's idle timer even in a headless shell.
const hosts: StubExtensionHost[] = [];
afterEach(async () => {
  cleanup();
  await Promise.all(hosts.splice(0).map(host => host.dispose()));
});

export function renderViewerLayout(): HTMLElement {
  const host = new StubExtensionHost();
  hosts.push(host);
  return render(
    <BimReactContext.Provider value={{} as BimContext}>
      <ExtensionHostContext.Provider value={host}>
        <SourceHostProvider>
          <ViewerLayout />
        </SourceHostProvider>
      </ExtensionHostContext.Provider>
    </BimReactContext.Provider>,
  );
}
