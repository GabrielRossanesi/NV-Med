'use client';

import { useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import Dialog from '../Dialog';
import ScheduleDayDetails from './ScheduleDayDetails';
import ScheduleMonthGrid from './ScheduleMonthGrid';
import type { MasterShiftContext } from '@/lib/masterSchedule';
import { filterSchedulePeriod, scheduleHasFilters, type ScheduleFilters, type ScheduleFilterContext } from '@/lib/scheduleFiltering';
import { scheduleAllocations, scheduleConflictIds, type ScheduleCoverageFilter as CoverageFilter } from '@/lib/scheduleCalendar';
import { coverageDate } from '@/lib/fractionalCoverage';
import { localDate, summarizeSectorCoverage, type CoveragePeriodSummary } from '@/lib/scheduling';
import type { CoveragePeriodKind, Doctor, EmploymentType, Sector, Shift, Unit } from '@/types';

type Selection = { day: string; origin?: HTMLButtonElement; sectorId?: string; kind?: CoveragePeriodKind };

interface Props {
  view: 'week' | 'day' | 'month';
  mobile?: boolean;
  date: string;
  week: string[];
  month: string;
  firstDayOffset: number;
  daysInMonth: number;
  units: Unit[];
  sectors: Sector[];
  doctors: Doctor[];
  shifts: Shift[];
  employment: EmploymentType | '';
  doctorId: string;
  periodKind: CoveragePeriodKind | '';
  documentFilter: 'all' | 'regular' | 'pending';
  focus: (Selection & { nonce: number }) | null;
  coverageFilter: CoverageFilter;
  statusFilter: Exclude<ScheduleFilters['statusFilter'], 'cancelled'>;
  specialty?: string;
  coverageMode?: 'all' | 'regular' | 'adhoc';
  availableVacancyIds?: ReadonlySet<string>;
  now?: number;
  doctorWarnings: Map<string, { warning: boolean; blocked: boolean }>;
  canSeeFinancial: boolean;
  canEditSchedule: boolean;
  canCreateSchedule: boolean;
  canDeleteSchedule: boolean;
  onSelectDate: (date: string) => void;
  onSelectSector: (sectorId: string) => void;
  onOpenShift: (sector: Sector, date: string, kind?: CoveragePeriodKind, suggestedCount?: number) => void;
  onEditShift: (shift: Shift) => void;
  onDeleteShift: (shift: Shift) => void;
  onDeleteTurn: (sector: Sector, day: string, kind: CoveragePeriodKind) => void;
  onEditMasterRule?: (context: MasterShiftContext, date?: string) => void;
  onHistory?: (id: string) => void;
  onCopyPeriod: (sector: Sector, sourceDay: string, targetDay: string, kind: CoveragePeriodKind) => Promise<string>;
}

function dayLabel(day: string, options: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short' }) {
  return new Date(`${day}T12:00:00`).toLocaleDateString('pt-BR', options).replace('.', '');
}

type DayHandle = { open: (selection: Selection) => void };

// Keep dialog interactions local so a disclosure or copy never redraws the month.
function ScheduleDayDialog({ ref, calendar, context, filters, doctorById, unitById, periodsFor }: {
  ref: Ref<DayHandle>; calendar: Props; context: ScheduleFilterContext; filters: ScheduleFilters;
  doctorById: Map<string, Doctor>; unitById: Map<string, Unit>;
  periodsFor: (sector: Sector, day: string) => CoveragePeriodSummary[];
}) {
  const { sectors, focus, canSeeFinancial, canEditSchedule, canCreateSchedule, canDeleteSchedule,
    onOpenShift, onEditShift, onDeleteShift, onDeleteTurn, onCopyPeriod, onEditMasterRule, onHistory } = calendar;
  const [selection, setSelection] = useState<Selection | null>(focus);
  const [copying, setCopying] = useState('');
  const [actionFeedback, setActionFeedback] = useState('');
  useImperativeHandle(ref, () => ({
    open(next) { setActionFeedback(''); setSelection(next); },
  }), []);
  if (!selection) return null;
  const filtered = scheduleHasFilters(filters);
  const edit = (shift: Shift) => { setSelection(null); onEditShift(shift); };
  const create = (sector: Sector, day: string, kind: CoveragePeriodKind, count = 1) => { setSelection(null); onOpenShift(sector, day, kind, count); };
  const copy = async (sector: Sector, sourceDay: string, targetDay: string, kind: CoveragePeriodKind) => {
    if (copying) return;
    setCopying(`${sector.id}/${kind}/${targetDay}`);
    setActionFeedback('');
    try { setActionFeedback(await onCopyPeriod(sector, sourceDay, targetDay, kind)); }
    catch { setActionFeedback('Não foi possível copiar o turno. Tente novamente.'); }
    finally { setCopying(''); }
  };
  const daySectors = sectors.map(sector => ({ sector, periods: periodsFor(sector, selection.day) }));
  const selectionOperational = daySectors.flatMap(({ periods }) => periods);
  const selectionGroups = daySectors.filter(({ sector }) => !selection.sectorId || sector.id === selection.sectorId)
    .map(({ sector, periods }) => ({
      sector,
      periods: periods
        .filter(source => !selection.kind || source.period.kind === selection.kind)
        .map(source => ({ source, visible: filterSchedulePeriod(source, sector, selection.day, filters, context) }))
        .filter(({ visible }) => visible.items.length || visible.uncreated),
    }))
    .filter(group => group.periods.length);
  return <Dialog size="xl" closeDisabled={Boolean(copying)} dayOrigin={selection.origin ?? null}
      title={dayLabel(selection.day, { weekday: 'long', day: '2-digit', month: 'long' })}
      onClose={() => setSelection(null)}>
      <ScheduleDayDetails day={selection.day} groups={selectionGroups} operational={selectionOperational}
        unitById={unitById} filtered={filtered} feedback={actionFeedback} onHistory={onHistory}
        onEditRule={onEditMasterRule ? (context, day) => { setSelection(null); onEditMasterRule(context, day); } : undefined}
        controls={{ ...context, doctorById, canSeeFinancial, canEditSchedule, canCreateSchedule, canDeleteSchedule,
          edit, create, copy, copying, onDeleteShift, onDeleteTurn }}/>
    </Dialog>;
}

export default function ScheduleCalendarView(props: Props) {
  const { view, date, week, month, firstDayOffset, daysInMonth, units, sectors, doctors, shifts,
    employment, doctorId, periodKind, documentFilter, coverageFilter, statusFilter, doctorWarnings,
    onSelectDate, onEditShift, specialty, coverageMode, availableVacancyIds = new Set(), now } = props;
  const dialog = useRef<DayHandle>(null);
  const [referenceTime] = useState(Date.now);
  const currentTime = now ?? referenceTime;
  const filters: ScheduleFilters = { employment, doctorId, periodKind, documentFilter, coverageFilter, statusFilter, specialty, coverageMode };
  const filtered = scheduleHasFilters(filters);
  const days = view === 'day' ? [date] : week;
  const doctorById = new Map(doctors.map(doctor => [doctor.id, doctor]));
  const unitById = new Map(units.map(unit => [unit.id, unit]));
  const activeShifts = useMemo(() => shifts.filter(shift => shift.status !== 'cancelled'), [shifts]);
  const shiftById = useMemo(() => new Map(activeShifts.map(shift => [shift.id, shift])), [activeShifts]);
  const conflictIds = useMemo(() => scheduleConflictIds(activeShifts), [activeShifts]);
  const shiftsBySectorDay = new Map<string, Shift[]>();
  activeShifts.forEach(shift => { const key = `${shift.sectorId}:${coverageDate(shift)}`; const items = shiftsBySectorDay.get(key) || []; items.push(shift); shiftsBySectorDay.set(key, items); });
  const calendarDays = view === 'month' ? Array.from({ length: daysInMonth }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`) : days;
  const coverageCache = new Map<string, CoveragePeriodSummary[]>();
  for (const day of calendarDays) for (const sector of sectors) {
    const key = `${sector.id}:${day}`;
    coverageCache.set(key, summarizeSectorCoverage(sector, shiftsBySectorDay.get(key) || []).periods);
  }
  const periodsFor = (sector: Sector, day: string) => {
    const key = `${sector.id}:${day}`;
    return coverageCache.get(key) ?? summarizeSectorCoverage(sector, shiftsBySectorDay.get(key) || []).periods;
  };
  const context = { availableVacancyIds, conflicts: conflictIds, warnings: doctorWarnings, now: currentTime };
  const displayedFor = (sector: Sector, day: string) => periodsFor(sector, day).map(period => filterSchedulePeriod(period, sector, day, filters, context))
    .filter(period => period.items.length || period.uncreated);
  const openSelection = (day: string, origin: HTMLButtonElement, sectorId?: string, kind?: CoveragePeriodKind) => {
    onSelectDate(day);
    dialog.current?.open({ day, origin, sectorId, kind });
  };
  const summaries = calendarDays.map(day => {
    const operational = sectors.flatMap(sector => periodsFor(sector, day));
    return { day, filled: operational.reduce((sum, period) => sum + period.filled, 0), required: operational.reduce((sum, period) => sum + period.required, 0),
      fractional: operational.some(period => period.items.some(item => item.coveragePost)),
      entries: sectors.flatMap(sector => displayedFor(sector, day).flatMap(period => scheduleAllocations(period, doctorById, context)
        .map(entry => ({ ...entry, sectorId: sector.id, sectorName: sectors.length > 1 ? sector.name : undefined, id: `${sector.id}:${entry.id}` }))))
        .sort((a, b) => (a.date || day).localeCompare(b.date || day) || a.startTime.localeCompare(b.startTime) || a.endTime.localeCompare(b.endTime) || a.id.localeCompare(b.id)),
    };
  });
  return <>
    <ScheduleMonthGrid mobile={props.mobile} showEmployment={!employment} onSelectDate={onSelectDate} days={summaries} offset={view === 'month' ? firstDayOffset : 0} mode={view} filtered={filtered}
      vacanciesOnly={statusFilter === 'open' || coverageFilter === 'open'} selectedDate={date} today={localDate()} onOpenDay={openSelection}
      onOpenEntry={(entry, day, origin) => {
        if (!entry.shiftId) {
          openSelection(day, origin, entry.sectorId, entry.kind);
          return;
        }
        const shift = shiftById.get(entry.shiftId);
        if (shift) onEditShift(shift);
      }}/>

    <ScheduleDayDialog ref={dialog} calendar={props} filters={filters} context={context}
      unitById={unitById} doctorById={doctorById} periodsFor={periodsFor}/>
  </>;
}
