import { useId, useState, type ReactNode } from 'react';
import {
  AlertTriangle, ArrowRightToLine, Building2, Check, ChevronDown, ChevronRight, Copy,
  FileWarning, History, Moon, Plus, Sun, Trash2, UserRoundPlus,
} from 'lucide-react';
import { coverageGroups, summarizeRegisteredCoverage } from '@/lib/fractionalCoverage';
import type { MasterShiftContext } from '@/lib/masterSchedule';
import { isCriticalCoverage, scheduleVacancy } from '@/lib/scheduleCalendar';
import type { ScheduleFilterContext } from '@/lib/scheduleFiltering';
import { coveragePeriodLabel, localDate, type CoveragePeriodSummary } from '@/lib/scheduling';
import type { CoveragePeriodKind, Doctor, Sector, Shift, Unit } from '@/types';
import AsyncButton from '../AsyncButton';
import UserAvatar from '../UserAvatar';
import AssignmentStatus from './AssignmentStatus';
import EmploymentBadge from './EmploymentBadge';
import MasterShiftOrigin from './MasterShiftOrigin';

interface Controls extends ScheduleFilterContext {
  doctorById: Map<string, Doctor>;
  canSeeFinancial: boolean;
  canEditSchedule: boolean;
  canCreateSchedule: boolean;
  canDeleteSchedule: boolean;
  copying: string;
  copy: (sector: Sector, sourceDay: string, targetDay: string, kind: CoveragePeriodKind) => Promise<void>;
  create: (sector: Sector, day: string, kind: CoveragePeriodKind, count?: number) => void;
  edit: (shift: Shift) => void;
  onDeleteShift: (shift: Shift) => void;
  onDeleteTurn: (sector: Sector, day: string, kind: CoveragePeriodKind) => void;
}

type Group = { sector: Sector; periods: { source: CoveragePeriodSummary; visible: CoveragePeriodSummary }[] };
type TurnProps = {
  day: string; sector: Sector; period: CoveragePeriodSummary; controls: Controls; filtered: boolean;
};

function offsetDay(day: string, amount: number) {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() + amount);
  return localDate(date);
}

// Keep the official position count. Only the bar credits the covered portion
// of an incomplete post, with each position weighted equally across turns.
function coverage(period: CoveragePeriodSummary) {
  const { filled, required, deficit, items } = period;
  const fractional = items.some(item => item.coveragePost);
  let covered = required - deficit;
  if (fractional && deficit) {
    // Extra vacancies cannot be covered by excess staff on regular posts.
    let regular = 0;
    let extra = 0;
    let extraCapacity = 0;
    for (const group of coverageGroups(items).values()) {
      const { coveragePost: post, coverageMode, doctorId } = group[0];
      const capacity = post?.capacity ?? 1;
      let occupied = doctorId ? 1 : 0;
      if (post) {
        const { coveredMinutes, plannedMinutes } = summarizeRegisteredCoverage(group);
        occupied = plannedMinutes ? capacity * coveredMinutes / plannedMinutes : 0;
      }
      if (coverageMode === 'adhoc') {
        extraCapacity += capacity;
        extra += occupied;
      } else regular += occupied;
    }
    covered = Math.min(required - extraCapacity, regular) + extra;
  }
  return { filled, required, fractional, covered };
}

