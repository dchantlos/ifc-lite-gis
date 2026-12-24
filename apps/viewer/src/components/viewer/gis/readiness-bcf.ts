/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { createBCFProject, createBCFTopic, writeBCF } from '@ifc-lite/bcf';
import { resolve as t } from '@/i18n/registry';
import type { ReadinessReport } from './readiness-checks';

/** A review handoff, not a write into the user's active BCF project or a remote issue tracker. */
export async function readinessBcf(report: ReadinessReport, author: string) {
  const project = createBCFProject({ name: `${report.source.name} · ${report.targetName}` });
  for (const row of report.findings) {
    if (row.status !== 'blocker' && row.status !== 'warning') continue;
    const sample = row.affected.slice(0, 10);
    const topic = createBCFTopic({
      author, title: `${row.title} · ${report.targetName}`,
      priority: row.status === 'blocker' ? 'High' : 'Normal',
      labels: ['GIS', report.target, row.status, row.scope],
      description: [
        `${report.source.name} · ${report.schema} · ${report.checkedAt}`,
        report.source.revision, report.source.contentId, report.source.edited ? t('spatial.edited') : '',
        row.evidence, row.guidance, `${t('readiness.owner')}: ${row.owner}`,
        `${t('readiness.revision')}: ${t(`readiness.change.${row.ifcRevision}`)}`,
        row.affected.length ? t('readiness.affected', { count: row.affected.length }) : '',
        ...sample.map(obj => [`${obj.ifcClass} #${obj.expressId}`, obj.Name, obj.GlobalId, obj.evidence].filter(Boolean).join(' · ')),
        row.affected.length > sample.length ? t('readiness.more') : '',
      ].filter(Boolean).join('\n'),
    });
    project.topics.set(topic.guid, topic);
  }
  return writeBCF(project);
}
