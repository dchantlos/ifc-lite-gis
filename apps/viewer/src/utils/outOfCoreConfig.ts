/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { GeometryProcessor } from '@ifc-lite/geometry';
import { readPerfFlag } from '../lib/perf/flags.js';
import { recordAppliedPerfFlag } from '../lib/perf/flags-applied.js';
import { isPerfFlagOn } from './hugeGeometryConfig.js';

/** Only opt in explicitly. Otherwise the pool handles its own source-specific defaults and opt-outs. */
export function resolveOutOfCoreSetting(): true | undefined {
  return isPerfFlagOn(readPerfFlag('outOfCore')) ? true : undefined;
}

/** Record what the current primary load actually ran, never a federated add or a superseded load. */
export function configureOutOfCore(
  processor: Pick<GeometryProcessor, 'outOfCore' | 'onOutOfCoreDecision'>,
  { primary, isCurrent }: { primary: boolean; isCurrent: () => boolean },
): void {
  processor.outOfCore = resolveOutOfCoreSetting();
  processor.onOutOfCoreDecision = primary ? (ran) => { if (isCurrent()) recordAppliedPerfFlag('outOfCore', ran); } : undefined;
}

/** A primary load starts from the default arm until its pool reports. */
export function resetOutOfCoreArm(): void {
  recordAppliedPerfFlag('outOfCore', false);
}