function Coverage({ totals, daily = false }: { totals: ReturnType<typeof coverage>; daily?: boolean }) {
  const { required, filled, covered, fractional } = totals;
  const complete = required > 0 && covered >= required;
  const label = !required ? 'Sem postos previstos' : complete ? 'Cobertura completa'
    : covered ? 'Cobertura parcial' : 'Sem cobertura';
  const unit = fractional ? 'posições integralmente cobertas' : 'postos ocupados';
  const ratio = required ? covered / required : 0;
  const percentage = ratio.toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
  const count = `${filled}/${required} ${unit}`;
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      {daily && <h3 className="text-sm font-semibold">Cobertura total do dia</h3>}
      <p className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-text-secondary">
        <strong className={`font-semibold tabular-nums text-text-primary ${daily ? 'text-xl' : 'text-sm'}`}>{filled}/{required}</strong>{unit}
      </p>
      <p className={`flex items-center gap-1 text-xs font-medium ${!required ? 'text-text-muted' : complete ? 'text-success' : 'text-danger'}`}>
        {complete && <Check size={15} aria-hidden="true"/>}{label}
        {fractional && covered > 0 && !complete && ` · ${percentage}`}
      </p>
    </div>
    {required > 0 && <div role="meter" aria-label={daily ? `Cobertura total do dia: ${count}` : `Cobertura do turno: ${count}`}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={ratio * 100} aria-valuetext={`${percentage} · ${count}`}
      className={`overflow-hidden rounded-full bg-danger ${daily ? 'h-2' : 'h-1.5'}`}>
      <div className="h-full bg-success" style={{ width: `${ratio * 100}%` }}/>
    </div>}
    {daily && fractional && covered > filled && <p className="text-xs text-text-secondary">
      A barra inclui as horas cobertas dos postos fracionados.
    </p>}
  </div>;
}

