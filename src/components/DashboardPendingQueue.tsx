'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { coverageClock, coverageLocalDate } from '@/lib/coverageDraft';
import { urgentDashboardItems, urgentVacancyWindow } from '@/lib/dashboardPending';
import { doctorDocumentHref, documentStatusLabels } from '@/lib/documentCompliance';
import type { Sector, Unit } from '@/types';

type QueueItem = ReturnType<typeof urgentDashboardItems>[number];
const shortDate = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

function allocationLabel({ start, end, timeZone }: QueueItem['shift']) {
  const first = coverageLocalDate(start, timeZone);
  const last = coverageLocalDate(end, timeZone);
  const endDay = first === last ? '' : `${shortDate(last)} às `;
  return `${shortDate(first)} · ${coverageClock(start, timeZone)} – ${endDay}${coverageClock(end, timeZone)}`;
}

function shiftSheetHref({ date, id, unitId, sectorId }: QueueItem['shift']) {
  return '/escala?' + new URLSearchParams({ date, shiftId: id, unitId, ficha: '1', ...(sectorId && { sectorId }) });
}

function allocationPlace(shift: QueueItem['shift'], units: ReadonlyMap<string, Unit>, sectors: ReadonlyMap<string, Sector>) {
  return [units.get(shift.unitId)?.name, sectors.get(shift.sectorId || '')?.name].filter(Boolean).join(' · ');
}

export default function DashboardPendingQueue({ items, now, units, sectors, loading, error, documentsUnavailable }: {
  items: QueueItem[];
  now: number;
  units: ReadonlyMap<string, Unit>;
  sectors: ReadonlyMap<string, Sector>;
  loading: boolean;
  error?: string;
  documentsUnavailable: boolean;
}) {
  const listId = useId();
  const [showAll, setShowAll] = useState(false);
  const previewSize = 5;
  const visible = showAll ? items : items.slice(0, previewSize);

  return <div className="mt-3">
    {loading && <p role="status" className="mb-2 text-sm text-text-muted">Consultando pendências ligadas à escala…</p>}
    {error && <p role="status" className="mb-2 text-sm text-text-secondary">{error}</p>}
    {!loading && !error && !documentsUnavailable && !items.length && <p className="rounded-lg bg-surface-muted/55 p-3 text-sm text-text-muted">Nenhuma pendência urgente ligada à escala.</p>}
    {items.length > 0 && <ol id={listId} aria-label="Pendências ligadas à escala por urgência" className="divide-y divide-border rounded-xl border border-border">
      {visible.map(item => {
        const { shift } = item;
        const place = allocationPlace(shift, units, sectors);
        const schedule = allocationLabel(shift);
        const sheet = shiftSheetHref(shift);
        if (item.kind === 'vacancy') return <li key={`vacancy/${item.key}`}>
          <Link href={sheet} className="grid min-h-11 gap-x-4 gap-y-1 rounded-lg border-s-4 border-danger px-3 py-2.5 hover:bg-state-hover sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-4">
            <div className="min-w-0">
              <p className="font-semibold text-danger">Vaga nas próximas 24h</p>
              <p className="wrap-anywhere text-xs text-text-secondary">{place && `${place} · `}{schedule}</p>
            </div>
            <span className="inline-flex items-center gap-1 text-sm font-semibold text-primary">Abrir ficha da vaga <ArrowUpRight size={15} aria-hidden="true" /></span>
          </Link>
        </li>;

        const { document, relatedShifts } = item;
        const reason = document.status === 'expires_before_end' ? 'Validade insuficiente até o fim do plantão'
          : document.status === 'validity_missing' ? 'Validade obrigatória pendente' : documentStatusLabels[document.status];
        const soon = shift.start <= now + urgentVacancyWindow;
        const tone = soon && document.critical ? 'border-danger text-danger' : 'border-warning text-warning';
        const timing = shift.start <= now ? 'Em horário de plantão' : soon ? 'Plantão nas próximas 24h' : 'Plantão escalado';
        return <li key={`document/${item.key}`} className={`grid gap-x-4 rounded-lg border-s-4 px-3 pb-1 pt-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-4 ${tone}`}>
          <div className="min-w-0 text-sm">
            <p className="wrap-anywhere font-semibold">{document.name} <span className="font-normal">· {reason}</span></p>
            <p className="wrap-anywhere text-xs text-text-secondary">{document.doctorName} · {timing} · {place && `${place} · `}{schedule}</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4">
            <Link href={doctorDocumentHref(document.doctorId, document.documentId)} className="inline-flex min-h-11 items-center gap-1 rounded-sm text-sm font-semibold text-primary hover:underline">
              {document.documentId ? 'Abrir documento' : 'Abrir pasta'} <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
            <Link href={sheet} className="inline-flex min-h-11 items-center gap-1 rounded-sm text-sm font-semibold text-primary hover:underline">
              Abrir plantão <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </div>
          {relatedShifts.length > 0 && <details className="text-text-secondary sm:col-span-2">
            <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-medium">{relatedShifts.length === 1 ? 'Mais 1 plantão afetado' : `Mais ${relatedShifts.length} plantões afetados`}</summary>
            <ul className="divide-y divide-border border-t border-border">
              {relatedShifts.map(related => <li key={related.id}>
                <Link href={shiftSheetHref(related)} className="inline-flex min-h-11 items-center gap-1 rounded-sm text-sm font-semibold text-primary hover:underline">
                  <span className="wrap-anywhere">{[allocationPlace(related, units, sectors), allocationLabel(related)].filter(Boolean).join(' · ')}</span>
                  <ArrowUpRight size={14} aria-hidden="true" className="shrink-0" />
                </Link>
              </li>)}
            </ul>
          </details>}
        </li>;
      })}
    </ol>}
    {items.length > previewSize && <button type="button" aria-expanded={showAll} aria-controls={listId}
      className="nv-button-secondary mt-3" onClick={() => setShowAll(value => !value)}>{showAll ? 'Mostrar menos' : `Ver todas as pendências da escala (${items.length})`}</button>}
  </div>;
}
