'use client';

import { DatePicker, TimePicker } from '@/components/selection/DatePicker';
import { SingleSelect } from '@/components/selection/Select';
import AsyncButton from '@/components/AsyncButton';
import { Suspense, useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, ArrowRightLeft, ContactRound, ChevronDown, ChevronLeft, ChevronRight, Clock3, Copy, History, List, Moon, Plus, Repeat2, Sun, Trash2, UserRoundPlus, Users } from 'lucide-react';
import AccessGuard from '@/components/AccessGuard';
import Dialog from '@/components/Dialog';
import { AllocationLabels, LabelPreferences, ScheduleLabelProvider, SegmentLabels, SegmentLabelAction, ShiftEmploymentField } from '@/components/schedule/ScheduleLabels';
import { ManageScheduleLabels } from '@/components/schedule/ScheduleLabelSettings';
import ScheduleViewNamesButton from '@/components/schedule/ScheduleViewNames';
import { defaultViewNames, parseViewNames, viewKeys } from '@/lib/scheduleLabels';
import ScheduleCalendarView from '@/components/schedule/ScheduleCalendarView';
import { useAvailableScheduleVacancies } from '@/components/schedule/useAvailableScheduleVacancies';
import { vacancyLabels } from '@/lib/vacancy';
import { scheduleShiftMatches, scheduleHasFilters, isAvailableScheduleVacancy, type ScheduleFilters } from '@/lib/scheduleFiltering';
import ScheduleMasterView, { type MasterEditRequest } from '@/components/schedule/ScheduleMasterView';
import MasterShiftOrigin from '@/components/schedule/MasterShiftOrigin';
import type { MasterShiftContext } from '@/lib/masterSchedule';
import ScheduleScopePicker from '@/components/schedule/ScheduleScopePicker';
import ScheduleHistory from '@/components/schedule/ScheduleHistory';
import { ScheduleEditBoundary, ScheduleEditControl, useScheduleEdit, useScheduleDraft } from '@/components/schedule/ScheduleEditGuard';
import { scheduleSectors, type SectorSelection } from '@/lib/scheduleScope';
import ScheduleDoctorView from '@/components/schedule/ScheduleDoctorView';
import ScheduleSpecialtyView from '@/components/schedule/ScheduleSpecialtyView';
import SectorEditorDialog from '@/components/schedule/SectorEditorDialog';
import { scopedSpecialties, selectShiftSector } from '@/lib/sectorSpecialties';
import { moveScheduleMonth } from '@/lib/scheduleMonth';
import { scheduleVacancy, vacancyCounts, type VacancyContext, isCriticalCoverage, scheduleConflictIds, type ScheduleCoverageFilter as CoverageFilter } from '@/lib/scheduleCalendar';
import ScheduleDeleteDialog from '@/components/schedule/ScheduleDeleteDialog';
import ShiftSelectionPanel from '@/components/schedule/ShiftSelectionPanel';
import PresencePanel from '@/components/schedule/PresencePanel';
import { ShiftDoctorPhone } from '@/components/DoctorPhoneContact';
import { ShiftAgreementFields, ShiftFinancialDetails, ShiftPaymentHistory, useShiftRates } from '@/components/schedule/ShiftFinancialDetails';
import { ShiftDoctorCard, ShiftRecordHeader, ShiftWorkspace, ShiftRecordTabs, ShiftRecordFinance } from '@/components/schedule/ShiftRecord';
import { PaymentLabel } from '@/components/schedule/ShiftSettlement';
import { financeStateLabels } from '@/lib/financeState';

import ShiftApprovalDialog from '@/components/schedule/ShiftApprovalDialog';
import { automaticShiftApprovalMessage, shiftApprovalLabels, shiftEditRestriction } from '@/lib/shiftApproval';
import { notify } from '@/lib/notifications';
import ShiftCoverageTimeline, { CoverageSplitEditor, type CoverageAssignment } from '@/components/schedule/ShiftCoverageTimeline';
import { coverageAssignmentChanged, coverageDraftInterval, coverageSegmentChanged, coverageSegmentForm, editCoverageSegment, mergeCoverageDraft, type CoverageDraftSegment } from '@/lib/coverageDraft';
import { calculateFractionalCoverage, coverageDate, coverageDuration, coverageMinutes, coveragePlanInterval, coverageSpan, fractionalWritePlan, type CoverageSpan } from '@/lib/fractionalCoverage';
import { shiftRecordStatusLabels as statusLabels } from '@/components/schedule/ShiftRecordSummary';
import { createClient } from '@/lib/supabase/client';
import { fetchShiftRates } from '@/services/supabaseService';
import type { ScheduleDeletionScope, ScheduleDeletionSelection } from '@/lib/scheduleDeletion';
import { buildRecurringDates, copyableRegularShifts, coverageKindForShift, coveragePeriodLabel, employmentLabels, hasConflict, localDate, paymentFrequencyLabels, sectorCoveragePeriods, shiftInterval, statusAfterDoctorSelection, summarizeSectorCoverage, type ShiftRecurrence } from '@/lib/scheduling';
import { agreementForecast, allocationMinutes, buildAgreementSelection, buildRequiredPjAgreement, chooseShiftRate, formatShiftMoney, formatShiftMoneyInput, initialAgreementDraft, sectorFinanceDefaults, shiftTypeLabels as typeLabels } from '@/lib/shiftPricing';
import { canEditPermission, canManageCompanySettings, canPerformAction, canViewPermission } from '@/lib/permissions';
import { doctorScheduleCompliance } from '@/lib/documentGovernance';
import { useStore } from '@/store/useStore';
import { useWorkspacePeriod } from '@/components/WorkspaceDataBoundary';
import { useWorkspaceOverview } from '@/components/WorkspaceOverviewProvider';
import type { CoveragePeriodKind, CoveragePlan, Doctor, EmploymentType, Sector, Shift, ShiftWrite, Unit } from '@/types';

type ViewMode = 'week' | 'day' | 'month' | 'doctor' | 'specialty' | 'list';
const ShiftAttendancePanel = dynamic(() => import('@/components/schedule/ShiftAttendancePanel'), { ssr: false });
type MobileViewMode = 'month' | 'week' | 'day' | 'list';

type CoverageEditor = { key: string; initial: Shift; original?: Shift; vacancy?: CoverageSpan };
type SegmentDraft = { editor: CoverageEditor; form: Shift; preview: Shift; agreement: ReturnType<typeof initialAgreementDraft> };
function ShiftFormSection({ title, children, sectionRef, summary }: {
  title: string; children: React.ReactNode; sectionRef?: React.Ref<HTMLDetailsElement>; summary?: string;
}) {
  return <details ref={sectionRef} className="group border-t border-border">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded py-2 text-sm font-medium text-text-secondary hover:text-text-primary [&::-webkit-details-marker]:hidden">
      {title}<span className="ml-auto flex items-center gap-2">{summary && <span className="font-semibold tabular-nums text-text-primary" aria-live="polite">{summary}</span>}<ChevronDown size={15} className="shrink-0 group-open:rotate-180" aria-hidden="true"/></span>
    </summary>
    <div className="space-y-3 pb-4 pt-1">{children}</div>
  </details>;
}
const mobileViewKey = 'nvmed:mobile-schedule-view';
function subscribeMobile(callback: () => void) {
  const query = window.matchMedia('(max-width: 767px)');
  query.addEventListener('change', callback);
  return () => query.removeEventListener('change', callback);
}
function readMobileView(): MobileViewMode {
  try {
    const saved = window.localStorage.getItem(mobileViewKey);
    return saved === 'month' || saved === 'day' || saved === 'list' ? saved : 'week';
  } catch { return 'week'; }
}

