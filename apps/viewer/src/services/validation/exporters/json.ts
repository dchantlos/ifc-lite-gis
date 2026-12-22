/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { ValidationReport } from '../types';
import { downloadFile } from '@/lib/export/download';

export function exportValidationJson(report: ValidationReport, fileName = 'validation-report.json'): void {
  downloadFile(JSON.stringify(report, null, 2), fileName, 'application/json');
}
