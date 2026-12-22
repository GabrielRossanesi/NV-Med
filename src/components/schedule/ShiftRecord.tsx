import { useId, useState, type ReactNode } from 'react';
import Dialog from '../Dialog';
import Link from 'next/link';
import { ShiftDoctorPhone } from '../DoctorPhoneContact';
import { ShiftFinancialDetails } from './ShiftFinancialDetails';
import {
  AlertTriangle, CalendarDays, ClipboardList, LayoutGrid, Clock3, Eye, Hospital,
  MapPinCheck, History, Moon, Pencil, Sun, Wallet,
} from 'lucide-react';
import type { CoveragePeriodKind, Doctor, Shift } from '@/types';
import { coverageDuration, coverageMinutes, type CoverageSpan } from '@/lib/fractionalCoverage';
import { getDoctorInitial } from '@/lib/doctorName';
import { coveragePeriodLabel } from '@/lib/scheduling';
import { formatShiftMoney } from '@/lib/shiftPricing';
import UserAvatar from '../UserAvatar';
import EmploymentBadge from './EmploymentBadge';
import ShiftSettlement, { PaymentLabel } from './ShiftSettlement';

export function ShiftRecordHeader({ unit, sector, plan, kind, span, canEdit, onEdit }: {
  unit?: string; sector?: string; plan: Pick<Shift, 'date' | 'startTime' | 'endTime'>;
  kind: CoveragePeriodKind; span?: CoverageSpan; canEdit: boolean; onEdit: () => void;
}) {
  const Period = kind === 'day' ? Sun : Moon;
  const Action = canEdit ? Pencil : Eye;
  return <div className="nv-record-heading">
    <span className="hidden size-11 place-items-center rounded-xl bg-primary/10 text-primary sm:grid">
      <Hospital size={22} aria-hidden="true"/>
    </span>
    <div className="min-w-0">
      <h3 className="wrap-anywhere text-base font-semibold leading-tight tracking-tight sm:text-lg">{unit}</h3>
      {sector && <p className="mt-0.5 wrap-anywhere text-sm text-text-secondary">{sector}</p>}
    </div>
    <button type="button" className="nv-button-secondary" onClick={onEdit}>
      <Action size={15} aria-hidden="true"/>{canEdit ? 'Editar plantão' : 'Ver detalhes'}
    </button>
    <div className="nv-record-meta">
      <span data-period={kind}><Period size={14} aria-hidden="true"/>{coveragePeriodLabel(kind)}</span>
      <span><CalendarDays size={15} aria-hidden="true"/>{plan.date.split('-').reverse().join('/')}</span>
      <span><Clock3 size={15} aria-hidden="true"/>{plan.startTime}–{plan.endTime}
        {span && <strong>· {coverageDuration(coverageMinutes(span))}</strong>}
      </span>
    </div>
  </div>;
}

export function ShiftDoctorCard({ shift, name, span, warning, canSeeFinancial, contact, classification, children }: {
  shift: Shift; name: string; span: CoverageSpan; warning?: { warning: boolean; blocked: boolean };
  canSeeFinancial: boolean; contact?: boolean; classification?: ReactNode; children: ReactNode;
}) {
  const financial = canSeeFinancial && shift.employmentType === 'pj';
  return <article className="nv-shift-doctor nv-record-doctor">
    <div className="flex items-center gap-2.5">
      <UserAvatar className="nv-record-avatar size-10" name={name} initials={getDoctorInitial(name)}/>
      <div className="min-w-0 flex-1">
        <h4 className="wrap-anywhere text-sm font-semibold leading-snug sm:text-base">{name}</h4>
        <p className="mt-0.5 text-xs font-medium tabular-nums text-text-secondary">
          {shift.startTime}–{shift.endTime} · {coverageDuration(coverageMinutes(span))}
        </p>
      </div>
      {!classification && <EmploymentBadge employment={shift.employmentType}/>}
    </div>
    {classification}
    {warning?.warning && <p className={`flex items-center gap-1.5 text-xs font-medium ${warning.blocked ? 'text-danger' : 'text-warning'}`}>
      <AlertTriangle size={14} aria-hidden="true"/>Pendência documental
    </p>}
    {financial && <div className="nv-record-payment"><PaymentLabel shift={shift}/></div>}
    {contact && shift.doctorId && <ShiftDoctorPhone organization={shift.organizationId} doctor={shift.doctorId}/>}
    <div className="nv-record-actions">{children}</div>
  </article>;
}