function addDays(value: string, amount: number) { const date = new Date(value + 'T12:00:00'); date.setDate(date.getDate() + amount); return localDate(date); }
function endOfMonth(value: string) { const day = new Date(value + 'T12:00:00'); return localDate(new Date(day.getFullYear(), day.getMonth() + 1, 0, 12)); }
function mondayOf(value: string) { const date = new Date(value + 'T12:00:00'); const distance = (date.getDay() + 6) % 7; date.setDate(date.getDate() - distance); return localDate(date); }
function formatDay(value: string) { return new Date(value + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', ''); }
function recurrenceDescription(startDate: string, recurrence: ShiftRecurrence) {
  const date = new Date(startDate + 'T12:00:00');
  const weekday = date.toLocaleDateString('pt-BR', { weekday: 'long' });
  if (recurrence === 'daily') return 'todos os dias';
  if (recurrence === 'weekdays') return 'de segunda a sexta';
  if (recurrence === 'every_other_day') return 'a cada 48 horas (12x36)';
  if (recurrence === 'custom') return 'nos dias selecionados';
  if (recurrence === 'weekly') return `toda ${weekday}`;
  if (recurrence === 'fortnightly') return `a cada 2 semanas, às ${weekday}s`;
  const ordinal = Math.floor((date.getDate() - 1) / 7) + 1;
  return `na ${ordinal}ª ${weekday} de cada mês`;
}
function toNewShift(shift: ShiftWrite): Omit<ShiftWrite, 'id' | 'organizationId'> {
  return { coverageHourlyRateCents: shift.coverageHourlyRateCents, coveragePlan: shift.coveragePlan, coverageMode: shift.coverageMode || 'regular', coverageReason: shift.coverageReason, sectorId: shift.sectorId, sector: shift.sector, specialty: shift.specialty, employmentType: shift.employmentType, employerName: shift.employerName, paymentAmount: shift.paymentAmount, paymentStatus: shift.paymentStatus, paymentFrequency: shift.paymentFrequency, paidAt: shift.paidAt, agreement: shift.agreement, cashPayment: shift.cashPayment, doctorId: shift.doctorId, unitId: shift.unitId, date: shift.date, startTime: shift.startTime, endTime: shift.endTime, type: shift.type, status: shift.status, notes: shift.notes };
}

function ScheduleList({ financial, days, shifts, units, sectors, doctors, doctorWarnings, onEdit, onDelete, compact = false, vacancyContext }: { financial?: boolean; vacancyContext: VacancyContext; days: string[]; shifts: Shift[]; units: Unit[]; sectors: Sector[]; doctors: Doctor[]; doctorWarnings: Map<string, { warning: boolean; blocked: boolean }>; onEdit: (shift: Shift) => void; onDelete?: (shift: Shift) => void; compact?: boolean }) {
  if (compact) return shifts.length ? <div className="divide-y divide-border rounded-xl border border-border bg-card-bg">
    {shifts.map(item => {
      const doctor = doctors.find(value => value.id === item.doctorId);
      const sector = sectors.find(value => value.id === item.sectorId);
      const unit = units.find(value => value.id === item.unitId);
      const status = item.exchangeRequested ? 'Troca solicitada' : statusLabels[item.status];
      const vacancy = scheduleVacancy(item, vacancyContext);
      const gap = !item.doctorId && item.status === 'open' && coverageSpan(item);
      return <button key={item.id} type="button" onClick={() => onEdit(item)} data-schedule-tone={vacancy.available ? 'available' : undefined}
        className={`flex min-h-16 w-full min-w-0 items-center gap-2.5 px-3 py-2.5 text-left hover:bg-state-hover ${vacancy.available ? 'nv-schedule-entry' : ''}`}>
        <span className="shrink-0 text-xs font-semibold tabular-nums">{item.startTime}–{item.endTime}</span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-semibold">{doctor?.name || (item.doctorId ? 'Médico escalado' : item.status === 'cancelled' ? 'Cancelado' : vacancy.label)}{gap && ` · ${coverageDuration(coverageMinutes(gap))}`}</span>
          <span className="block break-words text-xs text-text-muted">{[unit?.name, sector?.name || item.sector, item.specialty].filter(Boolean).join(' · ')}</span>
          <span className="mt-0.5 inline-block"><AllocationLabels shift={item}/></span>
          {financial && <PaymentLabel shift={item}/>}
          {item.status !== 'open' && <span className="block text-xs font-medium text-primary">{status}</span>}
        </span><ChevronRight size={15} className="shrink-0 text-text-muted" aria-hidden="true"/>
      </button>;
    })}
  </div> : <p className="rounded-xl border border-dashed border-border p-4 text-sm text-text-muted">Nenhum plantão neste dia com os filtros selecionados.</p>;
  if (!days.length) return <p role="status" className="rounded-xl border border-dashed border-border px-4 py-12 text-center text-sm text-text-secondary">Nenhum plantão ou vaga corresponde aos filtros neste período.</p>;
  const columns = financial
    ? '@min-[68rem]:grid-cols-[105px_110px_minmax(180px,1fr)_minmax(180px,1.2fr)_110px_125px_150px]'
    : '@min-[68rem]:grid-cols-[105px_110px_minmax(180px,1fr)_minmax(180px,1.2fr)_125px_150px]';
  return <section className="space-y-3">
    <div className="flex flex-wrap items-end justify-between gap-3"><h2 className="text-base font-semibold">Plantões individuais</h2><span className="text-xs font-medium text-text-muted">{shifts.length} {shifts.length === 1 ? 'plantão criado' : 'plantões criados'}</span></div>
    <div className="@container overflow-hidden rounded-xl border border-border bg-card-bg">
      <div className={`hidden ${columns} gap-3 border-b border-border bg-surface-muted/60 px-4 py-3 text-[10px] font-semibold uppercase tracking-wider text-text-muted @min-[68rem]:grid`}>
        <span>Plantão</span><span>Horário</span><span>Unidade · setor</span><span>Médico e etiquetas</span>
        {financial && <span>Pagamento</span>}<span>Situação</span><span>Ação</span>
      </div>
      {days.map(day => { const dayItems = shifts.filter(item => coverageDate(item) === day); const assigned = dayItems.filter(item => item.doctorId).length; const { open: vacancies, uncovered, unavailable } = vacancyCounts(dayItems, vacancyContext); return <section key={day} className="border-b border-border last:border-0">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-muted/25 px-4 py-3"><div><p className="text-sm font-semibold capitalize text-text-primary">{new Date(day + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}</p><p className="mt-0.5 text-[11px] text-text-muted">{dayItems.length} {dayItems.length === 1 ? 'plantão individual' : 'plantões individuais'}</p></div><div className="flex flex-wrap items-center gap-3 text-xs"><span className="flex items-center gap-1.5 text-success"><Users size={14}/>{assigned} escalado{assigned === 1 ? '' : 's'}</span>{vacancies > 0 && <span className="flex items-center gap-1.5 font-medium text-danger"><AlertTriangle size={14}/>{vacancies} {vacancies === 1 ? 'vaga aberta' : 'vagas abertas'}</span>}
          {uncovered > 0 && <span>{uncovered} {uncovered === 1 ? 'posto sem médico' : 'postos sem médico'}</span>}
          {unavailable > 0 && <span>{unavailable} {unavailable === 1 ? 'indisponível' : 'indisponíveis'} para captação</span>}
        </div></div>
        <div className="divide-y divide-border">{dayItems.map(item => {
          const unit = units.find(value => value.id === item.unitId);
          const sector = sectors.find(value => value.id === item.sectorId);
          const doctor = doctors.find(value => value.id === item.doctorId);
          const vacancy = !item.doctorId && item.status === 'open' ? scheduleVacancy(item, vacancyContext) : undefined;
          const assignee = doctor?.name || (item.doctorId ? 'Médico escalado' : 'Sem médico atribuído');
          const peers = dayItems.filter(value => value.sectorId === item.sectorId && value.startTime === item.startTime && value.endTime === item.endTime);
          const sequence = peers.findIndex(value => value.id === item.id) + 1;
          const kind = coverageKindForShift(item, sector ? sectorCoveragePeriods(sector) : []);
          const PeriodIcon = kind === 'day' ? Sun : Moon;
          const warning = doctor ? doctorWarnings.get(doctor.id) : undefined;
          return <div key={item.id} className={`grid gap-3 px-4 py-4 transition hover:bg-state-hover ${columns} @min-[68rem]:items-center`}>
            <span data-schedule-tone={item.doctorId ? kind : vacancy?.available ? 'available' : 'unpublished'}
              className="nv-schedule-entry inline-flex w-fit items-center gap-1.5 rounded-lg px-2 py-1.5">
              <PeriodIcon size={14} aria-hidden="true"/>
              <span><strong className="block text-xs">{item.coverageMode === 'adhoc' ? 'Avulso' : 'Plantão'} {String(sequence).padStart(2, '0')}</strong>
                <span className="block text-[11px]">{coveragePeriodLabel(kind)}</span></span>
            </span>
            <span className="flex items-center gap-1.5 text-xs font-medium tabular-nums text-text-secondary"><Clock3 size={13}/>{item.startTime}–{item.endTime}</span>
            <span className="min-w-0"><span className="block truncate text-sm font-semibold text-text-primary">{unit?.name || 'Unidade'}</span><span className="mt-0.5 block truncate text-xs text-text-muted">{sector?.name || item.sector || 'Setor'}{item.specialty ? ` · ${item.specialty}` : ''}</span>{item.coverageMode === 'adhoc' && <span className="mt-1 block text-xs text-primary">{item.coverageReason}</span>}</span>
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
              <span title={assignee} className={`flex min-w-0 items-center gap-1.5 wrap-anywhere text-sm font-medium ${item.doctorId ? 'text-text-primary' : 'text-text-secondary'}`}>{assignee}{warning?.warning && <AlertTriangle size={13} className={warning.blocked ? 'shrink-0 text-danger' : 'shrink-0 text-warning'} aria-label="Pendência documental"/>}</span>
              <AllocationLabels shift={item}/>
            </span>
            {financial && <PaymentLabel shift={item}/>}
            <span className={`inline-flex items-center gap-1 text-xs font-medium ${item.exchangeRequested || item.status === 'pending' ? 'text-warning' : vacancy?.available ? 'text-danger' : item.status === 'confirmed' ? 'text-success' : 'text-text-secondary'}`}>{item.exchangeRequested && <Repeat2 size={13}/>}
              {item.exchangeRequested ? 'Troca solicitada' : vacancy?.label || statusLabels[item.status]}</span>
            <span className="flex items-center gap-1"><button type="button" onClick={() => onEdit(item)} className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border px-2 text-xs font-semibold text-primary transition hover:border-primary/40 hover:bg-primary/5">{doctor ? <ArrowRightLeft size={13}/> : <UserRoundPlus size={13}/>} {item.status === 'cancelled' ? 'Ver detalhes' : item.doctorId ? 'Ver ficha' : vacancy?.available ? 'Preencher' : 'Ver posto'}</button>{onDelete && !item.coveragePost && <button type="button" aria-label={`Excluir plantão ${sequence} de ${formatDay(day)}`} title="Excluir plantão" onClick={() => onDelete(item)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-text-muted transition hover:bg-danger/5 hover:text-danger"><Trash2 size={15}/></button>}</span>
          </div>;
        })}</div>
      </section>; })}
    </div>
  </section>;
}

function Schedule({ params }: { params: URLSearchParams }) {
  const overview=useWorkspaceOverview();
  const store = useStore();
  const editGuard = useScheduleEdit();
  const today = localDate();
  const requestedShiftId = params.get('shiftId');
  const openRequestedSheet = params.get('ficha') === '1';
  const requestedCoverage = params.get('coverage');
  const initialDate = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '') ? params.get('date')! : today;
  const [date, setDate] = useState(initialDate);
  const [listRange, setListRange] = useState<'week' | 'day' | 'month'>(params.get('view') === 'month' ? 'month' : params.get('view') === 'day' ? 'day' : 'week');
  const [scheduleMode, setScheduleMode] = useState<'general' | 'master'>(params.get('mode') === 'master' ? 'master' : 'general');
  const [masterEditRequest, setMasterEditRequest] = useState<MasterEditRequest | null>(null);
  const preferredView = store.accountPreferences.scheduleView === 'list' ? 'list' : 'week';
  const explicitView = params.get('view');
  const initialView: MobileViewMode = requestedShiftId || explicitView === 'list' ? 'list'
    : explicitView === 'week' || explicitView === 'month' || explicitView === 'day' ? explicitView : preferredView;
  const [desktopView, setDesktopView] = useState<ViewMode>(initialView);
  const mobile = useSyncExternalStore(subscribeMobile, () => window.matchMedia('(max-width: 767px)').matches, () => false);
  const savedMobileView = useSyncExternalStore(() => () => {}, readMobileView, () => 'week' as const);
  const [mobileChoice, setMobileChoice] = useState<MobileViewMode>();
  const mobileView = mobileChoice ?? (requestedShiftId || explicitView || store.hasSavedAccountPreferences ? initialView : savedMobileView);
  function changeMobileView(next: MobileViewMode) {
    if (next === 'list' && mobileView !== 'list') setListRange(mobileView);
    setMobileChoice(next);
    try { window.localStorage.setItem(mobileViewKey, next); } catch { /* Preference remains active on this page. */ }
  }
  function setView(next: ViewMode) {
    if (next === 'list' && ['week', 'month', 'day'].includes(view)) setListRange(view as 'week' | 'month' | 'day');
    if (next !== 'list') setFinancialView(false);
    setDesktopView(next);
    if (mobile && next !== 'doctor' && next !== 'specialty') changeMobileView(next);
  }
  const requestedShift = store.shifts.find(item => item.id === requestedShiftId && item.organizationId === store.activeOrganizationId);
  const [unitId, setUnitId] = useState(params.get('unitId') || requestedShift?.unitId || '');
  const [sectorSelection, setSectorSelection] = useState<SectorSelection>(params.get('sectors') === 'all' ? 'all' : params.getAll('sectorId').length ? params.getAll('sectorId') : requestedShift?.sectorId ? [requestedShift.sectorId] : []);
  const setSectorId = (id: string) => setSectorSelection(id ? [id] : []);
  const requestedEmployment = params.get('contratacao');
  const [employment, setEmployment] = useState<EmploymentType | ''>(requestedEmployment && Object.hasOwn(employmentLabels, requestedEmployment) ? requestedEmployment as EmploymentType : '');
  const [specialty, setSpecialty] = useState(params.get('specialty') || '');
  const [doctorId, setDoctorId] = useState('');
  const [periodKind, setPeriodKind] = useState<CoveragePeriodKind | ''>('');
  const [documentFilter, setDocumentFilter] = useState<'all' | 'regular' | 'pending'>('all');
  const [coverageModeFilter, setCoverageModeFilter] = useState<'all' | 'regular' | 'adhoc'>('all');
  const [coverageFilter, setCoverageFilter] = useState<CoverageFilter>(requestedCoverage === 'deficit' ? 'deficit' : 'all');
  const [statusFilter, setStatusFilter] = useState<ScheduleFilters['statusFilter']>('all');
  const view = mobile ? (requestedShiftId || statusFilter === 'cancelled' ? 'list' : mobileView) : desktopView;
  const [form, setForm] = useState<Shift | null>(null);
  const [coveragePlan, setCoveragePlan] = useState<CoveragePlan | null>(null);
  const [coverageEdits, setCoverageEdits] = useState<Shift[]>([]);
  const [coverageSession, setCoverageSession] = useState<{ anchor: Shift; plan: CoveragePlan; fingerprint: string }>();
  const [coverageEditor, setCoverageEditor] = useState<CoverageEditor>();
  const [segmentDrafts, setSegmentDrafts] = useState<Record<string, SegmentDraft>>({});
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);
  const [checkingCoverage, setCheckingCoverage] = useState(false);
  const [coverageRoot, setCoverageRoot] = useState<Shift>();
  const [coveragePanelOpen, setCoveragePanelOpen] = useState(false);
  const [attendanceOpen, setAttendanceOpen] = useState(false);
  const [previousGapPreview, setPreviousGapPreview] = useState(false);
  const [requestRetroReason, setRequestRetroReason] = useState(false);
  const coverageToggle = useRef<HTMLButtonElement>(null);
  const coverageEditorHeading = useRef<HTMLHeadingElement>(null);
  const financialSection = useRef<HTMLDetailsElement>(null);
  const [draftShiftId, setDraftShiftId] = useState('');
  const criticalDetails = useRef<HTMLDetailsElement>(null);
  const [historyTarget, setHistoryTarget] = useState<{ shiftId?: string } | null>(null);
  const [sectorEditorOpen, setSectorEditorOpen] = useState(false);
  const [sectorNotice, setSectorNotice] = useState('');
  const [openedShift, setOpenedShift] = useState<Shift>();
  const [agreementDraft, setAgreementDraft] = useState(() => initialAgreementDraft());
  const [eligibility, setEligibility] = useState<{ key: string; ids: string[]; error?: string }>();
  const [eligibilityRevision, setEligibilityRevision] = useState(0);
  const [exchangeState, setExchangeState] = useState<{ organization: string; ids: Set<string> } | null>(null);
  const [selectionShift, setSelectionShift] = useState<Shift | null>(null);
  const [opportunityRevision, setOpportunityRevision] = useState(0);
  const [vacancyCount, setVacancyCount] = useState(1);
  const [coverageKind, setCoverageKind] = useState<CoveragePeriodKind>('day');
  const [recurrence, setRecurrence] = useState<ShiftRecurrence>('once');
  const [customWeekdays, setCustomWeekdays] = useState<number[]>([]);
  const [repeatUntil, setRepeatUntil] = useState('');
  const [formError, setFormError] = useState('');
  const [pageError, setPageError] = useState('');
  const [focusedTurn, setFocusedTurn] = useState<{ day: string; sectorId: string; kind: CoveragePeriodKind; nonce: number } | null>(null);
  const [referenceTime, setReferenceTime] = useState(Date.now);
  useEffect(() => { const timer = window.setInterval(() => setReferenceTime(Date.now()), 60_000); return () => clearInterval(timer); }, []);
  const [weekPreview, setWeekPreview] = useState<{ clones: Shift[]; sectors: number; turns: number; range: string; blocked: number; duplicates: number; conflicts: number } | null>(null);
  const [confirmAdministrative, setConfirmAdministrative] = useState<Shift | null>(null);
  const [retroReason, setRetroReason] = useState('');
  const [recordOrigin, setRecordOrigin] = useState<HTMLButtonElement | null>(null);
  const [professionalId, setProfessionalId] = useState('');
  const [removing, setRemoving] = useState<Shift>();
  const [editorTitle, setEditorTitle] = useState('');
  const [financialView, setFinancialView] = useState(false);
  const [financialState, setFinancialState] = useState('');
  const [financialMode, setFinancialMode] = useState('');
  const [recurringPreview, setRecurringPreview] = useState<{ inputs: Omit<ShiftWrite, 'id' | 'organizationId'>[]; dates: string[]; countPerDate: number; cents?: number } | null>(null);
  const [recurringError, setRecurringError] = useState('');
  const [deleteRequest, setDeleteRequest] = useState<ScheduleDeletionSelection | null>(null);
  const [cancelCoverageOpen, setCancelCoverageOpen] = useState(false);
  const orgId = store.activeOrganizationId;
  const availableVacancies = useAvailableScheduleVacancies(orgId, store.shifts, opportunityRevision);
  useEffect(() => {
    const client = createClient();
    let active = true;
    if (client && orgId) void client.rpc('nv_active_exchanges', { org: orgId }).then(({ data, error }) => {
      if (active && !error) setExchangeState({ organization: orgId, ids: new Set(data as string[]) });
    });
    return () => { active = false; };
  }, [orgId, opportunityRevision, overview.live.queue, overview.live.schedule]);
  const eligibilityKey = form ? JSON.stringify({ id: form.id || '__draft__', organization_id: form.organizationId,
    unit_id: form.unitId, sector_id: form.sectorId || null, specialty: form.specialty || null, coverage_mode: form.coverageMode || 'regular',
    employment_type: form.employmentType, date: form.date, start_time: form.startTime, end_time: form.endTime }) : '';
  const unchangedAssignment = Boolean(form && openedShift && ['unitId','sectorId','specialty','date','startTime','endTime','doctorId','employmentType'].every(
    key => form[key as keyof Shift] === openedShift[key as keyof Shift]));
  useEffect(() => {
    if (!eligibilityKey) return;
    let live = true;
    const client = createClient();
    const load = async () => {
      try {
        if (!client) throw new Error('Conexão indisponível.');
        const candidate = JSON.parse(eligibilityKey);
        const { data, error } = await client.rpc('nv_eligible_shift_doctors', { candidate });
        if (!live) return;
        if (error) throw new Error('Não foi possível consultar os médicos elegíveis. Tente novamente.');
        const ids = (data || []) as string[];
        setEligibility({ key: eligibilityKey, ids });
      } catch (error) {
        if (live) setEligibility({ key: eligibilityKey, ids: [], error: error instanceof Error ? error.message : 'Falha na consulta.' });
      }
    };
    void load();
    return () => { live = false; };
  }, [eligibilityKey, eligibilityRevision, store.shifts]);
  const canSeeFinancial = canViewPermission(store.currentUser, 'financeiro');
  const canEditFinancial = canEditPermission(store.currentUser, 'financeiro');
  const canEditSchedule = editGuard.unlocked && canEditPermission(store.currentUser, 'escala');
  const canCreateSchedule = canEditSchedule && canPerformAction(store.currentUser, 'escala', 'create');
  const canDeleteSchedule = canEditSchedule && canPerformAction(store.currentUser, 'escala', 'delete');
  const canApproveSchedule = canEditSchedule && canPerformAction(store.currentUser, 'escala', 'approve');
  const canCreateSector = canEditSchedule && canPerformAction(store.currentUser, 'unidades', 'create');
  const endedShift = Boolean(openedShift?.approvalEndedAt && Date.parse(openedShift.approvalEndedAt) <= referenceTime);
  const editRestriction = openedShift?.paymentStatus === 'paid' ? 'Para alterar o valor, use o ajuste financeiro. Para mudar o médico ou horário, estorne a baixa primeiro.' : shiftEditRestriction(openedShift, endedShift, canPerformAction(store.currentUser, 'escala', 'edit_past'));
  function segmentRestriction(shift?: Shift) {
    if (!canEditPermission(store.currentUser, 'escala')) return 'Seu perfil não pode editar a cobertura.';
    if (!editGuard.unlocked) return 'Desbloqueie o modo de edição para alterar este intervalo.';
    if (!shift) return canCreateSchedule ? undefined : 'Seu perfil não pode criar alocações.';
    shift = store.shifts.find(item => item.id === shift?.id) || shift;
    if (shift.coveragePost?.cancelled || shift.status === 'cancelled') return 'Este intervalo foi cancelado.';
    if (shift.coveragePost?.published && !shift.doctorId) return 'Retire a publicação da vaga na ficha ou selecione o médico nas candidaturas.';
    if (shift.paymentStatus === 'paid' || shift.paidAt || shift.paidAmount != null) return 'Use o fluxo financeiro para ajustar este plantão com pagamento registrado.';
    if (shift.status === 'completed') return 'Este plantão já foi concluído.';
    if (shift.approvalEndedAt && Date.parse(shift.approvalEndedAt) <= referenceTime) {
      return shiftEditRestriction(shift, true, canPerformAction(store.currentUser, 'escala', 'edit_past')) || 'Abra a ficha individual para justificar um ajuste retroativo.';
    }
  }
  const contextualRestriction = coverageEditor && segmentRestriction(coverageEditor.original);
  const reviewingEmployment = editorTitle === 'Alterar vínculo';
  const closingAgreement = openedShift?.employmentType === 'pj' && (form?.employmentType === 'clt' || form?.employmentType === 'concursado')
    && Boolean(openedShift.paymentAgreement || openedShift.paymentAmount || openedShift.paymentNote);
  const canSaveShift = reviewingEmployment ? Boolean(openedShift && canEditSchedule && !segmentRestriction(openedShift)
    && store.shifts.some(item => item.organizationId === orgId && item.id === openedShift.id && item.doctorId === openedShift.doctorId
      && item.employmentType === openedShift.employmentType && item.startTime === openedShift.startTime && item.endTime === openedShift.endTime))
    : openedShift?.paymentStatus === 'paid' ? false : coverageEditor ? canEditSchedule && !contextualRestriction
    : form?.id ? canEditSchedule && !editRestriction && !openedShift?.coveragePost?.cancelled : canCreateSchedule;
  const newPjAgreement = Boolean(form?.doctorId) && form?.employmentType === 'pj' && (!openedShift || openedShift.employmentType !== 'pj'
    || Boolean(form.doctorId && form.doctorId !== openedShift.doctorId));
  const showAgreementFields = canEditFinancial && canSaveShift && Boolean(form?.doctorId) && form?.employmentType === 'pj'
    && openedShift?.paymentStatus !== 'paid' && openedShift?.paidAmount == null && !openedShift?.paidAt
    && (newPjAgreement || (openedShift?.approvalSource !== 'doctor' && openedShift?.approvalSource !== 'legacy'));
  const rateQuery = useShiftRates(orgId, canSeeFinancial && Boolean(form));
  const units = store.units.filter(item => item.organizationId === orgId && item.status === 'active');
  const sectors = store.sectors.filter(item => item.organizationId === orgId && item.status === 'active');
  const doctors = store.doctors.filter(item => item.organizationId === orgId);
  const myDoctor = doctors.find(item => item.email.toLowerCase() === store.currentUser?.email?.toLowerCase());
  const shifts = store.shifts.filter(item => item.organizationId === orgId).map(item => ({
    ...item, exchangeRequested: exchangeState?.organization === orgId && exchangeState.ids.has(item.id),
  }));
  const activeOrganization = store.organizations.find(item => item.id === orgId);
  const doctorDocumentState = new Map(doctors.map(doctor => [doctor.id, overview.documents.data?.schedule[doctor.id] || doctorScheduleCompliance(doctor, [], activeOrganization)]));
  const selectedSectors = scheduleSectors(unitId, sectorSelection, units, sectors);
  const sectorIds = selectedSectors.map(item => item.id);
  const sectorId = sectorIds.length === 1 ? sectorIds[0] : '';
  const selectedSector = selectedSectors.length === 1 ? selectedSectors[0] : undefined;
  const scopeReady = selectedSectors.length > 0;
  const visibleSectors = scopeReady ? selectedSectors : [];
  const visibleDoctors = doctors.filter(item => (!unitId || item.linkedUnits.includes(unitId) || overview.documents.data?.units[item.id]?.includes(unitId)) && (!specialty || item.specialty === specialty));
  const weekStart = mondayOf(date);
  const week = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
  const month = date.slice(0, 7);
  const firstOfMonth = new Date(month + '-01T12:00:00');
  const daysInMonth = new Date(firstOfMonth.getFullYear(), firstOfMonth.getMonth() + 1, 0).getDate();

  const shiftsBySectorDay = new Map<string, Shift[]>();
  shifts.forEach(item => { if (item.status !== 'cancelled') { const key = `${item.sectorId}:${coverageDate(item)}`; const items = shiftsBySectorDay.get(key) || []; items.push(item); shiftsBySectorDay.set(key, items); } });
  const shiftsFor = (sector: Sector, day: string) => shiftsBySectorDay.get(`${sector.id}:${day}`) || [];
  const coverageFor = (sector: Sector, day: string) => summarizeSectorCoverage(sector, shiftsFor(sector, day));
  const conflictIds = scheduleConflictIds(scopeReady ? shifts : []);
  const isCritical = (period: ReturnType<typeof coverageFor>['periods'][number], day: string) => isCriticalCoverage(period, day, conflictIds, doctorDocumentState, referenceTime);
  const periodMode = view === 'list' ? listRange : view;
  useWorkspacePeriod('main',periodMode==='day'?{start:date,end:date}:periodMode==='week'?{start:week[0],end:week[6]}:{start:month+'-01',end:`${month}-${String(daysInMonth).padStart(2,'0')}`});
  const firstWeekYear = week[0].slice(0, 4);
  const lastWeekYear = week[6].slice(0, 4);
  const periodLabel = periodMode === 'day'
    ? new Date(date + 'T12:00:00').toLocaleDateString('pt-BR', { dateStyle: 'full' })
    : periodMode === 'week'
      ? `${formatDay(week[0])}${firstWeekYear === lastWeekYear ? '' : ` de ${firstWeekYear}`} a ${formatDay(week[6])} de ${lastWeekYear}`
      : firstOfMonth.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  const previousPeriodLabel = periodMode === 'day' ? 'Dia anterior' : periodMode === 'week' ? 'Semana anterior' : 'Mês anterior';
  const nextPeriodLabel = periodMode === 'day' ? 'Próximo dia' : periodMode === 'week' ? 'Próxima semana' : 'Próximo mês';
  const periodDays = !scopeReady ? [] : periodMode === 'day' ? [date] : periodMode === 'week' ? week : Array.from({ length: daysInMonth }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`);
  const filterContext = { availableVacancyIds: availableVacancies.ids, conflicts: conflictIds, warnings: doctorDocumentState, now: referenceTime };
  const filters: ScheduleFilters = { statusFilter, coverageFilter, employment, doctorId, periodKind, documentFilter, specialty, coverageMode: coverageModeFilter };
  const filtersActive = scheduleHasFilters({ ...filters, employment: '' });
  // The operational summary deliberately covers the selected unit/sectors/turn,
  // while the shared item predicate controls every displayed shift.
  const periodCoverage = visibleSectors.flatMap(sector => periodDays.flatMap(day => coverageFor(sector, day).periods
    .filter(period => !periodKind || period.period.kind === periodKind).map(period => ({ sector, day, period }))));
  const required = periodCoverage.reduce((sum, item) => sum + item.period.required, 0);
  const filled = periodCoverage.reduce((sum, item) => sum + item.period.required - item.period.deficit, 0);
  const deficit = periodCoverage.filter(item => item.period.deficit > 0).length;
  const open = periodCoverage.reduce((sum, item) => sum + item.period.vacancies.filter(shift => isAvailableScheduleVacancy(shift, filterContext)).length, 0);
  const pending = periodCoverage.reduce((sum, item) => sum + item.period.assigned.filter(shift => shift.status === 'pending').length, 0);
  const conflicts = periodCoverage.filter(item => item.period.assigned.some(shift => conflictIds.has(shift.id))).length;
  const critical = periodCoverage.filter(item => isCritical(item.period, item.day)).length;
  const doctorsWithDocumentsPending = new Set(periodCoverage.flatMap(item => item.period.assigned.map(shift => shift.doctorId).filter((id): id is string => typeof id === 'string' && doctorDocumentState.get(id)?.warning === true))).size;
  const coveragePercent = required ? Math.min(100, Math.round(filled / required * 100)) : 0;
  const urgentPeriods = periodCoverage.filter(({ day, period }) => isCritical(period, day)
    && shiftInterval({ date: day, startTime: period.period.startTime, endTime: period.period.endTime }).end > referenceTime)
    .sort((a, b) => a.day.localeCompare(b.day) || a.period.period.startTime.localeCompare(b.period.period.startTime));
  const employers = [...new Set(shifts.map(item => item.employerName).filter(Boolean))] as string[];
  const showFinance = financialView && view === 'list' && canSeeFinancial;
  const listShifts = (scopeReady ? shifts : [])
    .filter(item => !showFinance || (item.settlement && (!financialMode || financialMode === item.paymentFrequency)
      && (!financialState || financialState === item.settlement.state)))
    .filter(item => (!requestedShiftId || item.id === requestedShiftId) && periodDays.includes(coverageDate(item)) && item.unitId === unitId && sectorIds.includes(item.sectorId || ''))
    .filter(item => {
      const sector = sectors.find(value => value.id === item.sectorId);
      const period = sector && coverageFor(sector, coverageDate(item)).periods.find(value => value.period.kind === coverageKindForShift(item, sectorCoveragePeriods(sector)));
      return Boolean(sector && period && scheduleShiftMatches(item, sector, period, filters, filterContext));
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.id.localeCompare(b.id));
  const listDays = [...new Set(listShifts.map(coverageDate))];

  function clearFilters() {
    setStatusFilter('all');
    setCoverageFilter('all');
    setDoctorId('');
    setPeriodKind('');
    setDocumentFilter('all');
    setSpecialty('');
    setCoverageModeFilter('all');
    setFinancialState(''); setFinancialMode('');
  }

  function openDelete(scope: ScheduleDeletionScope, options: Partial<ScheduleDeletionSelection> = {}) {
    if (scope === 'doctor' ? !canEditSchedule : !canDeleteSchedule) return;
    setPageError('');
    if (!editGuard.check()) return;
    setDeleteRequest({ scope, from: view === 'day' ? date : view === 'week' ? week[0] : `${month}-01`, to: view === 'day' ? date : view === 'week' ? week[6] : `${month}-${String(daysInMonth).padStart(2, '0')}`, unitId, sectorId, sectorIds, kind: periodKind, doctorId, shiftId: '', ...options });
  }

  async function confirmDelete(targets: Shift[], scope: ScheduleDeletionScope): Promise<string | null> {
    const ok = await editGuard.run(() => scope === 'doctor' ? store.vacateShifts(targets.map(item => item.id)) : store.deleteShifts(targets.map(item => item.id)));
    return ok ? null : useStore.getState().error || 'Não foi possível concluir a ação.';
  }

  function navigate(amount: number) { setDate(periodMode === 'day' ? addDays(date, amount) : periodMode === 'week' ? addDays(date, amount * 7) : moveScheduleMonth(date, amount)); }
  function openShift(shift?: Shift, sector = selectedSector, day = date, requestedKind?: CoveragePeriodKind, suggestedCount = 1, adhoc = false) {
    if (!shift && !canCreateSchedule) return;
    store.clearFeedback(); setSectorNotice(''); setFormError(''); setPageError(''); setVacancyCount(Math.max(1, suggestedCount)); setRecurrence('once'); setCustomWeekdays([new Date(`${day}T12:00:00`).getDay()]); setRepeatUntil(adhoc ? endOfMonth(day) : addDays(day, 90));
    const resolvedSector = shift ? sectors.find(item => item.id === shift.sectorId) : sector;
    const resolvedUnit = shift?.unitId || resolvedSector?.unitId || unitId || units[0]?.id || '';
    const periods = resolvedSector ? sectorCoveragePeriods(resolvedSector) : [];
    const period = periods.find(item => item.kind === (shift ? coverageKindForShift(shift, periods) : requestedKind)) || periods[0];
    setCoverageKind(shift ? coverageKindForShift(shift, periods) : period?.kind || 'day');
    if (!form && shift) setRecordOrigin(document.activeElement instanceof HTMLButtonElement ? document.activeElement : null);
    setRemoving(undefined);
    setProfessionalId('');
    setOpenedShift(shift);
    setCoverageRoot(shift);
    setCoverageSession(undefined);
    setCoverageEditor(undefined);
    setSegmentDrafts({});
    setSplitEditorOpen(false);
    setCoveragePlan(null);
    setCoverageEdits([]);
    setCoveragePanelOpen(false);
    setAttendanceOpen(false);
    setPreviousGapPreview(false);
    setRequestRetroReason(false);
    setDraftShiftId(shift ? '' : crypto.randomUUID());
    setAgreementDraft(initialAgreementDraft(shift));
    setRetroReason('');
    setEditorTitle('');
    setForm(shift || { coverageMode: adhoc ? 'adhoc' : 'regular', coverageReason: '', id: '', organizationId: orgId, unitId: resolvedUnit, sectorId: resolvedSector?.id || '', sector: resolvedSector?.name || '', specialty: resolvedSector?.primarySpecialty || '', doctorId: undefined, date: day, startTime: period?.startTime || resolvedSector?.defaultStartTime || '07:00', endTime: period?.endTime || resolvedSector?.defaultEndTime || '19:00', type: 'onsite', status: 'open', paymentStatus: 'pending', paymentFrequency: 'on_delivery', notes: '' });
  }
  const openedFromLink = useRef(false);
  const openLinkedShift = useEffectEvent((shift: Shift) => openShift(shift));
  useEffect(() => {
    if (!openRequestedSheet || !requestedShift || openedFromLink.current) return;
    const timer = window.setTimeout(() => {
      openedFromLink.current = true;
      openLinkedShift(requestedShift);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [openRequestedSheet, requestedShift]);

  function specialtyChoices(id: string, sector?: Sector) {
    const unit = units.find(item => item.id === id);
    if (!unit) return [];
    const company = activeOrganization?.settings.specialties || [];
    if (!company.length && !unit.specialties.length && !sector) {
      return scopedSpecialties(sectors.filter(item => item.unitId === id).flatMap(item => item.specialties), []);
    }
    return scopedSpecialties(company, unit.specialties, sector?.specialties);
  }
  function updateFormUnit(nextUnit: string) {
    if (!form) return;
    setSectorNotice('');
    setCoveragePlan(null);
    const choices = specialtyChoices(nextUnit);
    setForm({ ...form, doctorId: undefined, status: 'open', unitId: nextUnit,
      sectorId: '', sector: '', specialty: choices.includes(form.specialty || '') ? form.specialty : choices.length === 1 ? choices[0] : '' });
  }
  function updateFormSector(nextSectorId: string) {
    if (!form) return;
    const sector = sectors.find(item => item.id === nextSectorId && item.unitId === form.unitId);
    const next = selectShiftSector(form, sector);
    setCoveragePlan(null);
    if (!form.id && sector) {
      const periods = sectorCoveragePeriods(sector);
      const period = periods.find(item => item.kind === coverageKind) || periods[0];
      if (period) {
        setCoverageKind(period.kind);
        next.startTime = period.startTime;
        next.endTime = period.endTime;
      }
    }
    setSectorNotice('');
    setForm(next);
  }

  function updateFormSpecialty(next: string) {
    if (!form) return;
    const sector = sectors.find(item => item.id === form.sectorId);
    const compatible = sector && (!next || specialtyChoices(form.unitId, sector).includes(next));
    setForm({ ...form, specialty: next, sectorId: compatible ? sector.id : '', sector: compatible ? sector.name : '',
      doctorId: undefined, status: 'open' });
  }
  function selectCreatedSector(sector: Sector) {
    setForm(current => {
      if (!current || current.unitId !== sector.unitId || current.organizationId !== sector.organizationId) return current;
      const selected = sector.primarySpecialty || '';
      return { ...current, sectorId: sector.id, sector: sector.name, specialty: selected };
    });
    setSectorEditorOpen(false);
    if (canSeeFinancial) rateQuery.reload();
    setSectorNotice('Setor criado e selecionado. Revise a cobertura antes de salvar o plantão.');
  }
  function chooseCoverage(kind: CoveragePeriodKind) {
    if (!form) return;
    const sector = sectors.find(item => item.id === form.sectorId);
    const period = sector && sectorCoveragePeriods(sector).find(item => item.kind === kind);
    if (period) {
      setCoverageKind(kind);
      setCoveragePlan(null);
      setForm({ ...form, startTime: period.startTime, endTime: period.endTime });
    }
  }
  function updateDoctor(nextDoctorId: string) {
    if (!form) return;
    if ((form.doctorId || '') === nextDoctorId) return;
    setFormError('');
    if (!nextDoctorId) {
      if (coverageEditor?.initial.doctorId && !canDeleteSchedule) return;
      setForm({ ...form, doctorId: undefined, employerName: coverageEditor ? form.employerName : '', status: 'open' });
      return;
    }
    const startingAssignment = coverageEditor?.initial;
    if (startingAssignment?.doctorId === nextDoctorId) {
      const original = coverageEditor?.original;
      setAgreementDraft(initialAgreementDraft(original));
      setForm({ ...form, doctorId: nextDoctorId, status: startingAssignment.status });
      return;
    }
    setAgreementDraft(initialAgreementDraft());
    const keepEmployment = coverageEditor || form.employmentType === 'clt' || form.employmentType === 'concursado';
    setForm({ ...form, doctorId: nextDoctorId, employmentType: keepEmployment ? form.employmentType : undefined, employerName: keepEmployment ? form.employerName : '',
      status: statusAfterDoctorSelection(form.status, form.doctorId, nextDoctorId) });
  }
  function updateCoverageClock(field: 'startTime' | 'endTime', value: string) {
    if (!form) return;
    const next = { ...form, [field]: value };
    const limits = coverageEditor?.vacancy || plannedInterval;
    const interval = coverageEditor && limits && coverageDraftInterval(next.startTime, next.endTime, limits, coverageZone);
    setForm(interval ? { ...next, date: interval.date } : next);
    setFormError('');
  }
  function changeEmployment(employmentType: EmploymentType | undefined, target = form, original = openedShift) {
    if (!target) return;
    setFormError('');
    const same = original && employmentType === original.employmentType && original.doctorId === target.doctorId;
    setAgreementDraft(initialAgreementDraft(same ? original : undefined));
    setForm({ ...target, employmentType, employerName: same ? original.employerName : '' });
  }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!form || !(canSaveShift || hasCoverageChanges && canEditSchedule) || store.saving || checkingCoverage) return;
    if (!editGuard.check()) return;
    if (editorTitle === 'Substituir médico' && (!form.doctorId || form.doctorId === openedShift?.doctorId)) return setFormError('Selecione outro médico.');
    setFormError('');
    const sector = sectors.find(item => item.id === form.sectorId && item.unitId === form.unitId);
    if (!sector && !(form.coverageMode === 'adhoc' && !form.sectorId)) return setFormError('Selecione um setor válido desta unidade.');
    if (!form.id && sector && !sector.primarySpecialty) return setFormError('Configure a especialidade principal do setor antes de criar novos plantões.');
    const choices = specialtyChoices(form.unitId, sector);
    const unchangedScope = openedShift?.unitId === form.unitId && openedShift?.sectorId === form.sectorId && openedShift?.specialty === form.specialty;
    if (!unchangedScope && ((form.specialty && !choices.includes(form.specialty))
      || ((form.coverageMode === 'adhoc' || choices.length > 0) && !form.specialty))) {
      return setFormError('Selecione uma especialidade válida para a unidade e o setor.');
    }
    if (form.coverageMode === 'adhoc' && (form.coverageReason?.trim().length || 0) < 3) return setFormError('Informe o motivo da cobertura avulsa com pelo menos 3 caracteres.');
    if (coverageSession || coverageEdits.length) {
      await saveCoverage();
      return;
    }
    if (form.doctorId && !unchangedAssignment && !eligibilityReady) {
      return setFormError(eligibility?.key === eligibilityKey && eligibility.error || 'Aguarde a consulta dos médicos elegíveis.');
    }
    if (form.doctorId && !eligibleDoctors.some(doctor => doctor.id === form.doctorId)) return setFormError(assignmentProblem || 'Confira o médico selecionado e o vínculo do plantão.');
    if (!writePlan && !existingPost && form.startTime === form.endTime) return setFormError('Início e fim precisam ser diferentes.');
    if (!form.employmentType && (!openedShift || openedShift.employmentType || (form.doctorId && form.doctorId !== openedShift.doctorId))) {
      return setFormError('Confirme o vínculo do plantão.');
    }
    if (form.doctorId && form.employmentType === 'pj' && !form.employerName?.trim()) return setFormError('Informe a empresa PJ.');
    if (newPjAgreement && !canEditFinancial) return setFormError('A confirmação de um acordo PJ exige permissão financeira.');
    if (!form.id && recurrence !== 'once' && (!repeatUntil || repeatUntil < form.date)) return setFormError('Defina uma data final igual ou posterior ao primeiro plantão.');
    if (writePlan || existingPost) {
      if (writePlan && openedShift && !existingPost && (changedScope || openedShift.date !== form.date)) {
        return setFormError('Salve a mudança de unidade, setor, especialidade ou data antes de ajustar a cobertura.');
      }
      if (!plannedInterval || !draftInterval || draftInterval.start < plannedInterval.start || draftInterval.end > plannedInterval.end) {
        return setFormError('Informe um intervalo dentro do horário previsto do posto.');
      }
      if (!coverageTotals) return setFormError('Confira os horários e a capacidade simultânea do posto.');
      if (recurrence !== 'once' || (!form.doctorId && vacancyCount > 1)) return setFormError('Use uma única data e um único posto para salvar esta cobertura.');
    }
    const normalized: ShiftWrite = { ...form, coveragePlan: writePlan, coverageMode: form.coverageMode || 'regular', coverageReason: form.coverageMode === 'adhoc' ? form.coverageReason?.trim() : undefined, sector: sector?.name, sectorId: sector?.id, status: form.doctorId ? (form.status === 'open' ? 'pending' : form.status) : 'open', employmentType: form.employmentType, employerName: form.employerName?.trim() || undefined };
    if (reviewingEmployment && openedShift) {
      normalized.employmentReview = {
        revision: openedShift.approvalRevision ?? 0, employment_type: openedShift.employmentType,
        employer_name: openedShift.employerName, close_agreement: canEditFinancial && new FormData(event.currentTarget).has('closeAgreement'),
        agreement_at: openedShift.paymentAgreement?.changed_at,
      };
    }
    if (openedShift && endedShift) normalized.retroReason = retroReason.trim();
    if (showAgreementFields) {
      const changing = effectiveDraft.mode !== 'keep' || effectiveDraft.frequency !== (openedShift?.paymentFrequency || 'on_delivery');
      if (changing && !rateQuery.ready) {
        if (financialSection.current) financialSection.current.open = true;
        return setFormError('Aguarde a consulta dos valores padrão ou tente novamente.');
      }
      try {
        normalized.agreement = newPjAgreement
          ? buildRequiredPjAgreement(effectiveDraft, formRate)
          : buildAgreementSelection(effectiveDraft, formRate, openedShift, false, true);
      }
      catch (error) {
        if (financialSection.current) financialSection.current.open = true;
        return setFormError(error instanceof Error ? error.message : 'Confira o acordo financeiro.');
      }
    }
    if (openedShift && endedShift && retroReason.trim().length < 3) {
      const changed = (['doctorId', 'date', 'startTime', 'endTime', 'unitId', 'sectorId', 'specialty', 'type',
        'notes', 'employmentType', 'employerName', 'coverageMode', 'coverageReason'] as const)
        .some(key => (normalized[key] || '') !== (openedShift[key] || ''));
      if (changed || (normalized.status === 'cancelled') !== (openedShift.status === 'cancelled')) {
        setRequestRetroReason(true);
        return setFormError('Informe a justificativa para salvar a alteração retroativa.');
      }
    }
    const dates = !form.id ? buildRecurringDates(form.date, repeatUntil, recurrence, customWeekdays) : [form.date];
    if (!dates.length) return setFormError('Selecione pelo menos um dia da semana dentro do período.');
    if (!form.doctorId && dates.length * vacancyCount > 500) return setFormError('Crie até 500 vagas por vez. Reduza a quantidade ou o período.');
    const candidates = dates.map((candidateDate, index) => ({ ...normalized, id: normalized.id || `recurring-${index}`, date: candidateDate }));
    if (newPjAgreement && dates.length > 1) {
      try {
        for (const entry of candidates) {
          if (allocationMinutes(entry, coverageZone) == null) throw new Error('Confira os horários das datas selecionadas no fuso da unidade.');
          entry.agreement = buildRequiredPjAgreement(effectiveDraft, chooseShiftRate(rateQuery.rates, entry, formSector,
            doctors.find(doctor => doctor.id === entry.doctorId)?.specialty, coverageZone));
        }
      } catch (error) {
        if (financialSection.current) financialSection.current.open = true;
        return setFormError(error instanceof Error ? error.message : 'Confira os acordos financeiros.');
      }
    }
    const duplicate = normalized.doctorId ? candidates.find(candidate => shifts.some(item => item.id !== candidate.id && item.status !== 'cancelled' && item.sectorId === candidate.sectorId && item.date === candidate.date && item.startTime === candidate.startTime && item.endTime === candidate.endTime && item.doctorId === candidate.doctorId)) : undefined;
    if (duplicate) return setFormError(`Já existe um plantão igual em ${new Date(duplicate.date + 'T12:00:00').toLocaleDateString('pt-BR')}.`);
    const conflict = candidates.find(candidate => hasConflict(candidate, shifts));
    if (conflict) return setFormError(`O médico já está escalado em horário coincidente em ${new Date(conflict.date + 'T12:00:00').toLocaleDateString('pt-BR')}.`);
    let ok: boolean;
    if (form.id) ok = Boolean(await editGuard.run(() => store.updateShift(normalized)));
    else {
      const countPerDate = form.doctorId ? 1 : vacancyCount;
      const inputs = candidates.flatMap(candidate => Array.from({ length: countPerDate }, () => toNewShift(candidate)));
      if (dates.length > 1) {
        setRecurringError('');
        setRecurringPreview({ inputs, dates, countPerDate, cents: normalized.agreement?.mode === 'default' ? formRate?.amount_cents : normalized.agreement?.amount_cents });
        return;
      }
      ok = Boolean(await editGuard.run(() => inputs.length > 1 ? store.addShifts(inputs) : store.addShift(inputs[0], draftShiftId)));
    }
    if (ok) returnToRecord(); else {
      const message = useStore.getState().error || 'Não foi possível salvar o posto.';
      if (endedShift && message.startsWith('Informe uma justificativa')) setRequestRetroReason(true);
      setFormError(message);
    }
  }
  async function confirmRecurrence() {
    if (!recurringPreview || !canCreateSchedule || store.saving) return;
    if (!editGuard.check()) return;
    setRecurringError('');
    if (await editGuard.run(() => store.addShifts(recurringPreview.inputs))) {
      setRecurringPreview(null);
      setForm(null);
    } else setRecurringError(useStore.getState().error || 'Não foi possível salvar a recorrência.');
  }
  function previewWeek(sourceWeek: 'current' | 'previous') {
    setPageError('');
    const from = sourceWeek === 'current' ? week[0] : addDays(week[0], -7);
    const to = sourceWeek === 'current' ? week[6] : addDays(week[6], -7);
    const source = copyableRegularShifts(shifts).filter(item => item.date >= from && item.date <= to && item.status !== 'cancelled' && (!unitId || item.unitId === unitId) && sectorIds.includes(item.sectorId || ''));
    if (!source.length) return setPageError('Não há postos regulares na semana de origem para copiar. Plantões avulsos não são copiados.');
    const clones = source.map((item, index): Shift => ({ ...item, id: `preview-${index}`, organizationId: orgId, date: addDays(item.date, 7), status: item.doctorId ? 'pending' : 'open', paymentStatus: 'pending', paidAt: undefined }));
    const blocked = clones.filter(candidate => candidate.doctorId && doctorDocumentState.get(candidate.doctorId)?.blocked).length;
    const duplicates = clones.filter(candidate => shifts.some(item => item.sectorId === candidate.sectorId && item.date === candidate.date && item.startTime === candidate.startTime && item.endTime === candidate.endTime && item.doctorId === candidate.doctorId && item.status !== 'cancelled')).length;
    const conflicts = clones.filter(candidate => candidate.doctorId && hasConflict(candidate, [...shifts, ...clones])).length;
    const turns = new Set(source.map(item => `${item.sectorId}:${item.date}:${item.startTime}:${item.endTime}`)).size;
    setWeekPreview({ clones, sectors: new Set(source.map(item => item.sectorId)).size, turns, range: `${formatDay(addDays(from, 7))} – ${formatDay(addDays(to, 7))}`, blocked, duplicates, conflicts });
  }
  async function confirmWeekPreview() {
    if (!weekPreview || weekPreview.blocked || weekPreview.duplicates || weekPreview.conflicts) return;
    const ok = await saveCopiedShifts(weekPreview.clones, 'Semana copiada.');
    if (ok) setWeekPreview(null); else if (useStore.getState().error) setPageError(useStore.getState().error || 'Não foi possível copiar a semana.');
  }
  async function saveCopiedShifts(clones: Shift[], success: string | false = false) {
    if (!canCreateSchedule || !editGuard.check()) return false;
    if (clones.some(item => !item.employmentType)) {
      setPageError('Classifique a modalidade dos plantões de origem antes de copiar.');
      return false;
    }
    const pj = clones.filter(item => item.employmentType === 'pj');
    if (pj.some(item => item.doctorId) && !canEditFinancial) {
      setPageError('Copiar alocações PJ exige permissão financeira.');
      return false;
    }
    try {
      const rates = pj.length ? await fetchShiftRates(orgId) : [];
      return Boolean(await editGuard.run(() => store.addShifts(clones.map(item => {
        if (item.employmentType !== 'pj' || !item.doctorId) return toNewShift(item);
        const rate = chooseShiftRate(rates, item, sectors.find(sector => sector.id === item.sectorId),
          doctors.find(doctor => doctor.id === item.doctorId)?.specialty, units.find(unit => unit.id === item.unitId)?.timeZone);
        const fixed = item.paymentAmount != null && item.paymentAgreement?.mode === 'override'
          && item.paymentAgreement.origin !== 'negotiated_hourly'
          && (item.paymentAgreement.origin != null || item.paymentAgreement.hourly_rate_cents == null);
        const confirmedZero = fixed && item.paymentAmount === 0;
        if (confirmedZero) throw new Error('Use a ficha de cada nova alocação para confirmar valores zerados.');
        const draft = {
          ...initialAgreementDraft(), frequency: item.paymentFrequency || 'on_delivery' as const,
          amount: fixed ? formatShiftMoneyInput(Math.round(item.paymentAmount! * 100)) : '',
          mode: fixed ? 'override' : 'default',
          overrideReason: item.paymentAgreement?.override_reason || 'Valor do plantão de origem confirmado na cópia.',
        } as const;
        return toNewShift({ ...item, agreement: buildRequiredPjAgreement(draft, rate) });
      }), { success })));
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Não foi possível consultar os valores da cópia.');
      return false;
    }
  }
  async function copyPeriod(sector: Sector, sourceDay: string, targetDay: string, kind: CoveragePeriodKind): Promise<string> {
    const source = coverageFor(sector, sourceDay).periods.find(item => item.period.kind === kind);
    const target = coverageFor(sector, targetDay).periods.find(item => item.period.kind === kind);
    const regularSource = source ? copyableRegularShifts(source.items) : [];
    if (!regularSource.length || !target) return 'Não há postos regulares nesse turno para copiar. Plantões avulsos não são copiados.';
    if (target.items.filter(item => item.coverageMode !== 'adhoc').length + regularSource.length > target.period.requiredDoctors) return 'O destino não tem postos previstos suficientes para esta cópia.';
    const clones = regularSource.map((item, index): Shift => ({ ...item, id: `preview-period-${index}`, date: targetDay, status: item.doctorId ? 'pending' : 'open', paymentStatus: 'pending', paidAt: undefined }));
    if (clones.some(item => item.doctorId && doctorDocumentState.get(item.doctorId)?.blocked)) return 'Há médico bloqueado por pendência documental nesse turno.';
    if (clones.some(item => item.doctorId && hasConflict(item, [...shifts, ...clones]))) return 'A cópia criaria conflito de horário para um médico.';
    const ok = await saveCopiedShifts(clones);
    return ok ? `${clones.length} ${clones.length === 1 ? 'posto copiado' : 'postos copiados'} para ${formatDay(targetDay)}.` : useStore.getState().error || 'Não foi possível copiar o turno.';
  }

  const eligibilityReady = Boolean(form && eligibility?.key === eligibilityKey && !eligibility.error);
  const assignmentProblem = form?.doctorId && !unchangedAssignment && eligibilityReady && !eligibility?.ids.includes(form.doctorId)
    ? form.employmentType === 'pj'
      ? 'Confira o credenciamento, os documentos e a disponibilidade do médico para este plantão terceirizado.'
      : 'Confira a unidade, a especialidade, os documentos e a disponibilidade do médico para este vínculo.'
    : undefined;
  const eligibleDoctors = form ? doctors.filter(doctor => (eligibilityReady && eligibility?.ids.includes(doctor.id))
    || (unchangedAssignment && doctor.id === form.doctorId)) : [];
  const formSector = form ? sectors.find(item => item.id === form.sectorId) : undefined;
  const postDefaults = sectorFinanceDefaults(rateQuery.rates, form?.sectorId);
  const effectiveDraft = newPjAgreement && !agreementDraft.frequencyEdited && postDefaults.frequency
    ? { ...agreementDraft, frequency: postDefaults.frequency } : agreementDraft;
  const formUnit = units.find(item => item.id === form?.unitId);
  const formSpecialties = form ? specialtyChoices(form.unitId) : [];
  const formSectors = form ? sectors.filter(item => item.unitId === form.unitId) : [];
  const formPeriods = formSector ? sectorCoveragePeriods(formSector) : [];
  const recurrenceDates = form && !form.id ? buildRecurringDates(form.date, repeatUntil, recurrence, customWeekdays) : [];
  const originalFormShift = form?.id ? shifts.find(item => item.id === form.id) : undefined;
  const formDoctorChanged = Boolean(originalFormShift?.doctorId && originalFormShift.doctorId !== form?.doctorId);
  const currentSegment = openedShift && shifts.find(shift => shift.id === openedShift.id);
  const existingPost = coverageRoot?.coveragePost;
  const changedScope = Boolean(coverageRoot && form && (form.unitId !== coverageRoot.unitId
    || form.sectorId !== coverageRoot.sectorId || form.specialty !== coverageRoot.specialty));
  const configuredPeriod = formPeriods.find(period => period.kind === coverageKind);
  const baseline = form && (existingPost || (
    coverageRoot && !changedScope ? { date: coverageContextDate(), startTime: coverageRoot.startTime, endTime: coverageRoot.endTime, capacity: 1 }
      : configuredPeriod && { date: form.date, startTime: configuredPeriod.startTime, endTime: configuredPeriod.endTime, capacity: 1 }
  ));
  function coverageContextDate() { return coverageSession?.plan.date || (coverageEdits.length ? coverageRoot?.date : form?.date) || date; }
  const plan = coverageSession?.plan || coveragePlan || baseline || undefined;
  const writePlan = form ? fractionalWritePlan(form, endedShift ? undefined : baseline || undefined, coveragePlan, Boolean(existingPost)) : undefined;
  const coverageZone = existingPost?.timeZone || (openedShift?.unitId === form?.unitId ? openedShift?.timeZone : undefined) || formUnit?.timeZone || 'America/Sao_Paulo';
  const fullDay = Boolean(writePlan || existingPost);
  const formMinutes = form && form.doctorId ? allocationMinutes(form, coverageZone, fullDay) : undefined;
  const priorAgreementShift = newPjAgreement ? undefined : openedShift;
  const mayResizeAgreement = showAgreementFields && !endedShift && openedShift?.status !== 'completed';
  const formRate = form && showAgreementFields ? chooseShiftRate(rateQuery.rates, form, formSector,
    doctors.find(doctor => doctor.id === form.doctorId)?.specialty, coverageZone, fullDay) : undefined;
  const forecast = showAgreementFields && formMinutes != null ? agreementForecast(effectiveDraft, formRate, priorAgreementShift, formMinutes, mayResizeAgreement) : undefined;
  const summaryCents = showAgreementFields ? forecast?.final : openedShift?.doctorId && openedShift.paymentAmount != null
    ? Math.round(openedShift.paymentAmount * 100) : undefined;
  const plannedInterval = existingPost && !coveragePlan ? { start: Date.parse(existingPost.startsAt), end: Date.parse(existingPost.endsAt) }
    : plan && coveragePlanInterval(plan, coverageZone);
  const draftInterval = form && plan ? coveragePlanInterval(form, coverageZone) : undefined;
  const siblings = existingPost ? shifts.filter(shift => shift.coveragePost?.id === existingPost.id) : [];
  const originalSpan = openedShift && coverageSpan(openedShift);
  const coveragePreview = Boolean(writePlan || form && existingPost && (form.doctorId !== openedShift?.doctorId || (form.status === 'cancelled') !== (openedShift?.status === 'cancelled')
    || draftInterval?.start !== originalSpan?.start || draftInterval?.end !== originalSpan?.end));
  const draftSegments = (coveragePreview || !existingPost) && form && plan && plannedInterval ? [
    ...siblings.filter(item => item.id !== form.id),
    ...(form.doctorId && form.status !== 'cancelled' && draftInterval ? [{ ...form, coveragePost: {
      ...plan, id: existingPost?.id || '', revision: existingPost?.revision || 0, timeZone: coverageZone, published: false,
      startsAt: new Date(plannedInterval.start).toISOString(), endsAt: new Date(plannedInterval.end).toISOString(),
      segmentStartsAt: new Date(draftInterval.start).toISOString(), segmentEndsAt: new Date(draftInterval.end).toISOString(),
      segmentDate: form.date, segmentStartTime: form.startTime, segmentEndTime: form.endTime,
    } }] : []),
  ] : siblings;
  const coverageTotals = plan && plannedInterval && calculateFractionalCoverage(plannedInterval, plan.capacity,
    draftSegments.flatMap(segment => segment.doctorId && segment.status !== 'cancelled' ? coverageSpan(segment) || [] : []));
  const hasGapPreview = Boolean(coveragePreview && coverageTotals && coverageTotals.uncoveredMinutes > 0);
  if (previousGapPreview !== hasGapPreview) {
    setPreviousGapPreview(hasGapPreview);
    if (hasGapPreview) setCoveragePanelOpen(true);
  }
  const canViewCoverage = Boolean(plan && plannedInterval && !existingPost?.cancelled);
  const anchorId = coverageSession?.anchor.id || form?.id || draftShiftId;
  const activeId = form?.id || draftShiftId;
  const panelAnchor = coverageSession?.anchor || (form && { ...form, id: anchorId });
  const initialRoster = existingPost ? siblings : panelAnchor ? [panelAnchor] : [];
  const otherDrafts = Object.values(segmentDrafts).filter(entry => entry.form.id !== activeId);
  const otherRoster = mergeCoverageDraft(mergeCoverageDraft(initialRoster, coverageEdits), otherDrafts.map(entry => entry.preview));
  const activeBounds = coverageEditor?.vacancy || plannedInterval;
  const outsideActiveBounds = Boolean(coverageEditor && form && activeBounds
    && (!draftInterval || draftInterval.start < activeBounds.start || draftInterval.end > activeBounds.end));
  const candidate = form ? { ...form, id: activeId } : undefined;
  const previewCandidate = coverageEditor && (!candidate?.doctorId && !coverageEditor.initial.doctorId || outsideActiveBounds
    || candidate?.doctorId && !unchangedAssignment && (!eligibilityReady || assignmentProblem)) ? coverageEditor.initial : candidate;
  const proposedRoster = previewCandidate ? mergeCoverageDraft(otherRoster, [previewCandidate]) : otherRoster;
  const activeConflict = Boolean(coverageEditor && previewCandidate?.doctorId && candidate === previewCandidate
    && coverageAssignmentChanged(coverageEditor.initial, candidate) && coverageConflicts([candidate], proposedRoster));
  const proposedCoverage = plan && !activeConflict && editCoverageSegment(plan, coverageZone, proposedRoster);
  const panelRoster = !proposedCoverage && coverageEditor ? mergeCoverageDraft(otherRoster, [coverageEditor.initial]) : proposedRoster;
  const panelCoverage = plan && (proposedCoverage || editCoverageSegment(plan, coverageZone, panelRoster));
  const activeCoverageProblem = outsideActiveBounds ? 'Informe um horário dentro do intervalo disponível.'
    : activeConflict ? 'O médico já está escalado em parte desse intervalo.'
    : coverageEditor && !proposedCoverage && candidate?.doctorId ? 'O horário excede a capacidade contratada do posto.' : undefined;
  const panelCanEdit = canEditSchedule && !changedScope && !existingPost?.cancelled
    && (Boolean(existingPost) || !coverageRoot?.approvalEndedAt || Date.parse(coverageRoot.approvalEndedAt) > referenceTime) && recurrence === 'once';
  const panelCanAdd = panelCanEdit && canCreateSchedule;

  function coverageRestriction(segment?: Shift) {
    const original = segment && (siblings.find(item => item.id === segment.id) || (coverageRoot?.id === segment.id ? coverageRoot : undefined));
    const restricted = segmentRestriction(original);
    if (restricted) return restricted;
    if (!panelCanEdit) return changedScope ? 'Salve a mudança de unidade, setor ou especialidade antes de editar a cobertura.'
      : recurrence !== 'once' ? 'Selecione somente esta data para editar os intervalos do posto.' : 'O posto está encerrado ou cancelado.';
    if (!coverageSession && !existingPost && coverageRoot && form?.date !== coverageRoot.date) return 'Salve a nova data antes de editar a cobertura.';
  }

  const ordinaryFingerprint = form ? JSON.stringify([form, coveragePlan, agreementDraft, vacancyCount, recurrence, customWeekdays, repeatUntil]) : '';
  const activeEntry: SegmentDraft | undefined = coverageEditor && candidate ? {
    editor: coverageEditor, form: candidate, preview: proposedCoverage && previewCandidate ? previewCandidate : coverageEditor.initial,
    agreement: agreementDraft,
  } : undefined;
  const draftEntries = activeEntry ? [...otherDrafts, activeEntry] : otherDrafts;
  const changedDrafts = draftEntries.filter(entry => coverageSegmentChanged(entry.editor.initial, entry.form)
    || JSON.stringify(entry.agreement) !== JSON.stringify(initialAgreementDraft(entry.editor.original)));
  const hasCoverageChanges = Boolean(coverageEdits.length || changedDrafts.length);

  function selectCoverage(segment: CoverageDraftSegment, split = false) {
    if (!form || !plan || store.saving || checkingCoverage) return;
    if (existingPost && coveragePlan) { setFormError('Salve o ajuste do período ou da capacidade antes de editar os intervalos.'); return; }
    const archived = segmentDrafts[segment.shift?.id || ''] || Object.values(segmentDrafts).find(item => item.editor.key === segment.key);
    if (coverageEditor && (coverageEditor.key === segment.key || activeId === segment.shift?.id)) {
      setSplitEditorOpen(split);
      return;
    }
    const source = panelAnchor || form;
    const peer = panelRoster.find(item => item.doctorId && item.employmentType);
    const vacancyDefaults = { employmentType: source.employmentType || peer?.employmentType, employerName: source.employerName || peer?.employerName };
    const firstEntry: SegmentDraft | undefined = !coverageSession && panelAnchor && openedShift ? {
      editor: { key: panelAnchor.id, initial: openedShift.doctorId ? openedShift : {
        ...openedShift, employmentType: openedShift.employmentType || peer?.employmentType, employerName: openedShift.employerName || peer?.employerName,
      }, original: openedShift, vacancy: openedShift.doctorId ? undefined : coveragePlanInterval(openedShift, coverageZone) },
      form: panelAnchor.doctorId ? panelAnchor : { ...panelAnchor, ...vacancyDefaults },
      preview: panelAnchor.doctorId && !unchangedAssignment && (!eligibilityReady || assignmentProblem || !proposedCoverage)
        ? openedShift : panelAnchor, agreement: agreementDraft,
    } : undefined;
    const outgoing = activeEntry || firstEntry;
    if (outgoing) setSegmentDrafts(previous => ({ ...previous, [outgoing.form.id]: outgoing }));
    if (!coverageSession && panelAnchor) setCoverageSession({ anchor: coverageRoot || panelAnchor, plan, fingerprint: ordinaryFingerprint });
    const selected = segment.shift?.id === activeId && outgoing ? outgoing : archived;
    const original = segment.shift && (siblings.find(item => item.id === segment.shift?.id) || (coverageRoot?.id === segment.shift.id ? coverageRoot : undefined));
    const initial = coverageSegmentForm(segment, { ...source, ...vacancyDefaults }, coverageZone, segment.shift?.id || crypto.randomUUID());
    const editor = selected?.editor || { key: segment.key, initial, original, vacancy: !initial.doctorId ? { start: segment.start, end: segment.end } : undefined };
    setAttendanceOpen(false);
    setCoverageEditor({ ...editor, key: segment.key });
    setOpenedShift(editor.original);
    setForm(selected?.form || initial);
    setAgreementDraft(selected?.agreement || initialAgreementDraft(editor.original));
    setRequestRetroReason(false);
    setRetroReason('');
    setSectorNotice('');
    setFormError('');
    setSplitEditorOpen(split);
  }

  const panelScope = JSON.stringify(form ? { organization_id: form.organizationId, unit_id: form.unitId, sector_id: form.sectorId || null,
    specialty: form.specialty || null, coverage_mode: form.coverageMode || 'regular', employment_type: form.employmentType } : {});
  const panelEligible = useCallback(async ({ shift, interval }: CoverageAssignment) => {
    const client = createClient();
    if (!client) throw new Error('Conexão indisponível.');
    const { data, error } = await client.rpc('nv_eligible_shift_doctors', { candidate: {
      ...JSON.parse(panelScope), ...(shift && { employment_type: shift.employmentType }),
      id: shift?.id || '__coverage__', date: interval.date, start_time: interval.startTime, end_time: interval.endTime,
    } });
    if (error) throw error;
    return (data || []) as string[];
  }, [panelScope]);

  async function saveCoverage() {
    if (!panelAnchor || !plan || !plannedInterval || changedScope || recurrence !== 'once' || (existingPost && coveragePlan)) {
      return setFormError('Confira o período do posto e salve a cobertura de uma única data.');
    }
    if (checkingCoverage) return;
    const records = new Map<string, ShiftWrite>(coverageEdits.map(item => [item.id, item]));
    for (const entry of changedDrafts) {
      const { initial, original, vacancy } = entry.editor;
      const value = entry.form;
      if (!value.doctorId && !initial.doctorId && !original?.doctorId && value.status !== 'cancelled') continue;
      const restriction = segmentRestriction(original);
      if (restriction) return setFormError(restriction);
      const span = coveragePlanInterval(value, coverageZone);
      const limits = vacancy || plannedInterval;
      if (!span || span.start < limits.start || span.end > limits.end) return setFormError('Confira os horários dos intervalos editados.');
      const item: ShiftWrite = { ...value, employerName: value.employerName?.trim() || undefined };
      if (!item.doctorId && initial.doctorId) {
        if (!canDeleteSchedule) return setFormError('Seu perfil não pode remover alocações.');
        if (original) records.set(item.id, { ...original, status: 'cancelled' });
        else records.delete(item.id);
        continue;
      }
      if (item.doctorId && !item.employmentType) return setFormError('Confirme a modalidade de contratação do intervalo editado.');
      if (item.doctorId && item.employmentType === 'pj' && !item.employerName) return setFormError('Informe a empresa PJ do intervalo editado.');
      if (item.doctorId && item.status !== 'cancelled' && item.employmentType === 'pj') {
        if ((!original || coverageAssignmentChanged(original, item)) && !canEditFinancial) {
          return setFormError('A confirmação de um acordo PJ exige permissão financeira.');
        }
        const needsAgreement = !original || original.employmentType !== 'pj' || original.doctorId !== item.doctorId;
        if (needsAgreement || JSON.stringify(entry.agreement) !== JSON.stringify(initialAgreementDraft(original))) {
          if (!rateQuery.ready) return setFormError('Aguarde a consulta dos valores padrão.');
          const rate = chooseShiftRate(rateQuery.rates, item, formSector, doctors.find(doctor => doctor.id === item.doctorId)?.specialty, coverageZone, true);
          try {
            const draft = needsAgreement && entry.agreement.mode === 'keep'
              ? { ...initialAgreementDraft(), frequency: entry.agreement.frequency } : entry.agreement;
            item.agreement = needsAgreement ? buildRequiredPjAgreement(draft, rate) : buildAgreementSelection(draft, rate, original, false, true);
          } catch (error) { return setFormError(error instanceof Error ? error.message : 'Confira o acordo financeiro.'); }
        }
      }
      records.set(item.id, item);
    }
    const findOriginal = (id: string) => siblings.find(item => item.id === id) || (coverageRoot?.id === id ? coverageRoot : undefined);
    const edits = [...records.values()].sort((left, right) => Number(Boolean(findOriginal(right.id)?.doctorId)) - Number(Boolean(findOriginal(left.id)?.doctorId)));
    if (!edits.length) return;
    const finalRoster = mergeCoverageDraft(initialRoster, edits);
    if (!editCoverageSegment(plan, coverageZone, finalRoster)) return setFormError('O horário excede a capacidade contratada do posto.');
    if (coverageConflicts(edits, finalRoster)) return setFormError('O médico já está escalado em parte desse intervalo.');
    setCheckingCoverage(true);
    try {
      await editGuard.run(async () => {
        const changedAssignments = edits.filter(item => {
          const original = findOriginal(item.id);
          return item.status !== 'cancelled' && item.doctorId
            && (coverageAssignmentChanged(original, item) || original?.employmentType !== item.employmentType);
        });
        const eligible = await Promise.all(changedAssignments.map(item => panelEligible({ shift: item, interval: item })));
        if (changedAssignments.some((item, index) => !eligible[index].includes(item.doctorId!))) {
          return setFormError('Um médico selecionado não está elegível para o intervalo. Revise os horários e as alocações.');
        }
        if (await store.saveCoverageDraft(panelAnchor, plan, edits)) returnToRecord();
        else setFormError(useStore.getState().error || 'Não foi possível salvar a cobertura.');
      });
    } catch { setFormError('Não foi possível revalidar os médicos elegíveis. Tente novamente.'); }
    finally { setCheckingCoverage(false); }
  }

  function coverageConflicts(changes: Shift[], roster: Shift[]) {
    const postIds = new Set(roster.map(item => item.id));
    const conflicts = [...store.shifts.filter(item => !postIds.has(item.id)), ...roster];
    return changes.some(item => {
      if (!item.doctorId || item.status === 'cancelled') return false;
      const span = coveragePlanInterval(item, coverageZone);
      return span && conflicts.some(other => {
        if (other.id === item.id || other.doctorId !== item.doctorId || other.status === 'cancelled') return false;
        const zone = other.coveragePost?.timeZone || store.units.find(unit => unit.id === other.unitId)?.timeZone || coverageZone;
        const interval = coveragePlanInterval(other, zone);
        return interval && span.start < interval.end && interval.start < span.end;
      });
    });
  }

  function applyCoverage(assignments: CoverageAssignment[], remove?: Shift) {
    if (!form || !plan || !panelCanEdit) return 'Seu perfil não pode alterar a cobertura.';
    const peer = panelRoster.find(item => item.doctorId && item.employmentType);
    const template = { organizationId: form.organizationId, unitId: form.unitId, sectorId: form.sectorId, sector: form.sector,
      specialty: form.specialty, type: form.type, coverageMode: form.coverageMode || 'regular', coverageReason: form.coverageReason,
      employmentType: form.employmentType || peer?.employmentType, employerName: form.employerName || peer?.employerName };
    const changes: Shift[] = [];
    if (remove) {
      const problem = coverageRestriction(remove);
      if (problem) return problem;
      if (!canDeleteSchedule) return 'Seu perfil não pode remover alocações.';
      changes.push(!openedShift && remove.id === anchorId ? { ...remove, doctorId: undefined, status: 'open' } : { ...remove, status: 'cancelled' });
    }
    for (const { shift, doctorId, interval } of assignments) {
      const problem = coverageRestriction(shift);
      if (problem) return problem;
      const original = shift || (!openedShift && !form.doctorId && !changes.length ? panelAnchor || undefined : undefined);
      const item: Shift = { ...template, ...original, ...interval, id: original?.id || crypto.randomUUID(), doctorId,
        employmentType: original?.employmentType || template.employmentType, employerName: original?.employerName || template.employerName,
        status: statusAfterDoctorSelection(original?.status || 'open', original?.doctorId, doctorId || '') };
      if (doctorId && (!item.employmentType || item.employmentType === 'pj' && !item.employerName?.trim())) {
        return item.employmentType ? 'Informe a empresa PJ.' : 'Confirme o vínculo do trecho.';
      }
      if (doctorId && item.employmentType === 'pj' && !canEditFinancial && coverageAssignmentChanged(original, item)) {
        return 'A confirmação de um acordo PJ exige permissão financeira.';
      }
      changes.push(item);
    }
    const next = mergeCoverageDraft(panelRoster, changes);
    if (!editCoverageSegment(plan, coverageZone, next)) return 'O horário excede a capacidade contratada do posto.';
    if (coverageConflicts(changes, next)) {
      return 'O médico já está escalado em parte desse intervalo.';
    }
    const selected = changes.find(item => item.id === activeId);
    if (selected) setForm({ ...selected, id: form.id });
    setCoverageEdits(mergeCoverageDraft(coverageEdits, changes).filter(item => item.status !== 'cancelled'
      || item.id === openedShift?.id || siblings.some(saved => saved.id === item.id)));
    setFormError('');
    setSectorNotice('');
    setSplitEditorOpen(false);
  }
  const formKind = form && (form.id ? coverageKindForShift(coverageRoot || form, formPeriods) : coverageKind);
  const plannedClocks = plan && `${plan.startTime}–${plan.endTime}`;
  const canSetCapacity = !coverageSession && canSaveShift && (!endedShift || Boolean(existingPost));
  const hasStoredFinancial = Boolean(openedShift && (openedShift.employmentType === 'pj'
    || openedShift.paymentAgreement || openedShift.paymentAmount != null || openedShift.paidAt));
  const showFinancialSection = canSeeFinancial && (showAgreementFields || hasStoredFinancial);
  const simpleEditor = Boolean(coverageEditor && editorTitle && ['Adicionar médico','Editar horário','Substituir médico'].includes(editorTitle));
  const record = coverageRoot && (shifts.find(item => item.id === coverageRoot.id) || coverageRoot);
  const roster = record?.coveragePost ? siblings : record ? [record] : [];
  const professional = professionalId && roster.some(item => item.doctorId === professionalId)
    ? doctors.find(doctor => doctor.id === professionalId) : undefined;
  const canReadHistory = canPerformAction(store.currentUser, 'escala', 'history');
  const canReadAttendance = canPerformAction(store.currentUser, 'escala', 'approve');
  const canContact = canPerformAction(store.currentUser, 'medicos', 'approve');
  const recordPlan = record?.coveragePost || (record && { ...record, capacity: 1 });
  const recordCoverage = recordPlan && editCoverageSegment(recordPlan, coverageZone, roster);
  const recordKind = record && coverageKindForShift(record, formPeriods);
  function segmentFields(item: Shift) {
    const editable = !coverageRestriction(item) && !store.saving;
    return <SegmentLabels shift={item} onChange={editable ? next => {
      if (!editGuard.check() || coverageRestriction(item)) return;
      openShift(item);
      changeEmployment(next, item, item);
      setEditorTitle('Alterar vínculo');
    } : undefined}/>;
  }
  function returnToRecord() {
    const latest = useStore.getState().shifts;
    const target = record && (latest.find(item => item.id === record.id && item.status !== 'cancelled')
      || latest.find(item => item.coveragePost?.id === (record.coveragePost?.id || record.id) && item.status !== 'cancelled'));
    if (target) openShift(target);
    else setForm(null);
  }
  function editAllocation(segment: CoverageDraftSegment, split = false, title?: string) {
    if (coverageRestriction(segment.shift)) return;
    selectCoverage(segment, split);
    setEditorTitle(title || (split || !segment.shift?.doctorId ? 'Adicionar médico' : 'Editar horário'));
  }
  const formTitle = editorTitle || (coverageRoot
    ? coverageRoot.doctorId ? 'Ficha do plantão' : scheduleVacancy(coverageRoot, filterContext).available ? 'Ficha da vaga' : 'Ficha do posto'
    : form?.coverageMode === 'adhoc' ? 'Novo plantão avulso' : form?.doctorId ? 'Novo plantão' : 'Nova vaga');

  async function refreshMasterShifts() {
    await store.refreshWorkspace();
  }
  function editMasterRule(context: MasterShiftContext, effectiveDate?: string) {
    if (!context.rule_id || !canEditSchedule || !canCreateSchedule) return;
    editGuard.transition(() => {
      setForm(null); setScheduleMode('master');
      if (context.unit_id) setUnitId(context.unit_id);
      if (context.sector_id) setSectorId(context.sector_id);
      setMasterEditRequest(previous => ({ ruleId: context.rule_id!, date: effectiveDate, nonce: (previous?.nonce || 0) + 1 }));
    });
  }
  function openMasterShift(id: string) {
    const item = shifts.find(shift => shift.id === id);
    if (!item) { setPageError('Atualize a página para consultar este plantão.'); return; }
    setScheduleMode('general'); setUnitId(item.unitId); if (item.sectorId) setSectorId(item.sectorId); setDate(coverageDate(item)); openShift(item);
  }

  useScheduleDraft('week-copy', weekPreview ? JSON.stringify(weekPreview.clones.map(shift => shift.id)) : null, store.saving, () => setWeekPreview(null));
  const editorKey = coverageEditor?.key;
  useEffect(() => { if (editorKey) coverageEditorHeading.current?.focus(); }, [editorKey]);
  useScheduleDraft('shift', form && (!record || editorTitle) ? coverageSession?.fingerprint || ordinaryFingerprint : null, store.saving || checkingCoverage, () => { setForm(null); setRecurringPreview(null); });
  useScheduleDraft('coverage', form && coverageSession ? 'coverage' : null, store.saving || checkingCoverage,
    () => { setSegmentDrafts({}); setCoverageEdits([]); setForm(null); }, hasCoverageChanges);
  const calendarView = view === 'week' || view === 'month' || view === 'day';
  const scopePicker = <ScheduleScopePicker units={units} sectors={sectors} unitId={unitId} selection={sectorSelection} compact={scopeReady}
    onSelectUnit={id => editGuard.transition(() => { setUnitId(id); setSectorId(''); setDoctorId(''); setSpecialty(''); setFocusedTurn(null); })}
    onSelectSectors={value => editGuard.transition(() => { setSectorSelection(value); setDoctorId(''); setSpecialty(''); setFocusedTurn(null); })}/>;
  if (!scopeReady) return <div className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3"><h1 className="nv-page-title">Escala médica</h1><ScheduleEditControl/></header>
    <div>{scopePicker}</div>
  </div>;

  if(canViewPermission(store.currentUser,'escala')&&!overview.documents.data)return <div className="nv-panel space-y-3 p-5"><p role={overview.documents.error?'alert':'status'}>{overview.documents.error||'Consultando pendências documentais…'}</p>{overview.documents.error&&<button className="nv-button-secondary" onClick={overview.reload}>Tentar novamente</button>}</div>;
  const labelManager = activeOrganization && canManageCompanySettings(store.currentUser) ? <ManageScheduleLabels/> : null;
  const viewNames = parseViewNames(activeOrganization?.settings.scheduleViewNames) ?? defaultViewNames;
  return <ScheduleLabelProvider org={orgId} user={store.currentUser.id}>
  <div className="nv-schedule min-w-0 space-y-3" data-schedule-employment={scheduleMode === 'general' ? employment || 'general' : undefined}>
    <header className="flex flex-wrap items-center justify-between gap-2"><h1 className="nv-page-title">Escala médica</h1><div className="flex flex-wrap gap-2"><ScheduleEditControl/>{canPerformAction(store.currentUser, 'escala', 'history') && <button type="button" className="nv-button-secondary" onClick={() => setHistoryTarget({})}>Histórico de alterações</button>}{canApproveSchedule && <Link className="nv-button-secondary" href="/escala/candidaturas"><ArrowRightLeft size={16}/>Candidaturas e trocas</Link>}{canCreateSchedule && scheduleMode === 'general' && <><button className="nv-button-secondary" onClick={() => openShift(undefined, undefined, date, undefined, 1, true)} disabled={!units.length}><Plus size={16}/>Plantão avulso</button><button className="nv-button" onClick={() => openShift()} disabled={!units.length}><Plus size={16}/>Novo posto</button></>}</div></header>
    <div className="flex min-w-0 flex-wrap items-end gap-x-3 gap-y-2">
      {scopePicker}
      <nav className="flex w-fit gap-1 rounded-lg border border-border bg-card-bg p-1" aria-label="Tipo de escala">
        {([['general', 'Escala Geral'], ['master', 'Escala Master']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={scheduleMode === value}
          onClick={() => editGuard.transition(() => setScheduleMode(value))}
          className={`min-h-10 rounded-md px-4 text-sm font-semibold ${scheduleMode === value ? 'bg-primary text-text-inverse' : 'text-text-secondary hover:bg-state-hover'}`}>{label}</button>)}
      </nav>
    </div>
    {scheduleMode === 'master' ? <ScheduleMasterView key={`${orgId}:${unitId}:${sectorId}`} organization={orgId} unitId={unitId} sectorId={sectorId} sectorIds={sectorIds} doctors={doctors} units={units} sectors={sectors} canCreate={canCreateSchedule} canEdit={canEditSchedule} canApprove={canApproveSchedule} canFinance={canEditFinancial} canViewHistory={canPerformAction(store.currentUser, 'escala', 'history')} canManageAbsences={canPerformAction(store.currentUser, 'escala', 'edit') && canPerformAction(store.currentUser, 'escala', 'approve')} editRequest={masterEditRequest} onChanged={refreshMasterShifts} onOpenShift={openMasterShift}/> : <>
    <div className="flex flex-wrap items-center justify-between gap-3">
    <SingleSelect aria-label="Vínculo do plantão" className="min-h-11 max-w-full rounded-lg border border-border bg-card-bg px-4 text-sm font-semibold text-primary"
      value={employment} onChange={event => setEmployment(event.target.value as ScheduleFilters['employment'])}>
      {viewKeys.map(key => <option key={key} value={key === 'general' ? '' : key}>{viewNames[key]}</option>)}
    </SingleSelect>
    {mobile && <nav className="nv-segment grid w-full grid-cols-4 [&>button]:px-1" aria-label="Visualização da escala no celular">
        {([['month', 'Mês'], ['week', 'Semana'], ['day', 'Dia'], ['list', 'Lista']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={mobileView === value}
          onClick={() => { if (statusFilter === 'cancelled') setStatusFilter('all'); changeMobileView(value); }}>{label}</button>)}
    </nav>}

    <nav aria-label="Visualização da escala" className="nv-segment hidden md:flex">
      {([['week', 'Semana'], ['day', 'Dia'], ['month', 'Mês'], ['doctor', 'Por médico'], ['specialty', 'Por especialidade'], ['list', 'Plantões']] as const).map(([value, label]) => (
        <button key={value} type="button" aria-pressed={view === value}
          onClick={() => { if (statusFilter === 'cancelled' && (value === 'week' || value === 'day' || value === 'month')) setStatusFilter('all'); setView(value); }}
          className="inline-flex items-center justify-center gap-1.5">
          {value === 'list' && <List size={15} aria-hidden="true"/>}{label}
        </button>
      ))}
    </nav>
    </div>
    {(statusFilter === 'open' || statusFilter === 'unavailable' || coverageFilter === 'open') && (availableVacancies.loading || availableVacancies.error) && <p role={availableVacancies.error ? 'alert' : 'status'} className="text-sm text-text-secondary">{availableVacancies.error || 'Verificando vagas disponíveis…'}</p>}
    {pageError && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger">{pageError}</p>}

    <div role="region" id="schedule-results" aria-label={viewNames[employment || 'general']}
      className={calendarView ? 'nv-panel' : 'min-w-0 space-y-2'}>
      <div role="group" aria-label="Navegação por período" className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-2 py-2 md:px-3 ${calendarView ? 'border-b border-border' : 'rounded-xl border border-border bg-card-bg'}`}>
        <div className="flex min-w-0 basis-full items-center justify-between gap-1 md:basis-auto">
          <button type="button" aria-label={previousPeriodLabel} className="grid size-11 shrink-0 place-items-center rounded-xl text-text-secondary hover:bg-state-hover hover:text-primary" onClick={() => navigate(-1)}><ChevronLeft size={18} aria-hidden="true"/></button>
          <span aria-live="polite" className="min-w-0 px-1 text-center text-sm font-semibold tracking-tight first-letter:uppercase md:min-w-44 md:text-base">{periodLabel}</span>
          <button type="button" aria-label={nextPeriodLabel} className="grid size-11 shrink-0 place-items-center rounded-xl text-text-secondary hover:bg-state-hover hover:text-primary" onClick={() => navigate(1)}><ChevronRight size={18} aria-hidden="true"/></button>
        </div>
        <button type="button" className="min-h-11 shrink-0 rounded-[.625rem] bg-primary/8 px-2 text-sm font-semibold text-primary hover:bg-primary/15 sm:px-3.5" onClick={() => setDate(today)}>Hoje</button>
        <div className="hidden w-36 md:block">
          <DatePicker today={today} clearable={false} aria-label="Ir para data" title="Ir para data" value={date} onValueChange={next => { if (next) setDate(next); }} className="nv-input text-xs"/>
        </div>
        {!employment && <LabelPreferences>{labelManager && <>{labelManager}<ScheduleViewNamesButton inMenu/></>}</LabelPreferences>}
        {canSeeFinancial && <button type="button" className="nv-button-secondary ml-auto aria-pressed:bg-primary/10 max-sm:px-2 max-sm:text-xs" aria-pressed={showFinance}
          onClick={() => { setFinancialView(!showFinance); if (!showFinance) setView('list'); }}>Visão financeira</button>}
        {(filtersActive || (!requestedShiftId && urgentPeriods.length > 0)) && <div className="flex flex-wrap items-center gap-x-2">
          {filtersActive && <div className="inline-flex items-center gap-1 px-2 text-xs text-text-secondary">
            <span role="status">Filtros ativos</span>
            <button type="button" className="min-h-9 rounded-md px-2 font-semibold text-primary hover:bg-state-hover" onClick={clearFilters}>Limpar filtros</button>
          </div>}
          {!requestedShiftId && urgentPeriods.length > 0 && <button type="button" className="inline-flex min-h-11 items-center gap-1.5 rounded-[.625rem] bg-danger/5 px-2 text-xs font-semibold text-danger hover:bg-danger/10 sm:px-2.5" onClick={() => {
            const details = criticalDetails.current;
            if (!details) return;
            details.open = true;
            details.querySelector('summary')?.focus({ preventScroll: true });
            details.scrollIntoView({ block: 'start' });
          }}><AlertTriangle size={14} aria-hidden="true"/>{urgentPeriods.length} {urgentPeriods.length === 1 ? 'alerta crítico' : 'alertas críticos'}</button>}
        </div>}
      </div>
    {showFinance && <div className="grid gap-3 rounded-xl border border-border bg-card-bg p-3 sm:grid-cols-3">
      <label className="nv-label">Médico<SingleSelect className="nv-input" value={doctorId} onChange={event => setDoctorId(event.target.value)}>
        <option value="">Todos</option>{visibleDoctors.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </SingleSelect></label>
      <label className="nv-label">Modalidade<SingleSelect className="nv-input" value={financialMode} onChange={event => setFinancialMode(event.target.value)}>
        <option value="">Todas</option>{Object.entries(paymentFrequencyLabels).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
      </SingleSelect></label>
      <label className="nv-label">Situação financeira<SingleSelect className="nv-input" value={financialState} onChange={event => setFinancialState(event.target.value)}>
        <option value="">Todas</option>{Object.entries(financeStateLabels).filter(([id]) => !['unassigned','cancelled'].includes(id)).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
      </SingleSelect></label>
    </div>}
    {view === 'list' ? <div id="plantao" tabIndex={-1} className="space-y-3">
      {requestedShiftId && <Link className="nv-button-secondary" href={'/escala?' + new URLSearchParams({ date, unitId, sectorId })}>Voltar para a escala do dia</Link>}
      <ScheduleList financial={showFinance} vacancyContext={filterContext} days={listDays} shifts={listShifts} units={units} sectors={sectors} doctors={doctors} doctorWarnings={doctorDocumentState} onEdit={openShift} onDelete={canDeleteSchedule ? item => openDelete('shift', { shiftId: item.id, from: item.date, to: item.date }) : undefined}/>
    </div> : view === 'doctor' ? <ScheduleDoctorView doctors={visibleDoctors} sectors={sectors} units={units} shifts={listShifts} allShifts={shifts} month={month} canSeeFinancial={canSeeFinancial} onEdit={openShift}/> : view === 'specialty' ? <ScheduleSpecialtyView vacancyContext={filterContext} doctors={doctors} sectors={sectors} shifts={listShifts} allShifts={shifts} month={month} onEdit={openShift}/> : <ScheduleCalendarView
      key={`${orgId}:${unitId}:${sectorId}:${focusedTurn?.nonce || 0}`}
      view={view}
      mobile={mobile}
      date={date}
      week={week}
      month={month}
      firstDayOffset={firstOfMonth.getDay()}
      daysInMonth={daysInMonth}
      units={units}
      sectors={visibleSectors}
      doctors={doctors}
      shifts={shifts}
      employment={employment}
      doctorId={doctorId}
      periodKind={periodKind}
      documentFilter={documentFilter}
      specialty={specialty}
      coverageMode={coverageModeFilter}
      availableVacancyIds={availableVacancies.ids}
      now={referenceTime}
      focus={focusedTurn}
      coverageFilter={coverageFilter}
      statusFilter={statusFilter === 'cancelled' ? 'all' : statusFilter}
      doctorWarnings={doctorDocumentState}
      canSeeFinancial={canSeeFinancial}
      canEditSchedule={canEditSchedule}
      canCreateSchedule={canCreateSchedule}
      canDeleteSchedule={canDeleteSchedule}
      onSelectDate={setDate}
      onSelectSector={setSectorId}
      onOpenShift={(sector, shiftDate, kind, count) => openShift(undefined, sector, shiftDate, kind, count)}
      onEditShift={item => openShift(item)}
      onDeleteShift={item => openDelete('shift', { shiftId: item.id, from: item.date, to: item.date })}
      onDeleteTurn={(sector, day, kind) => openDelete('turn', { from: day, to: day, unitId: sector.unitId, sectorId: sector.id, kind })}
      onCopyPeriod={copyPeriod}
      onEditMasterRule={canEditSchedule && canCreateSchedule ? editMasterRule : undefined}
      onHistory={canPerformAction(store.currentUser, 'escala', 'history') ? id => setHistoryTarget({ shiftId: id }) : undefined}
    />}
    </div>
    <details className="rounded-lg border border-border bg-card-bg px-4 py-3 text-sm"><summary className="cursor-pointer font-medium text-text-secondary">Filtros avançados{filtersActive ? ' · ativos' : ''}</summary><div className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-3"><label className="nv-label">Especialidade<SingleSelect className="nv-input" value={specialty} onChange={event => { setSpecialty(event.target.value); setDoctorId(''); }}><option value="">Todas</option>{[...new Set([...sectors.flatMap(item => item.specialties), ...doctors.map(item => item.specialty)])].filter(Boolean).sort().map(item => <option key={item} value={item}>{item}</option>)}</SingleSelect></label><label className="nv-label">Médico<SingleSelect className="nv-input" value={doctorId} onChange={event => setDoctorId(event.target.value)}><option value="">Todos</option>{visibleDoctors.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</SingleSelect></label><label className="nv-label">Turno<SingleSelect className="nv-input" value={periodKind} onChange={event => setPeriodKind(event.target.value as CoveragePeriodKind | '')}><option value="">Todos</option><option value="day">Diurno</option><option value="night">Noturno</option></SingleSelect></label><label className="nv-label">Documentação<SingleSelect className="nv-input" value={documentFilter} onChange={event => setDocumentFilter(event.target.value as 'all' | 'regular' | 'pending')}><option value="all">Todas</option><option value="regular">Regular</option><option value="pending">Pendente</option></SingleSelect></label>
      <label className="nv-label">Situação do plantão<SingleSelect className="nv-input" value={statusFilter} onChange={event => {
      const value = event.target.value as typeof statusFilter;
      setStatusFilter(value);
      setCoverageFilter('all');
      if (value === 'cancelled') setView('list');
    }}>
      <option value="all">Todos os plantões ativos</option><option value="exchange">Troca solicitada</option>
      {Object.entries({ ...statusLabels, ...vacancyLabels }).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </SingleSelect></label>
      {myDoctor && <label className="flex min-h-10 items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={doctorId === myDoctor.id} onChange={event => setDoctorId(event.target.checked ? myDoctor.id : '')}/>Minhas escalas</label>}</div>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-2" role="group" aria-label="Tipo de plantão">
        <span className="mr-1 text-xs text-text-muted" aria-hidden="true">Tipo de plantão</span>
        {([['all', 'Todos'], ['regular', 'Regulares'], ['adhoc', 'Avulsos']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={coverageModeFilter === value}
          onClick={() => setCoverageModeFilter(value)}
          className={`min-h-9 rounded-lg px-3 text-xs font-medium ${coverageModeFilter === value ? 'bg-primary/10 text-primary' : 'text-text-muted hover:bg-state-hover'}`}>{label}</button>)}
      </div>
    </details>
    {!requestedShiftId && urgentPeriods.length > 0 && <details ref={criticalDetails} className="scroll-mt-24 rounded-lg border border-danger/25 bg-card-bg px-3">
      <summary className="cursor-pointer py-2.5 text-sm font-semibold text-danger">Alertas críticos ({urgentPeriods.length})</summary>
      <div className="grid gap-x-4 pb-2 sm:grid-cols-2">
        {urgentPeriods.map(({ sector, day, period }) => {
          const conflict = period.assigned.some(shift => conflictIds.has(shift.id));
          const blocked = period.assigned.some(shift => doctorDocumentState.get(shift.doctorId || '')?.blocked);
          const filter = conflict ? 'conflict' : blocked ? 'critical' : 'deficit';
          return <button key={`${sector.id}-${day}-${period.period.kind}`} type="button"
            onClick={() => {
              setDate(day);
              setUnitId(sector.unitId);
              setSectorId(sector.id);
              setDoctorId('');
              setEmployment('');
              setSpecialty('');
              setDocumentFilter('all');
              setPeriodKind('');
              setStatusFilter('all');
              setCoverageModeFilter('all');
              setCoverageFilter(filter);
              setView('week');
              setFocusedTurn(previous => ({ day, sectorId: sector.id, kind: period.period.kind, nonce: (previous?.nonce || 0) + 1 }));
            }}
            className="flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border-t border-border px-2 py-2 text-left text-xs hover:bg-state-hover">
            <span className="min-w-0 wrap-anywhere"><strong className="font-semibold">{sector.name}</strong><span className="text-text-muted"> · {formatDay(day)} · {coveragePeriodLabel(period.period.kind)}</span></span>
            <span className="font-semibold text-danger">{conflict ? 'Conflito de horário' : blocked ? 'Impedimento documental' : `${period.deficit} ${period.deficit === 1 ? 'posto' : 'postos'} em falta em até 24h`}</span>
          </button>;
        })}
      </div>
    </details>}
    {(canCreateSchedule || canDeleteSchedule) && <details className="rounded-lg border border-border bg-card-bg px-4 py-3 text-sm"><summary className="cursor-pointer font-medium text-text-secondary">Gerenciar escala</summary><div className="mt-3 flex flex-wrap items-center gap-2"><button className="nv-button-secondary" onClick={() => previewWeek('previous')} disabled={!canCreateSchedule || view !== 'week' || store.saving}><Copy size={15}/>Copiar semana anterior</button><button className="nv-button-secondary" onClick={() => previewWeek('current')} disabled={!canCreateSchedule || view !== 'week' || store.saving}><Copy size={15}/>Replicar para a próxima</button>{canDeleteSchedule && <button type="button" onClick={() => openDelete('period')} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium text-text-secondary transition hover:border-danger/40 hover:bg-danger/5 hover:text-danger"><Trash2 size={15}/>Excluir da escala</button>}</div></details>}

    <details className="rounded-xl border border-border bg-card-bg px-4 py-3">
      <summary className="cursor-pointer text-sm font-medium text-text-secondary">Pendências e cobertura{coverageFilter !== 'all' ? ' · filtro ativo' : ''}</summary>
      <div className="mt-4 space-y-5">
    <section className="p-1" aria-label="Resumo da cobertura">
      <div className="flex flex-wrap items-end gap-x-10 gap-y-4">
        <div className="min-w-[210px] flex-1"><p className="text-xs font-medium text-text-muted">Cobertura operacional · unidade, setores e turno</p><p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight text-text-primary">{coveragePercent}% <span className="text-sm font-normal text-text-muted">· {filled} de {required} postos</span></p><div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-label="Cobertura do período" aria-valuenow={coveragePercent} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none" style={{ width: `${coveragePercent}%` }}/></div></div>
        <button type="button" onClick={() => setCoverageFilter('deficit')} className="text-left"><span className={`block text-2xl font-semibold tabular-nums ${deficit > 0 ? 'text-danger' : 'text-text-secondary'}`}>{deficit}</span><span className="text-xs text-text-muted">turnos com déficit</span></button>
        <button type="button" onClick={() => setCoverageFilter('open')} className="text-left"><span className={`block text-2xl font-semibold tabular-nums ${open > 0 ? 'text-danger' : 'text-text-secondary'}`}>{open}</span><span className="text-xs text-text-muted">vagas abertas</span></button>
        <button type="button" onClick={() => setCoverageFilter('conflict')} className="text-left"><span className={`block text-2xl font-semibold tabular-nums ${conflicts > 0 ? 'text-warning' : 'text-text-secondary'}`}>{conflicts}</span><span className="text-xs text-text-muted">turnos com conflito</span></button>
        <button type="button" onClick={() => setCoverageFilter('pending')} className="text-left"><span className="block text-2xl font-semibold tabular-nums text-text-primary">{pending}</span><span className="text-xs text-text-muted">confirmações pendentes</span></button>
      </div>
    </section>

    <div className="flex flex-wrap gap-2" aria-label="Filtros rápidos de cobertura">{([
      ['all', 'Todos', 0], ['deficit', 'Com déficit', deficit], ['open', 'Vagas abertas', open], ['conflict', 'Conflitos', conflicts], ['critical', 'Críticos', critical], ['pending', 'Confirmação pendente', pending], ['complete', 'Completos', 0],
    ] as const).map(([filter, label, count]) => <button key={filter} type="button" aria-pressed={coverageFilter === filter} onClick={() => setCoverageFilter(filter)} className={`min-h-9 rounded-full border px-3 text-xs font-semibold transition ${coverageFilter === filter ? 'border-primary bg-primary/10 text-primary' : (filter === 'deficit' || filter === 'open') && count > 0 ? 'border-danger/30 text-danger hover:bg-danger/5' : 'border-border bg-card-bg text-text-secondary hover:bg-state-hover'}`}>{label}{count > 0 ? ` ${count}` : ''}</button>)}</div>

    {(doctorsWithDocumentsPending > 0 || pending > 0 || deficit > 0) && <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {deficit > 0 && <button type="button" onClick={() => { setCoverageFilter('deficit'); setView('week'); }} className="min-h-10 font-medium text-danger hover:underline">{deficit} {deficit === 1 ? 'turno com déficit' : 'turnos com déficit'}</button>}
      {pending > 0 && <button type="button" onClick={() => { setCoverageFilter('pending'); setView('week'); }} className="min-h-10 font-medium text-warning hover:underline">{pending} {pending === 1 ? 'confirmação pendente' : 'confirmações pendentes'}</button>}
      {doctorsWithDocumentsPending > 0 && <button type="button" onClick={() => { setDocumentFilter('pending'); setCoverageFilter('all'); setView('week'); }} className="min-h-10 font-medium text-text-secondary hover:underline">{doctorsWithDocumentsPending} {doctorsWithDocumentsPending === 1 ? 'médico' : 'médicos'} com documentação pendente</button>}
    </div>}

      </div>
    </details>
    </>}
    {deleteRequest && <ScheduleDeleteDialog vacancyContext={filterContext} key={`${deleteRequest.scope}-${deleteRequest.shiftId}-${deleteRequest.from}-${deleteRequest.sectorId}`} initial={deleteRequest} organizationId={orgId} shifts={shifts} sectors={sectors} units={units} doctors={doctors} canSeeFinancial={canSeeFinancial} canEditFinancial={canEditFinancial} onClose={() => setDeleteRequest(null)} onConfirm={confirmDelete}/>}
    {weekPreview && <Dialog title="Prévia da semana" onClose={() => !store.saving && setWeekPreview(null)}><div className="space-y-4">
      <p className="text-xs text-text-muted">Somente postos regulares serão copiados. Novos plantões PJ manterão os valores do plantão de origem.</p><p className="text-sm text-text-secondary">Destino: <strong className="text-text-primary">{weekPreview.range}</strong></p>
      <div className="grid grid-cols-3 gap-3 border-y border-border py-4 text-center"><div><strong className="block text-xl tabular-nums">{weekPreview.sectors}</strong><span className="text-xs text-text-muted">setores</span></div><div><strong className="block text-xl tabular-nums">{weekPreview.turns}</strong><span className="text-xs text-text-muted">turnos</span></div><div><strong className="block text-xl tabular-nums">{weekPreview.clones.length}</strong><span className="text-xs text-text-muted">postos</span></div></div>
      <div className="space-y-1 text-xs"><p className={weekPreview.blocked ? 'text-danger' : 'text-success'}>{weekPreview.blocked} médicos bloqueados por documentos</p><p className={weekPreview.duplicates ? 'text-danger' : 'text-success'}>{weekPreview.duplicates} postos duplicados</p><p className={weekPreview.conflicts ? 'text-danger' : 'text-success'}>{weekPreview.conflicts} conflitos de horário</p></div>
      {weekPreview.blocked + weekPreview.duplicates + weekPreview.conflicts > 0 && <p role="alert" className="rounded-lg bg-danger/5 p-3 text-xs text-danger">Revise os impedimentos na semana de destino antes de copiar.</p>}
      {(statusFilter === 'open' || statusFilter === 'unavailable' || coverageFilter === 'open') && (availableVacancies.loading || availableVacancies.error) && <p role={availableVacancies.error ? 'alert' : 'status'} className="text-sm text-text-secondary">{availableVacancies.error || 'Verificando vagas disponíveis…'}</p>}
    {pageError && <p role="alert" className="text-xs text-danger">{pageError}</p>}
      <div className="flex justify-end gap-2"><button type="button" className="nv-button-secondary" onClick={() => setWeekPreview(null)} disabled={store.saving}>Cancelar</button><button type="button" className="nv-button" onClick={() => void confirmWeekPreview()} disabled={Boolean(weekPreview.blocked || weekPreview.duplicates || weekPreview.conflicts || store.saving || !canCreateSchedule)}>{store.saving ? 'Copiando…' : 'Copiar postos'}</button></div>
    </div></Dialog>}
    <ShiftWorkspace active={Boolean(form && record)} origin={recordOrigin} onClose={() => setForm(null)}
      onAttendance={canReadAttendance ? () => setAttendanceOpen(true) : undefined}
      onHistory={record && canReadHistory ? () => setHistoryTarget({ shiftId: record.id }) : undefined}>
    {form && record && recordPlan && recordKind && <>
      <div className="nv-record min-w-0 space-y-4">
        <ShiftRecordHeader unit={units.find(unit => unit.id === record.unitId)?.name}
          sector={sectors.find(sector => sector.id === record.sectorId)?.name || record.sector || record.specialty}
          plan={recordPlan} kind={recordKind} span={recordCoverage?.span} canEdit={canSaveShift}
          onEdit={() => setEditorTitle(canSaveShift ? 'Editar plantão' : 'Detalhes do plantão')}/>
        {scheduleMode === 'general' && !recordCoverage?.segments.some(segment => segment.shift?.id === record.id) &&
          <SegmentLabels shift={record}/>}
        {record.status === 'cancelled' && <p className="text-danger">Intervalo cancelado</p>}
        <ShiftRecordTabs financial={canSeeFinancial && <ShiftRecordFinance roster={roster} doctors={doctors}/>}
          operational={<div className="space-y-5 text-sm">
            <section className="space-y-2">
              <h3 className="font-semibold">Dados do plantão</h3>
              <p>{[record.specialty, typeLabels[record.type], recordPlan.capacity && `Capacidade prevista · ${recordPlan.capacity}`].filter(Boolean).join(' · ')}</p>
              {record.coverageReason && <p className="whitespace-pre-wrap wrap-anywhere">{record.coverageReason}</p>}
            </section>
            <section className="space-y-3">
              <h3 className="font-semibold">Intervalos e aprovações</h3>
              {roster.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="wrap-anywhere">
                  {item.doctorId && <strong>{doctors.find(doctor => doctor.id === item.doctorId)?.name || 'Médico escalado'} · </strong>}
                  {item.startTime}–{item.endTime} · {item.status === 'cancelled' ? statusLabels.cancelled
                    : !item.doctorId ? scheduleVacancy(item, filterContext).label
                    : item.approvalSource ? shiftApprovalLabels[item.approvalSource] : statusLabels[item.status]}
                </span>
                {item.doctorId && item.approvalSource === 'pending' && item.status !== 'cancelled' && canEditSchedule && canPerformAction(store.currentUser,'escala','approve_shift') &&
                  <button type="button" className="nv-button-secondary" onClick={() => setConfirmAdministrative(item)}>Aprovar pelo administrativo</button>}
              </div>)}
              {roster.some(item => item.status !== 'cancelled' && item.approvalSource === 'automatic') &&
                <p className="text-xs text-text-secondary">{automaticShiftApprovalMessage}</p>}
            </section>
            <section className="space-y-2">
              <h3 className="font-semibold">Observações</h3>
              {roster.some(item => item.notes) ? roster.filter(item => item.notes).map(item =>
                <p key={item.id} className="whitespace-pre-wrap wrap-anywhere">{roster.length > 1 && <strong>{item.startTime}–{item.endTime} · </strong>}{item.notes}</p>)
                : <p className="text-text-secondary">Sem observações registradas.</p>}
            </section>
            <div className="flex flex-wrap gap-2">
              {canApproveSchedule && <button className="nv-button-secondary" type="button" onClick={() => setSelectionShift(record)}>Candidaturas e trocas</button>}
              <button className="nv-button-secondary" type="button" onClick={() => setEditorTitle('Dados complementares')}>Configurações do plantão</button>
            </div>
          </div>}>
        <ShiftCoverageTimeline vacancyContext={filterContext} result={recordCoverage || null} doctors={doctors} timeZone={coverageZone}
          kind={recordKind} restriction={coverageRestriction} canEdit={panelCanEdit} canAdd={panelCanAdd} busy={store.saving}
          renderVacancyDetails={scheduleMode === 'general' ? item => <div className="flex flex-wrap items-center justify-between gap-2 px-2">
            {segmentFields(item)}
            {!coverageRestriction(item) && <SegmentLabelAction shift={item}>{labelManager}</SegmentLabelAction>}
          </div> : undefined}
          onSelect={editAllocation} renderDoctor={segment => {
            const item = segment.shift!;
            const doctor = doctors.find(value => value.id === item.doctorId);
            const reason = coverageRestriction(item);
            return <ShiftDoctorCard shift={item} name={doctor?.name || 'Médico escalado'} span={segment}
              classification={scheduleMode === 'general' && segmentFields(item)}
              warning={doctorDocumentState.get(item.doctorId!)} canSeeFinancial={canSeeFinancial} contact={canContact}>
              {!reason && <>
                <button type="button" onClick={() => editAllocation(segment)}>
                  <Clock3 size={15} aria-hidden="true"/>Editar horário
                </button>
                <button type="button" onClick={() => editAllocation(segment, false, 'Substituir médico')}>
                  <ArrowRightLeft size={15} aria-hidden="true"/>Substituir médico
                </button>
                {canDeleteSchedule && <button type="button" className="text-danger" onClick={() => { setRemoving(item); setFormError(''); }}>
                  <Trash2 size={15} aria-hidden="true"/>Remover médico
                </button>}
              </>}
              {doctor && canViewPermission(store.currentUser, 'medicos') && <button type="button" onClick={() => setProfessionalId(doctor.id)}>
                <ContactRound size={15} aria-hidden="true"/>Dados do profissional
              </button>}
              <button type="button" onClick={() => { openShift(item); setEditorTitle('Dados do médico escalado'); }}>
                <List size={15} aria-hidden="true"/>Dados complementares
              </button>
              {scheduleMode === 'general' && !reason && <SegmentLabelAction shift={item} doctorName={doctor?.name}>
                {labelManager}
              </SegmentLabelAction>}
            </ShiftDoctorCard>;
          }}/>
        </ShiftRecordTabs>
      </div>
      {professional && canViewPermission(store.currentUser,'medicos') && <Dialog title="Dados do profissional" onClose={() => setProfessionalId('')}>
        <div className="space-y-3 text-sm">
          <h3 className="text-lg font-semibold">{professional.name}</h3>
          <p>{[professional.specialty, professional.crm && 'CRM ' + professional.crm + (professional.crmUf ? ' / ' + professional.crmUf : ''), professional.rqe && 'RQE ' + professional.rqe].filter(Boolean).join(' · ') || 'Dados profissionais não informados.'}</p>
          {canContact && <ShiftDoctorPhone organization={record.organizationId} doctor={professional.id}/>}
          <Link href={'/medicos/' + encodeURIComponent(professional.id)} className="nv-button-secondary" target="_blank" rel="noopener noreferrer">Abrir cadastro completo</Link>
        </div>
      </Dialog>}
      {attendanceOpen && canReadAttendance && <Dialog title="Check-in / Check-out" onClose={() => setAttendanceOpen(false)}>
        <ShiftAttendancePanel key={record.id} target={record.id} selectedId={openedShift?.id || record.id}/>
      </Dialog>}
    </>}
    {form && removing && record && recordPlan && <Dialog title="Remover médico?" variant="confirmation" confirmationTone="danger"
      onClose={() => setRemoving(undefined)} closeDisabled={store.saving} footer={<div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="nv-button-secondary" disabled={store.saving} onClick={() => setRemoving(undefined)}>Cancelar</button>
        <AsyncButton busy={store.saving} className="nv-button" disabled={!canDeleteSchedule || store.saving} onClick={() => void editGuard.run(async () => {
          if (await store.saveCoverageDraft(record, recordPlan, [{ ...removing, status: 'cancelled' }])) returnToRecord();
          else setFormError(useStore.getState().error || 'Não foi possível remover o médico.');
        })}>Remover médico</AsyncButton>
      </div>}>
      <p className="text-sm">O horário de {doctors.find(value => value.id === removing.doctorId)?.name}, das {removing.startTime} às {removing.endTime}, ficará descoberto.</p>
      {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
    </Dialog>}
    {form && (!record || editorTitle) && <Dialog title={formTitle} hasUnsavedChanges={editGuard.hasDirty} closeDisabled={store.saving || checkingCoverage} stackHeaderOnMobile
      headerActions={!simpleEditor && !reviewingEmployment && <div className="flex flex-wrap gap-1 sm:justify-end">
        {canViewCoverage && <button type="button" ref={coverageToggle} aria-expanded={coveragePanelOpen}
          aria-controls={coveragePanelOpen ? 'shift-coverage-panel' : undefined} onClick={() => setCoveragePanelOpen(!coveragePanelOpen)}
          className="min-h-10 rounded-lg px-2 text-xs font-semibold text-primary hover:bg-state-hover">Cobertura</button>}
        {coverageRoot && canReadAttendance && <button type="button" onClick={() => setAttendanceOpen(true)}
          className="min-h-10 rounded-lg px-2 text-xs font-semibold text-primary hover:bg-state-hover">Check-in / Check-out</button>}
        {openedShift && canPerformAction(store.currentUser, 'escala', 'history') && <button type="button" onClick={() => setHistoryTarget({ shiftId: openedShift.id })}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-primary hover:bg-state-hover">
          <History size={15} aria-hidden="true" className="hidden sm:block"/>Ver histórico</button>}
      </div>}
      aside={!simpleEditor && !reviewingEmployment && canViewCoverage && coveragePanelOpen && plan && formKind ? <div className="min-w-0">
        <ShiftCoverageTimeline vacancyContext={filterContext}
          result={panelCoverage || null} doctors={doctors} timeZone={coverageZone} kind={formKind}
          selectedKey={coverageEditor?.key} selectedId={activeId}
          onClose={() => { setCoveragePanelOpen(false); coverageToggle.current?.focus(); }}
          canEdit={panelCanEdit} canAdd={panelCanAdd} busy={store.saving || checkingCoverage}
          restriction={coverageRestriction} onSelect={selectCoverage}/>
      </div> : undefined}
      onClose={() => !store.saving && !checkingCoverage && editGuard.transition(returnToRecord)}
      footer={<div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="nv-button-secondary" onClick={() => editGuard.transition(returnToRecord)} disabled={store.saving || checkingCoverage}>Cancelar</button>
        <AsyncButton busy={store.saving || checkingCoverage} type="submit" form="shift-entry-form" className="nv-button" disabled={store.saving || checkingCoverage || !(coverageSession ? hasCoverageChanges && canEditSchedule : canSaveShift)}
          title={coverageSession ? undefined : editRestriction || undefined}>{reviewingEmployment ? 'Salvar vínculo' : recurrenceDates.length > 1 ? 'Revisar recorrência' : form.doctorId || coverageSession ? 'Salvar plantão' : !form.id && vacancyCount > 1 ? `Criar ${vacancyCount} vagas` : 'Salvar posto'}</AsyncButton>
      </div>}>
      <form data-schedule-edit id="shift-entry-form" key={form.id || 'draft'} className="space-y-4" onSubmit={save} aria-busy={store.saving || checkingCoverage}
        onInvalidCapture={event => { const section = (event.target as HTMLElement).closest('details'); if (section) section.open = true; }}>
        {reviewingEmployment ? <div className="space-y-1">
          <h3 className="font-semibold">{form.doctorId ? doctors.find(item => item.id === form.doctorId)?.name || 'Médico escalado' : 'Vaga aberta'}</h3>
          <p className="text-sm text-text-secondary">{form.date.split('-').reverse().join('/')} · {form.startTime}–{form.endTime}</p>
          {!canSaveShift && <p role="alert" className="text-sm text-danger">{segmentRestriction(openedShift) || 'O trecho mudou. Reabra a ficha.'}</p>}
        </div> : <>
        {existingPost?.cancelled && <p className="nv-feedback text-text-secondary">Posto cancelado</p>}
        {(contextualRestriction || !coverageEditor && editRestriction) && <p className="nv-feedback text-text-secondary">{contextualRestriction || editRestriction}</p>}
        {activeCoverageProblem && <p role="status" className="nv-feedback text-danger">{activeCoverageProblem}</p>}
        {assignmentProblem && <p role="status" className="nv-feedback text-danger">{assignmentProblem}</p>}
        <fieldset disabled={!canSaveShift || store.saving || checkingCoverage} className="min-w-0 space-y-4">
          <div hidden={Boolean(coverageEditor)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="nv-label min-w-0">Unidade
              <SingleSelect className="nv-input" required value={form.unitId} disabled={Boolean(existingPost || coverageSession)} onChange={event => updateFormUnit(event.target.value)}>
                <option value="">Selecione</option>{form.unitId && !formUnit && <option value={form.unitId}>{store.units.find(item => item.id === form.unitId)?.name || form.unitId}</option>}
                {units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
              </SingleSelect>
            </label>
            <div className="min-w-0">
              <label className="nv-label">Setor
                <SingleSelect className="nv-input" required={form.coverageMode !== 'adhoc'} value={form.sectorId || ''} disabled={Boolean(existingPost || coverageSession)} onChange={event => updateFormSector(event.target.value)}>
                  <option value="">{form.coverageMode === 'adhoc' ? 'Sem setor' : 'Selecione'}</option>
                  {form.sectorId && !formSector && <option value={form.sectorId}>{form.sector || 'Setor registrado'}</option>}
                  {formSectors.map(sector => <option key={sector.id} value={sector.id}>{sector.name}</option>)}
                </SingleSelect>
              </label>
            </div>
            {formSector ? <p className="text-xs text-text-secondary sm:col-span-2">{form.specialty || 'Setor sem especialidade principal.'}
              {!formSector.primarySpecialty && canEditPermission(store.currentUser, 'unidades') && <Link className="ms-2 text-primary underline"
                href={canViewPermission(store.currentUser, 'configuracoes') ? '/configuracoes#setores-especialidades' : `/unidades/${form.unitId}`}>Configurar especialidade</Link>}
            </p> : <label className="nv-label sm:col-span-2">Especialidade
              <SingleSelect className="nv-input" required value={form.specialty || ''} disabled={Boolean(existingPost || coverageSession)} onChange={event => updateFormSpecialty(event.target.value)}>
                <option value="">Selecione</option>
                {form.specialty && !formSpecialties.includes(form.specialty) && <option value={form.specialty}>{form.specialty}</option>}
                {formSpecialties.map(item => <option key={item} value={item}>{item}</option>)}
              </SingleSelect>
            </label>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {!form.id && formPeriods.length > 1 ? <label className="nv-label min-w-0">Período
              <SingleSelect className="nv-input" value={coverageKind} onChange={event => chooseCoverage(event.target.value as CoveragePeriodKind)}>
                {formPeriods.map(period => <option key={period.kind} value={period.kind}>{coveragePeriodLabel(period.kind)}</option>)}
              </SingleSelect>
            </label> : <div className="min-w-0">
              <span className="nv-label">Período</span>
              <p className="mt-2 flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                {formKind === 'night' ? <Moon size={15} aria-hidden="true"/> : <Sun size={15} aria-hidden="true"/>}
                {coveragePeriodLabel(formKind || 'day')}
              </p>
            </div>}
            <DatePicker label="Data" required value={coverageSession?.plan.date || form.date} disabled={Boolean(coverageSession)}
              onValueChange={next => {
                const day = next;
                setForm(current => current && { ...current, date: day });
                if (coveragePlan && !existingPost) setCoveragePlan({ ...coveragePlan, date: day });
                if (day && repeatUntil < day) setRepeatUntil(form.coverageMode === 'adhoc' ? endOfMonth(day) : addDays(day, 90));
              }}/>
          </div>
          </div>
          {simpleEditor && splitEditorOpen && <p className="text-sm">O posto está coberto. Divida o horário para incluir outro médico.</p>}
          {coverageEditor && !simpleEditor && <h3 ref={coverageEditorHeading} tabIndex={-1} className="text-sm font-semibold outline-none">{form.doctorId ? 'Editar alocação' : 'Editar intervalo'}</h3>}
          <label className="nv-label">Médico<SingleSelect className="nv-input" disabled={!eligibilityReady || splitEditorOpen || editorTitle === 'Editar horário'} value={form.doctorId || ''} onChange={event => updateDoctor(event.target.value)}>
            <option value="" disabled={Boolean(coverageEditor?.initial.doctorId && (!canDeleteSchedule || simpleEditor))}>Deixar sem médico</option>
            {form.doctorId && !eligibleDoctors.some(item => item.id === form.doctorId) && <option value={form.doctorId} disabled>{doctors.find(item => item.id === form.doctorId)?.name || 'Médico selecionado'}</option>}
            {eligibleDoctors.map(doctor => { const compliance = doctorDocumentState.get(doctor.id); const recorded = unchangedAssignment && form.doctorId === doctor.id && !eligibility?.ids.includes(doctor.id); return <option key={doctor.id} value={doctor.id} disabled={recorded}>{doctor.name}{recorded ? ' · responsável registrado' : compliance?.warning ? ' · atenção documental' : ''}</option>; })}
          </SingleSelect>{!eligibilityReady && <span role="status" className="mt-2 block text-xs text-text-muted">{eligibility?.key === eligibilityKey && eligibility.error ? <>{eligibility.error}<button type="button" className="ml-2 text-primary underline" onClick={() => setEligibilityRevision(value => value + 1)}>Tentar novamente</button></> : 'Consultando médicos elegíveis…'}</span>}{eligibilityReady && !eligibleDoctors.length && !assignmentProblem && <span className="mt-2 block text-xs font-normal text-text-muted">Nenhum médico elegível para este intervalo.</span>}{formDoctorChanged && !assignmentProblem && <span className="mt-1.5 block text-xs font-normal text-warning">O novo médico ficará aguardando confirmação após salvar.</span>}</label>
          </fieldset>
          {!simpleEditor && form.doctorId && canPerformAction(store.currentUser,'medicos','approve') && <ShiftDoctorPhone organization={form.organizationId} doctor={form.doctorId}/>}
          <fieldset disabled={!canSaveShift || store.saving || checkingCoverage} className="min-w-0 space-y-4">
          {form.doctorId && doctorDocumentState.get(form.doctorId)?.warning && <div className={`flex items-start justify-between gap-3 rounded-xl border px-3 py-2 text-xs ${assignmentProblem && doctorDocumentState.get(form.doctorId)?.blocked ? 'border-danger/30 bg-danger/5 text-danger' : 'border-warning/30 bg-warning/5 text-warning'}`}><span className="flex items-start gap-2"><AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true"/>Confira as pendências documentais do médico.</span><Link href={`/documentos/${form.doctorId}`} className="shrink-0 font-semibold underline">Abrir pasta</Link></div>}
          <div className="grid grid-cols-2 gap-3">
            <TimePicker label={form.doctorId ? 'Início do médico' : 'Início do intervalo'} required value={form.startTime} onValueChange={next => updateCoverageClock('startTime', next)}/>
            <TimePicker label={form.doctorId ? 'Fim do médico' : 'Fim do intervalo'} required value={form.endTime} onValueChange={next => updateCoverageClock('endTime', next)}/>
          </div>
          {coverageEditor && (!simpleEditor || splitEditorOpen) && form.doctorId && draftInterval && !activeCoverageProblem && (splitEditorOpen ?
            <CoverageSplitEditor key={form.id} shift={form} span={draftInterval} timeZone={coverageZone} doctors={doctors}
              eligible={panelEligible} onApply={applyCoverage} onBack={() => setSplitEditorOpen(false)}/>
            : <div className="flex flex-wrap gap-2">
              {panelCanAdd && coverageMinutes(draftInterval) > 1 && <button type="button" className="nv-button-secondary min-h-10" onClick={() => setSplitEditorOpen(true)}>Dividir plantão</button>}
              {canDeleteSchedule && <button type="button" className="min-h-10 px-2 text-sm font-medium text-danger" onClick={() => {
                const failure = applyCoverage([], form);
                if (failure) setFormError(failure);
              }}>Remover alocação</button>}
            </div>)}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary empty:hidden">
            {plannedClocks && <span className="tabular-nums">Posto previsto {plannedClocks}</span>}
            {form.endTime <= form.startTime && (form.endTime < form.startTime || writePlan || existingPost) && <span>Termina no dia seguinte</span>}
          </div>
          {sectorNotice && <p role="status" className="text-xs text-text-secondary">{sectorNotice}</p>}
        </fieldset>
        {!simpleEditor && currentSegment?.coveragePost && !currentSegment.doctorId && currentSegment.status === 'open' && currentSegment.paymentStatus !== 'paid' && Date.parse(currentSegment.coveragePost.segmentStartsAt) > referenceTime && <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="text-text-secondary">{currentSegment.coveragePost.published ? 'Publicada no Portal Médico' : 'Publicação pendente no Portal Médico'}</span>
        {canEditSchedule && <button type="button" className="min-h-9 rounded px-2 font-semibold text-primary hover:bg-state-hover"
          disabled={store.saving || coveragePreview || hasCoverageChanges} onClick={() => void editGuard.run(async () => {
            const ok = await store.publishCoverage(currentSegment, !currentSegment.coveragePost?.published);
            if (!ok) setFormError(useStore.getState().error || 'Não foi possível atualizar a publicação.');
            else if (coverageSession) {
              const anchor = useStore.getState().shifts.find(item => item.id === coverageSession.anchor.id);
              if (anchor) setCoverageSession({ ...coverageSession, anchor });
            }
          })}>{currentSegment.coveragePost.published ? 'Retirar publicação' : 'Publicar vaga'}</button>}
      </div>}
        </>}
        <fieldset disabled={!canSaveShift || store.saving || checkingCoverage} className="grid min-w-0 gap-3 sm:grid-cols-2">
          <ShiftEmploymentField shift={form} onChange={changeEmployment}
            required={!openedShift || Boolean(openedShift.employmentType || (form.doctorId && form.doctorId !== openedShift.doctorId))}/>
          {form.employmentType && <label className="nv-label">{form.employmentType === 'pj' ? 'Empresa PJ' : form.employmentType === 'concursado' ? 'Prefeitura / órgão público' : 'Empregador'}
            <input className="nv-input" list="employer-options" required={Boolean(form.doctorId && form.employmentType === 'pj')} maxLength={150}
              value={form.employerName || ''} onChange={event => setForm({ ...form, employerName: event.target.value })}/>
            <datalist id="employer-options">{employers.map(item => <option key={item} value={item}/>)}</datalist>
          </label>}
        </fieldset>
        {reviewingEmployment && <div className="flex flex-wrap gap-2 empty:hidden" aria-live="polite">
          <AllocationLabels shift={form} expanded/>
        </div>}
        {closingAgreement && <label className="flex items-start gap-2 text-sm text-warning">
          {canEditFinancial && <input name="closeAgreement" type="checkbox" required key={form.id + String(form.employmentType)} className="mt-1 cursor-pointer"/>}
          {canEditFinancial ? 'Confirmo o encerramento do acordo de repasse deste trecho ao salvar o vínculo.'
            : 'A mudança exige permissão financeira para encerrar o acordo de repasse.'}
        </label>}
        {newPjAgreement && !canEditFinancial && <p className="text-sm text-warning">A confirmação do valor PJ exige permissão financeira.</p>}
        <div>
          {!reviewingEmployment && <ShiftFormSection title="Dados operacionais">
            <fieldset disabled={!canSaveShift || store.saving} className="min-w-0 space-y-3">
        {form.doctorId && <label className="nv-label">Situação
          <SingleSelect className="nv-input" value={form.status} onChange={event => setForm({ ...form, status: event.target.value as Shift['status'] })}>
            <option value={form.status === "confirmed" ? "confirmed" : "pending"}>Escalado</option>
            <option value="completed">Concluído</option><option value="cancelled">Cancelado</option>
          </SingleSelect>
        </label>}
      <div hidden={simpleEditor}>
      <div className="grid gap-4 sm:grid-cols-2"><label className="nv-label">Modalidade assistencial<SingleSelect className="nv-input" value={form.type} disabled={Boolean(existingPost)} onChange={event => setForm({ ...form, type: event.target.value as Shift['type'] })}>{Object.entries(typeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</SingleSelect></label></div><label className="nv-label">Observações<textarea className="nv-input" rows={2} maxLength={1000} value={form.notes || ''} onChange={event => setForm({ ...form, notes: event.target.value })}/></label>
              <p className="text-xs text-text-secondary">Cobertura {form.coverageMode === 'adhoc' ? 'avulsa' : 'regular'}</p>
              {form.coverageMode === 'adhoc' && <label className="nv-label">Motivo da cobertura
                <input className="nv-input" required minLength={3} maxLength={200} value={form.coverageReason || ''} readOnly={Boolean(existingPost)}
                  onChange={event => setForm({ ...form, coverageReason: event.target.value })}/>
              </label>}
              {canCreateSector && !existingPost && <button type="button" disabled={!formUnit || store.saving} className="text-sm font-medium text-primary underline"
                onClick={() => { setSectorNotice(''); setSectorEditorOpen(true); }}>Novo setor</button>}
              {canSetCapacity && <div className="grid gap-3 sm:grid-cols-3">
                {(!openedShift || existingPost) && <>
                  <TimePicker label="Início previsto" value={plan?.startTime ?? form.startTime}
                    onValueChange={next => setCoveragePlan({ ...(plan || { date: form.date, startTime: form.startTime, endTime: form.endTime, capacity: 1 }), startTime: next })}/>
                  <TimePicker label="Fim previsto" value={plan?.endTime ?? form.endTime}
                    onValueChange={next => setCoveragePlan({ ...(plan || { date: form.date, startTime: form.startTime, endTime: form.endTime, capacity: 1 }), endTime: next })}/>
                </>}
                <label className="nv-label">Médicos simultâneos<input className="nv-input" type="number" min={1} max={20} value={Number.isNaN(plan?.capacity) ? '' : plan?.capacity ?? 1}
                  onChange={event => setCoveragePlan({ ...(plan || { date: form.date, startTime: form.startTime, endTime: form.endTime, capacity: 1 }), capacity: event.target.valueAsNumber })}/></label>
              </div>}
              {!form.id && <div className="space-y-2">
                <div className="grid gap-3 sm:grid-cols-2"><label className="nv-label">Frequência<SingleSelect aria-label="Frequência" className="nv-input" value={recurrence} onChange={event => setRecurrence(event.target.value as ShiftRecurrence)}><option value="once">Somente esta data</option><option value="daily">Todos os dias</option><option value="weekdays">Segunda a sexta</option><option value="every_other_day">12x36</option><option value="custom">Personalizado</option><option value="weekly">Semanal</option><option value="fortnightly">Quinzenal</option><option value="monthly">Mensal</option></SingleSelect></label>{recurrence !== 'once' && <DatePicker label="Repetir até" min={form.date} required value={repeatUntil} onValueChange={next => setRepeatUntil(next)}/>}</div>{recurrence === "custom" && <fieldset className="mt-3"><legend className="text-xs font-medium text-text-secondary">Dias da semana</legend><div className="mt-2 flex flex-wrap gap-1">{[["Dom", 0], ["Seg", 1], ["Ter", 2], ["Qua", 3], ["Qui", 4], ["Sex", 5], ["Sáb", 6]].map(([label, value]) => <button key={value} type="button" aria-pressed={customWeekdays.includes(Number(value))} onClick={() => setCustomWeekdays(days => days.includes(Number(value)) ? days.filter(day => day !== Number(value)) : [...days, Number(value)])} className={`min-h-9 rounded-lg border px-2.5 text-xs font-medium ${customWeekdays.includes(Number(value)) ? "border-primary bg-primary/10 text-primary" : "border-border text-text-secondary"}`}>{label}</button>)}</div></fieldset>}{recurrence !== "once" && recurrenceDates.length > 0 && <p className="mt-3 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs leading-5 text-text-secondary"><strong className="text-text-primary">{recurrenceDates.length * (form.doctorId ? 1 : vacancyCount)} postos em {recurrenceDates.length} datas:</strong> {recurrenceDescription(form.date, recurrence)}, das {form.startTime} às {form.endTime}, até {new Date(repeatUntil + 'T12:00:00').toLocaleDateString('pt-BR')}.</p>}
                {!form.doctorId && <label className="nv-label">Quantidade de vagas<input className="nv-input" type="number" min={1} max={20} value={vacancyCount}
                  onChange={event => setVacancyCount(Math.max(1, Number(event.target.value)))}/></label>}
              </div>}
            </div>
            </fieldset>
            {!simpleEditor && form.id && <MasterShiftOrigin ids={[form.id]} date={form.date} canEdit={canEditSchedule && canCreateSchedule}
              onEditRule={editMasterRule} editingOccurrence/>}
            {!simpleEditor && canDeleteSchedule && existingPost && !existingPost.cancelled && !coveragePreview && <button type="button"
              className="min-h-10 rounded text-sm font-medium text-danger hover:underline" onClick={() => setCancelCoverageOpen(true)}>Cancelar posto</button>}
          </ShiftFormSection>}
          {showFinancialSection && (!reviewingEmployment || showAgreementFields) && <ShiftFormSection title="Dados financeiros" sectionRef={financialSection} summary={summaryCents == null ? undefined : formatShiftMoney(summaryCents)}>
            {showAgreementFields && (rateQuery.ready
              ? <ShiftAgreementFields canChangeFrequency={canPerformAction(store.currentUser, 'financeiro', 'shift_terms')} draft={effectiveDraft} onChange={setAgreementDraft} rate={formRate} previous={priorAgreementShift}
                dueFor={form} minutes={formMinutes} allowResize={mayResizeAgreement} mayRefresh={Boolean(mayResizeAgreement
                  && openedShift?.approvalStartedAt && Date.parse(openedShift.approvalStartedAt) > referenceTime)} />
              : <div className="space-y-1 text-sm text-text-muted" role="status">
                <p>{rateQuery.error || 'Consultando valores padrão…'}</p>
                {rateQuery.error && <button type="button" className="text-primary underline" onClick={rateQuery.reload}>Tentar novamente</button>}
              </div>)}
            {!reviewingEmployment && !simpleEditor && canSeeFinancial && openedShift && hasStoredFinancial && <>
              <ShiftFinancialDetails shift={openedShift} showAgreement={!showAgreementFields || !rateQuery.ready} />
              <ShiftPaymentHistory key={openedShift.id} shiftId={openedShift.id} />
              {openedShift.employmentType === 'pj' && (openedShift.doctorId || openedShift.paymentAgreement) && <Link className="nv-button-secondary" href={'/financeiro?' + new URLSearchParams({ period: 'all', shiftId: openedShift.id })}>Abrir ficha no financeiro</Link>}
            </>}
          </ShiftFormSection>}
          {!reviewingEmployment && !simpleEditor && openedShift && canApproveSchedule &&
            <button type="button" className="min-h-10 text-sm font-medium text-primary underline"
              onClick={() => editGuard.transition(() => setSelectionShift(openedShift))}>Ver candidaturas e trocas</button>}
          {!reviewingEmployment && !simpleEditor && openedShift && <section aria-label="Intervalos e aprovações" className="space-y-2 border-t border-border py-3">
            {!openedShift.coveragePost && <p className="text-sm text-text-secondary">{openedShift.status === 'open' ? scheduleVacancy(openedShift, filterContext).label : statusLabels[openedShift.status]}</p>}
            {openedShift.doctorId && openedShift.approvalSource && <p className="text-sm text-text-secondary">{shiftApprovalLabels[openedShift.approvalSource]}</p>}
            {openedShift.approvalSource === 'automatic' && <p className="text-xs text-text-secondary">{automaticShiftApprovalMessage}</p>}
            {siblings.length > 1 && <ul className="divide-y divide-border text-sm">
              {siblings.filter(item => item.status !== 'cancelled' && item.id !== form.id).sort((a,b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)).map(item =>
                <li key={item.id}><button type="button" className="flex min-h-10 w-full flex-wrap justify-between gap-x-2 rounded py-2 text-left hover:bg-state-hover"
                  onClick={() => {
                    const segment = panelCoverage && panelCoverage.segments.find(candidate => candidate.shift?.id === item.id);
                    if (segment) selectCoverage(segment);
                  }}>
                  <span>{item.doctorId ? doctors.find(doctor => doctor.id === item.doctorId)?.name || 'Médico escalado' : scheduleVacancy(item, filterContext).label}</span>
                  <span className="tabular-nums text-text-secondary">{item.startTime}–{item.endTime}{item.approvalSource && item.doctorId && ` · ${shiftApprovalLabels[item.approvalSource]}`}</span>
                </button></li>)}
            </ul>}
            {openedShift.doctorId && openedShift.approvalSource === 'pending' && openedShift.status !== 'cancelled'
              && canEditSchedule && canPerformAction(store.currentUser, 'escala', 'approve_shift') && <button type="button"
              className="min-h-10 text-sm font-medium text-primary underline" onClick={() => setConfirmAdministrative(openedShift)}>Aprovar pelo administrativo</button>}
          </section>}
        </div>
        {requestRetroReason && endedShift && canSaveShift && <label className="nv-label">Justificativa da edição retroativa
          <span className="mt-1 block text-xs font-normal text-text-secondary">O plantão já terminou. A justificativa será registrada no histórico.</span>
          <textarea className="nv-input" required rows={2} minLength={3} maxLength={1000} value={retroReason}
            onChange={event => setRetroReason(event.target.value)}/>
        </label>}
        {formError && <p role="alert" className="nv-feedback text-danger">{formError}</p>}
      </form>
    </Dialog>}
    {cancelCoverageOpen && openedShift?.coveragePost && <Dialog variant="confirmation" confirmationTone="danger" title="Cancelar posto previsto?" onClose={() => setCancelCoverageOpen(false)} closeDisabled={store.saving}
      footer={<div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="nv-button-secondary" disabled={store.saving} onClick={() => setCancelCoverageOpen(false)}>Voltar</button>
        <button type="button" className="nv-button" disabled={store.saving || !canDeleteSchedule} onClick={() => void editGuard.run(async () => {
          const ok = await store.cancelCoverage(openedShift);
          setCancelCoverageOpen(false);
          if (ok) setForm(null);
          else setFormError(useStore.getState().error || 'Não foi possível cancelar o posto.');
        })}>Confirmar cancelamento</button>
      </div>}>
      <p className="text-sm text-text-secondary">As alocações e os intervalos sem médico desse posto serão canceladas. O histórico ficará disponível.</p>
    </Dialog>}
    {sectorEditorOpen && form && formUnit && <SectorEditorDialog scheduleContext unit={formUnit} organizationName={activeOrganization?.name || ''} specialties={formSpecialties}
      initialSpecialty={formSpecialties.includes(form.specialty || '') ? form.specialty : undefined}
      initialPeriod={{ kind: coverageKind, startTime: form.startTime, endTime: form.endTime, requiredDoctors: 1 }}
      onClose={() => setSectorEditorOpen(false)} onSaved={selectCreatedSector}/>}
    {recurringPreview && <Dialog title="Revisar plantões recorrentes" onClose={() => !store.saving && setRecurringPreview(null)}
      footer={<div className="flex flex-wrap justify-end gap-2"><button type="button" className="nv-button-secondary" disabled={store.saving} onClick={() => setRecurringPreview(null)}>Voltar à edição</button><AsyncButton busy={store.saving} type="button" className="nv-button" disabled={store.saving || !canCreateSchedule} onClick={() => void confirmRecurrence()}>Confirmar criação</AsyncButton></div>}>
      <div className="space-y-3">
        <p className="text-sm font-semibold">{recurringPreview.inputs.length} postos em {recurringPreview.dates.length} datas</p>
        {canSeeFinancial && <p className="text-sm text-text-secondary">{recurringPreview.cents == null ? 'Sem valor combinado' : `${formatShiftMoney(recurringPreview.cents)} por plantão`}{recurringPreview.inputs[0]?.agreement && ` · ${paymentFrequencyLabels[recurringPreview.inputs[0].agreement.frequency]}`}. Cada plantão terá seu próprio registro.</p>}
        <ul className="grid gap-2 sm:grid-cols-2">{recurringPreview.dates.map(day => <li key={day} className="rounded-lg border border-border px-3 py-2 text-sm"><strong>{formatDay(day)}</strong> <span className="text-text-muted">· {recurringPreview.countPerDate} {recurringPreview.countPerDate === 1 ? 'posto' : 'postos'}</span></li>)}</ul>
        {recurringError && <p role="alert" className="text-sm text-danger">{recurringError}</p>}
      </div>
    </Dialog>}
    {historyTarget && canReadHistory && <ScheduleHistory
      key={historyTarget.shiftId} intervals={form && record ? roster : undefined} canSeeFinancial={canSeeFinancial}
      onInterval={shiftId => setHistoryTarget({ shiftId })} organization={orgId} unitId={unitId} sectorIds={sectorIds} shiftId={historyTarget.shiftId} units={units} sectors={sectors} shifts={shifts} onClose={() => setHistoryTarget(null)}/>}
    {selectionShift && <Dialog title="Candidaturas e histórico do plantão" hasUnsavedChanges={editGuard.hasDirty} onClose={() => editGuard.transition(() => setSelectionShift(null))}>
      <ShiftSelectionPanel organization={orgId} shiftId={selectionShift.id} onChanged={() => {
        setOpportunityRevision(value => value + 1);
        void store.refreshWorkspace().catch(() => {
          setPageError('Decisão registrada. Recarregue a página para atualizar a escala.');
        });
      }}/>
      <PresencePanel shiftId={selectionShift.id}/>
    </Dialog>}
    {confirmAdministrative && <ShiftApprovalDialog shift={confirmAdministrative} onClose={() => setConfirmAdministrative(null)}
      onSaved={async () => {
        setConfirmAdministrative(null);
        try { await refreshMasterShifts(); }
        catch { notify.warning('Atualize a página para consultar a aprovação.'); }
      }}/>}
    </ShiftWorkspace>

  </div>
  </ScheduleLabelProvider>;
}

function ScheduleRoute() {
  const organization = useStore(state => state.activeOrganizationId);
  const params = useSearchParams();
  return <Schedule key={organization + '?' + params.toString()} params={params} />;
}

export default function SchedulePage() {
  return <AccessGuard requiredPermission="escala"><ScheduleEditBoundary><Suspense fallback={<p role="status">Carregando escala…</p>}><ScheduleRoute /></Suspense></ScheduleEditBoundary></AccessGuard>;
}
