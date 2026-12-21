import type { ReactNode } from 'react';
import {
  AlertTriangle, CalendarDays, ChevronDown, ClipboardList, Clock3, Eye, Hospital, ListChecks,
  MapPinCheck, Moon, Pencil, Sun, Wallet,
} from 'lucide-react';
import type { CoveragePeriodKind, Shift } from '@/types';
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

export function ShiftDoctorCard({ shift, name, span, warning, canSeeFinancial, children }: {
  shift: Shift; name: string; span: CoverageSpan; warning?: { warning: boolean; blocked: boolean };
  canSeeFinancial: boolean; children: ReactNode;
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
      <EmploymentBadge employment={shift.employmentType}/>
    </div>
    {warning?.warning && <p className={`flex items-center gap-1.5 text-xs font-medium ${warning.blocked ? 'text-danger' : 'text-warning'}`}>
      <AlertTriangle size={14} aria-hidden="true"/>Pendência documental
    </p>}
    {financial && <div className="nv-record-payment">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <strong className="text-base tabular-nums">{shift.paymentAmount == null ? 'Sem valor definido' : formatShiftMoney(Math.round(shift.paymentAmount * 100))}</strong>
        <PaymentLabel shift={shift}/>
      </div>
      <ShiftSettlement shifts={[shift]} doctor={name} history/>
    </div>}
    <div className="nv-record-actions">{children}</div>
  </article>;
}

const sectionIcons = {
  'Dados operacionais': ClipboardList,
  'Dados financeiros complementares': Wallet,
  'Check-in / Check-out': MapPinCheck,
  'Intervalos e aprovações': ListChecks,
};

export function ShiftRecordSection({ title, children, open, onToggle }: {
  title: keyof typeof sectionIcons; children: ReactNode; open?: boolean; onToggle?: (open: boolean) => void;
}) {
  const Icon = sectionIcons[title];
  return <details className="nv-disclosure" open={open}
    onToggle={onToggle ? event => onToggle(event.currentTarget.open) : undefined}>
    <summary><Icon size={17} aria-hidden="true"/>{title}<ChevronDown size={16} aria-hidden="true"/></summary>
    <div className="space-y-3 px-3 py-3 sm:px-4">{children}</div>
  </details>;
}