export function ShiftWorkspace({ active, origin, onClose, onHistory, onAttendance, children }: {
  active: boolean; origin?: HTMLButtonElement | null; onClose(): void; onHistory?: () => void;
  onAttendance?: () => void; children: ReactNode;
}) {
  if (!active) return <>{children}</>;
  return <Dialog flow title="Ficha do plantão" dayOrigin={origin} size="xl" stackHeaderOnMobile onClose={onClose}
    headerActions={<div className="nv-record-tools">
      {onAttendance && <button type="button" onClick={onAttendance}><MapPinCheck size={16}/>Check-in / Check-out</button>}
      {onHistory && <button type="button" onClick={onHistory}><History size={16}/>Histórico</button>}
    </div>}>
    {children}
  </Dialog>;
}

export function ShiftRecordTabs({ children, financial, operational }: {
  children: ReactNode; financial?: ReactNode; operational: ReactNode;
}) {
  const [tab, select] = useState('overview');
  const id = useId();
  const tabs = [
    { key: 'overview', label: 'Visão geral', Icon: LayoutGrid, content: children },
    ...(financial ? [{ key: 'finance', label: 'Financeiro', Icon: Wallet, content: financial }] : []),
    { key: 'operations', label: 'Dados operacionais', Icon: ClipboardList, content: operational },
  ];
  const active = tabs.find(item => item.key === tab) || tabs[0];
  return <>
    <div className="nv-record-tabs" role="tablist" aria-label="Ficha do plantão">
      {tabs.map(({ key, label, Icon }, index) => <button type="button" key={key} role="tab"
        id={id + key} aria-selected={active.key === key} tabIndex={key === active.key ? 0 : -1}
        aria-controls={id + '-panel'} onClick={() => select(key)} onKeyDown={event => {
          const last = tabs.length - 1;
          const next = ({ ArrowLeft: index ? index - 1 : last, ArrowRight: index === last ? 0 : index + 1,
            Home: 0, End: last } as Record<string, number>)[event.key];
          if (next == null) return;
          event.preventDefault();
          select(tabs[next].key);
          document.getElementById(id + tabs[next].key)?.focus();
        }}><Icon size={16} aria-hidden="true"/>{label}</button>)}
    </div>
    <div key={active.key} className="nv-record-page" role="tabpanel" tabIndex={0} aria-labelledby={id + active.key} id={id + '-panel'}>
      {active.content}
    </div>
  </>;
}

export function ShiftRecordFinance({ roster, doctors }: { roster: Shift[]; doctors: Doctor[] }) {
  const payable = roster.filter(item => item.doctorId && item.employmentType === 'pj' && item.status !== 'cancelled');
  if (!payable.length) return <p className="py-4 text-sm text-text-secondary">Nenhum trecho com repasse PJ neste plantão.</p>;
  const total = payable.every(item => item.paymentAmount != null)
    ? payable.reduce((sum, item) => sum + Math.round(item.paymentAmount! * 100), 0) : null;
  return <section aria-label="Repasses por trecho">
    <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2">
      <h3 className="font-semibold">Total previsto em repasses PJ</h3>
      <strong className="text-lg tabular-nums">{total == null ? 'Valor a definir' : formatShiftMoney(total)}</strong>
    </div>
    <div className="divide-y divide-border">{payable.map(item => {
      const name = doctors.find(value => value.id === item.doctorId)?.name || 'Médico escalado';
      return <article key={item.id} className="space-y-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="wrap-anywhere font-semibold">{name} <span className="text-sm font-medium text-text-secondary">· {item.startTime}–{item.endTime}</span></h4>
          <Link className="inline-flex min-h-11 items-center text-xs font-semibold text-primary hover:underline" href={'/financeiro?' + new URLSearchParams({ period: 'all', shiftId: item.id })}>Ver histórico e ajustes</Link>
        </div>
        <ShiftFinancialDetails shift={item} record/>
        <ShiftSettlement shifts={[item]} doctor={name} history record/>
      </article>;
    })}</div>
  </section>;
}
