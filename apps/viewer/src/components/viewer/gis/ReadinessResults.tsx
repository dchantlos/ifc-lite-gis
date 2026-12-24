/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, CircleHelp, Crosshair, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PlainButton } from '@/components/ui/plain-button';
import { DialogBody } from '@/components/ui/dialog';
import { useTranslation } from '@/i18n';
import { cn } from '@/lib/utils';
import { statuses, type Finding, type ReadinessReport, type Status } from './readiness-checks';

const tones = {
  blocker: { Icon: XCircle, ink: 'text-danger', fill: 'bg-danger-surface' },
  warning: { Icon: AlertTriangle, ink: 'text-warn', fill: 'bg-warn-surface' },
  unverified: { Icon: CircleHelp, ink: 'text-muted-foreground', fill: 'bg-muted' },
  pass: { Icon: CheckCircle2, ink: 'text-ok', fill: 'bg-ok-surface' },
};

interface Actions {
  locate: (expressId: number) => void;
  spatial: () => void;
}

function Details({ finding, locate, spatial }: Actions & { finding: Finding }) {
  const { t } = useTranslation();
  const { affected, owner, guidance, ifcRevision, scope, code } = finding;
  const [page, setPage] = useState(0);
  const size = 6;
  const first = page * size;
  return (
    <div className="space-y-2 border-t border-divider bg-muted/30 p-3 text-xs">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <span><strong>{t('readiness.owner')}</strong> · {owner}</span>
        <span><strong>{t('readiness.revision')}</strong> · {t(`readiness.change.${ifcRevision}`)}</span>
      </div>
      <p className="break-words leading-relaxed">{guidance}</p>
      {(scope === 'placement' || code === 'survey') && (
        <Button size="sm" variant="outline" onClick={spatial}>{t('spatial.title')}</Button>
      )}
      {affected.length > 0 && (
        <div className="border-t border-divider pt-2">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
            <h4 className="font-medium">{t('readiness.affected', { count: affected.length })}</h4>
            {affected.length > size && <div className="flex items-center gap-1">
              <Button size="segment" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
                {t('properties.landXmlSource.previous')}
              </Button>
              <span className="tabular-nums">{page + 1} / {Math.ceil(affected.length / size)}</span>
              <Button size="segment" variant="outline" disabled={first + size >= affected.length} onClick={() => setPage(page + 1)}>
                {t('properties.landXmlSource.next')}
              </Button>
            </div>}
          </div>
          {affected.slice(first, first + size).map(obj => (
            <div key={obj.expressId} className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-divider py-1">
              <div className="min-w-0 flex-1">
                <p className="truncate" title={obj.Name}>
                  <strong>{obj.ifcClass} #{obj.expressId}</strong>{obj.Name && ` · ${obj.Name}`}
                </p>
                {obj.evidence && <p className="mt-1 break-words text-muted-foreground">{obj.evidence}</p>}
              </div>
              {obj.GlobalId && <code className="max-w-full truncate text-2xs text-muted-foreground">{obj.GlobalId}</code>}
              <Button size="sm" variant="outline" className="h-7 px-2 text-xs" title={t('readiness.locateHint')} onClick={() => locate(obj.expressId)}>
                <Crosshair />{t('readiness.locate')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ReadinessResults({ report, ...actions }: Actions & { report: ReadinessReport }) {
  const { t, locale } = useTranslation();
  const { counts, decision, findings, source } = report;
  const [filter, setFilter] = useState<Status | 'all'>('all');
  const [expanded, setExpanded] = useState<string | null>(findings[0]?.code ?? null);
  const visible = filter === 'all' ? findings : findings.filter(row => row.status === filter);
  const tone = tones[counts.blocker ? 'blocker' : counts.warning ? 'warning' : 'unverified'];
  function show(status: Status | 'all') {
    const next = filter === status ? 'all' : status;
    setFilter(next);
    setExpanded(findings.find(row => next === 'all' || row.status === next)?.code ?? null);
  }
  return (
    <>
      <div className="space-y-3 border-b border-divider px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <output className={cn('flex items-center gap-2 text-sm font-semibold', tone.ink)}>
            <tone.Icon className="size-4" />{t(`readiness.decision.${decision}`)}
          </output>
          <time dateTime={report.checkedAt} className="text-2xs text-muted-foreground">
            {new Date(report.checkedAt).toLocaleString(locale)} · {t('properties.modelMetadata.parseTimeValue', { ms: report.durationMs })}
          </time>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" aria-pressed={filter === 'all'} className="h-9 aria-pressed:border-foreground"
            onClick={() => show('all')}>{t('common.all')} · {findings.length}</Button>
          {statuses.map(status => {
            const { Icon, ink, fill } = tones[status];
            return (
              <Button key={status} variant="ghost" size="sm" aria-pressed={filter === status} disabled={!counts[status]}
                className={cn('h-9 flex-auto gap-1.5 border border-transparent px-2 aria-pressed:border-current', ink, fill)}
                onClick={() => show(status)}>
                <Icon />{t(`readiness.status.${status}`)}<strong className="tabular-nums">{counts[status]}</strong>
              </Button>
            );
          })}
        </div>
      </div>
      <DialogBody key={filter} className="space-y-2 bg-muted/20 px-5 py-3 text-xs">
        {visible.map(row => {
          const { Icon, ink } = tones[row.status];
          const open = row.code === expanded;
          return (
            <article key={row.code} className="rounded-md border border-divider bg-background">
              <PlainButton row aria-expanded={open} onClick={() => setExpanded(open ? null : row.code)}
                className="flex items-start gap-2.5 px-3 py-2.5 hover:bg-active-surface-hover">
                <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', ink)} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <strong className="break-words">{row.title}</strong>
                    <span className={ink}>{t(`readiness.status.${row.status}`)}</span>
                    <span className="ml-auto text-2xs text-muted-foreground">{t(`readiness.scope.${row.scope}`)}</span>
                  </span>
                  <span className="mt-0.5 block break-words leading-relaxed text-muted-foreground">{row.evidence}</span>
                </span>
                <ChevronDown aria-hidden className={cn('mt-0.5 size-4 shrink-0', open && 'rotate-180')} />
              </PlainButton>
              {open && <Details finding={row} {...actions} />}
            </article>
          );
        })}
        <p className="break-all py-1 text-2xs text-muted-foreground">
          {t('spatial.identity')} · {source.contentId ?? t('spatial.unverified')}
          {source.revision && ` · ${t('spatial.revision')} ${source.revision}`}
        </p>
      </DialogBody>
    </>
  );
}