function Disclosure({ children, history = false }: { children: ReactNode; history?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <div className={history ? 'border-t border-border pt-1' : 'ml-[3.3rem]'}>
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
      className={`flex items-center gap-2 rounded-lg text-left font-medium text-text-secondary hover:bg-state-hover hover:text-text-primary max-sm:min-h-11 ${history ? 'min-h-11 w-full px-2 text-sm' : 'min-h-8 px-1 text-xs'}`}>
      {history && <History size={16} aria-hidden="true" className="shrink-0"/>}
      {history ? 'Histórico administrativo dos plantões' : 'Detalhes administrativos'}
      <ChevronDown aria-hidden="true" size={15} className={`ml-auto shrink-0 motion-safe:transition-transform ${open ? 'rotate-180' : ''}`}/>
    </button>
    <div id={id} inert={!open} className={`grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200 ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  </div>;
}

function shiftIdentity(shift: Shift, controls: Controls) {
  if (!shift.doctorId) return scheduleVacancy(shift, controls);
  return { available: false, label: controls.doctorById.get(shift.doctorId)?.name || 'Médico não encontrado' };
}

function ShiftRow({ shift, sector, controls }: Pick<TurnProps, 'sector' | 'controls'> & { shift: Shift }) {
  const { doctorById, warnings, conflicts, canSeeFinancial, canDeleteSchedule, canEditSchedule, edit, onDeleteShift } = controls;
  const doctor = doctorById.get(shift.doctorId || '');
  const warning = doctor && warnings.get(doctor.id);
  const vacant = !shift.doctorId;
  const { available, label } = shiftIdentity(shift, controls);
  const specialty = shift.specialty || sector.primarySpecialty || sector.specialties[0];
  const adhoc = shift.coverageMode === 'adhoc';
  const payment = canSeeFinancial && shift.employmentType === 'pj' && Number(shift.paymentAmount) > 0;
  const showDetails = !vacant && (shift.notes || (adhoc && shift.coverageReason));
  return <li className={`py-1.5 ${available ? 'bg-danger/[0.045]' : ''}`}>
    <div className="flex items-center px-1">
      <button type="button" onClick={() => edit(shift)}
        className="flex min-w-0 flex-1 items-start gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-state-hover">
        {vacant
          ? <span className={`grid size-8 shrink-0 place-items-center rounded-full border border-dashed ${available ? 'border-danger/50 text-danger' : 'border-border-strong text-text-muted'}`}>
              <UserRoundPlus size={16} aria-hidden="true"/>
            </span>
          : <UserAvatar name={doctor?.name || 'Médico'} className="size-8"/>}
        <span className="min-w-0 flex-1 space-y-1.5">
          <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
            <span className={`text-sm font-semibold ${available ? 'text-danger' : vacant ? 'text-text-secondary' : ''}`}>
              {label}
            </span>
            <span className="whitespace-nowrap text-xs font-medium tabular-nums">{shift.startTime}–{shift.endTime}</span>
          </span>
          <span className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-secondary ${shift.employmentType === 'clt' ? '[&>.nv-badge]:text-text-primary' : ''}`}>
            <EmploymentBadge employment={shift.employmentType} provisional={vacant}/>
            {specialty || (available ? 'Disponível para preenchimento' : 'Sem especialidade')}
            {adhoc && !vacant && <span className="font-medium text-primary">Avulso</span>}
            {!vacant && payment && <span className="tabular-nums">{Number(shift.paymentAmount).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>}
          </span>
          {vacant ? <span className="flex items-center gap-1 text-xs font-semibold text-primary">
            {available ? canEditSchedule ? 'Preencher' : 'Ver vaga' : canEditSchedule ? 'Editar posto' : 'Ver posto'}<ChevronRight size={13} aria-hidden="true"/>
          </span> : <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium">
            <AssignmentStatus status={shift.status}/>
            {shift.exchangeRequested && <span className="text-warning">Troca solicitada</span>}
            {warning?.warning && <span className={`flex items-center gap-1 ${warning.blocked ? 'text-danger' : 'text-warning'}`}>
              <FileWarning size={14} aria-hidden="true" className="shrink-0"/>{warning.blocked ? 'Impedimento documental' : 'Pendência documental'}
            </span>}
            {conflicts.has(shift.id) && <span className="text-danger">Conflito de horário</span>}
          </span>}
        </span>
      </button>
      {canDeleteSchedule && !shift.coveragePost && <button type="button" onClick={() => void onDeleteShift(shift)}
        aria-label={vacant ? `Excluir ${label.toLocaleLowerCase('pt-BR')}` : `Excluir plantão de ${doctor?.name || 'médico'}`}
        className="grid size-11 shrink-0 place-items-center rounded-lg text-text-muted hover:bg-danger/5 hover:text-danger">
        <Trash2 size={15} aria-hidden="true"/>
      </button>}
    </div>
    {showDetails && <Disclosure>
      <div className="space-y-2 whitespace-pre-wrap px-1 pt-1 pr-4 pb-3 text-xs leading-5 text-text-secondary">
        {adhoc && shift.coverageReason && <p>Avulso · {shift.coverageReason}</p>}
        {shift.notes && <p>{shift.notes}</p>}
      </div>
    </Disclosure>}
  </li>;
}

function TurnActions({ day, sector, period, controls, filtered }: TurnProps) {
  const { canCreateSchedule, canEditSchedule, canDeleteSchedule, copying, copy, create, edit, onDeleteTurn } = controls;
  const { kind } = period.period;
  const tomorrow = offsetDay(day, 1);
  const deletable = period.items.filter(item => !item.coveragePost).length;
  const firstPost = period.vacancies.find(item => scheduleVacancy(item, controls).available) || period.vacancies[0];
  const secondary = 'nv-button-secondary min-h-10 px-2 py-2 text-xs max-sm:min-h-11';
  return <footer className="mt-auto grid gap-2 rounded-b-xl border-t border-border bg-surface-muted/20 p-3 @min-[43rem]:grid-cols-2">
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={!canCreateSchedule} onClick={() => create(sector, day, kind)}
        className={`${secondary} flex-auto`}><Plus size={15} aria-hidden="true"/>Novo posto</button>
      {canEditSchedule && firstPost && <button type="button" onClick={() => edit(firstPost)}
        className="nv-button min-h-10 flex-auto px-2 py-2 text-xs max-sm:min-h-11"><UserRoundPlus size={15} aria-hidden="true"/>{scheduleVacancy(firstPost, controls).available ? 'Preencher vaga' : 'Editar posto'}</button>}
    </div>
    <div className="grid grid-cols-2 gap-2">
      <AsyncButton type="button" busy={copying === `${sector.id}/${kind}/${day}`} pendingLabel="Copiando…"
        disabled={!canCreateSchedule || Boolean(copying)} onClick={() => void copy(sector, offsetDay(day, -1), day, kind)}
        className={secondary}><Copy className="shrink-0" size={14} aria-hidden="true"/>Copiar dia anterior</AsyncButton>
      <AsyncButton type="button" busy={copying === `${sector.id}/${kind}/${tomorrow}`} pendingLabel="Copiando…"
        disabled={!canCreateSchedule || Boolean(copying)} onClick={() => void copy(sector, day, tomorrow, kind)}
        className={secondary}><ArrowRightToLine className="shrink-0" size={14} aria-hidden="true"/>Duplicar para amanhã</AsyncButton>
    </div>
    {canDeleteSchedule && !filtered && deletable > 0 && <button type="button" onClick={() => onDeleteTurn(sector, day, kind)}
      className="col-span-full flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-danger hover:bg-danger/5 max-sm:min-h-11">
      <Trash2 size={14} aria-hidden="true"/>Excluir este turno ({deletable})
    </button>}
  </footer>;
}

function TurnCard({ totals, ...props }: TurnProps & { totals: ReturnType<typeof coverage> }) {
  const { day, sector, period, controls } = props;
  const { conflicts, warnings, now, canCreateSchedule, create } = controls;
  const { kind, startTime, endTime } = period.period;
  const Icon = kind === 'day' ? Sun : Moon;
  const conflict = period.assigned.some(shift => conflicts.has(shift.id));
  const critical = isCriticalCoverage(period, day, conflicts, warnings, now);
  const pending = period.assigned.filter(shift => shift.status === 'pending').length;
  const allConfirmed = period.assigned.length > 0 && period.assigned.every(shift => shift.status === 'confirmed');
  const rows = [...period.items].sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.endTime.localeCompare(b.endTime));
  return <article className="@container flex min-w-0 flex-col rounded-xl border border-border bg-card-bg">
    <div className="space-y-3 border-b border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="flex items-center gap-2 text-sm font-semibold">
          <span className={`grid size-8 place-items-center rounded-lg ${kind === 'day' ? 'bg-(--schedule-day-bg) text-(--schedule-day-text)' : 'bg-(--schedule-night-bg) text-(--schedule-night-text)'}`}>
            <Icon size={17} aria-hidden="true"/>
          </span>
          {coveragePeriodLabel(kind)}
          <span className="text-xs font-medium tabular-nums text-text-secondary">{startTime}–{endTime}</span>
        </h5>
        {pending > 0 ? <span className="text-xs font-medium text-warning">{pending} {pending === 1 ? 'confirmação pendente' : 'confirmações pendentes'}</span>
          : allConfirmed && <span className="text-xs font-medium text-success">{period.assigned.length} {period.assigned.length === 1 ? 'confirmação' : 'confirmações'}</span>}
      </div>
      <Coverage totals={totals}/>
      {(conflict || critical) && <p className="flex items-center gap-1.5 text-xs font-medium text-danger">
        <AlertTriangle size={15} className="shrink-0" aria-hidden="true"/>
        {conflict ? 'Há médicos com horários coincidentes. Abra o plantão para corrigir.' : 'Atenção crítica'}
      </p>}
    </div>
    <ul className="divide-y divide-border">
      {rows.map(shift => <ShiftRow key={shift.id} shift={shift} sector={sector} controls={controls}/>)}
      {period.uncreated > 0 && <li className="flex items-center justify-between gap-2 bg-warning/[0.045] px-4 py-2 text-xs">
        <span className="text-warning">{period.uncreated} {period.uncreated === 1 ? 'posto previsto ainda não criado' : 'postos previstos ainda não criados'}</span>
        <button type="button" disabled={!canCreateSchedule} onClick={() => create(sector, day, kind, period.uncreated)}
          className="min-h-11 shrink-0 rounded-lg px-2 font-semibold text-primary enabled:hover:bg-state-hover disabled:opacity-50">Criar</button>
      </li>}
    </ul>
    <TurnActions {...props}/>
  </article>;
}

export default function ScheduleDayDetails({ day, groups, operational, unitById, filtered, controls, feedback, onHistory, onEditRule }: {
  day: string; groups: Group[]; operational: CoveragePeriodSummary[]; unitById: Map<string, Unit>;
  filtered: boolean; controls: Controls; feedback: string; onHistory?: (id: string) => void;
  onEditRule?: (context: MasterShiftContext, date?: string) => void;
}) {
  const hospitals = new Map<string, Group[]>();
  for (const group of groups) {
    const id = group.sector.unitId;
    const list = hospitals.get(id);
    if (list) list.push(group);
    else hospitals.set(id, [group]);
  }
  // Each sector has its own summary even when its hours match another sector.
  const byPeriod = new Map(operational.map(period => [period, coverage(period)]));
  const daily = { filled: 0, required: 0, fractional: false, covered: 0 };
  for (const period of byPeriod.values()) {
    daily.filled += period.filled;
    daily.required += period.required;
    daily.covered += period.covered;
    daily.fractional ||= period.fractional;
  }
  const items = groups.flatMap(({ sector, periods }) => periods.flatMap(({ visible }) =>
    visible.items.map(shift => ({ sector, shift }))));
  const unitName = (sector: Sector) => unitById.get(sector.unitId)?.name || 'Unidade';
  return <div className="space-y-5 wrap-anywhere">
    <div className="space-y-2">
      <Coverage totals={daily} daily/>
      {filtered && <p className="text-xs text-text-secondary">A lista abaixo respeita os filtros ativos.</p>}
      {feedback && <p role="status" className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-text-secondary">{feedback}</p>}
    </div>
    {Array.from(hospitals, ([unitId, sectors]) => <section key={unitId} className="space-y-3">
      <h3 className="flex items-center gap-2 text-base font-semibold">
        <Building2 size={17} className="shrink-0 text-text-secondary" aria-hidden="true"/>{unitById.get(unitId)?.name || 'Unidade'}
      </h3>
      {sectors.map(({ sector, periods }) => <section key={sector.id} className="space-y-2">
        <h4 className="text-sm font-medium text-text-secondary">{sector.name}</h4>
        <div className={`grid gap-4 ${periods.length > 1 ? 'min-[920px]:grid-cols-2' : ''}`}>
          {periods.map(({ source, visible: period }) => <TurnCard key={`${period.period.kind}:${period.period.startTime}:${period.period.endTime}`}
            totals={byPeriod.get(source) ?? coverage(source)} day={day} sector={sector} period={period} controls={controls} filtered={filtered}/>)}
        </div>
      </section>)}
    </section>)}
    {!groups.length && <p className="py-10 text-center text-sm text-text-muted">Nenhum turno corresponde aos filtros neste dia.</p>}
    <MasterShiftOrigin ids={items.map(({ shift }) => shift.id)} date={day} canEdit={Boolean(onEditRule)} onEditRule={onEditRule}/>
    {onHistory && <Disclosure history>
      <div className="divide-y divide-border">
        {items.map(({ sector, shift }) => <button key={shift.id} type="button" onClick={() => onHistory(shift.id)}
          className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left text-xs font-medium text-primary hover:bg-state-hover">
          <span>
            {groups.length > 1 && <span className="block text-text-secondary">{unitName(sector)} · {sector.name}</span>}
            Ver histórico · {shiftIdentity(shift, controls).label} · <span className="whitespace-nowrap">{shift.startTime}–{shift.endTime}</span>
          </span>
          <ChevronRight size={14} className="shrink-0" aria-hidden="true"/>
        </button>)}
        {!items.length && <p className="px-2 py-3 text-xs text-text-secondary">Nenhum plantão criado nesta seleção.</p>}
      </div>
    </Disclosure>}
  </div>;
}
