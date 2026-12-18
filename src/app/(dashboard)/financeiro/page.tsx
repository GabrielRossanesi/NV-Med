'use client';

import { useResultsMotion } from '@/components/useResultsMotion';
import AsyncButton from '@/components/AsyncButton';
import Link from 'next/link';
import { financeState, financeStateLabels, paymentBalance, saoPauloDate, type FinanceState } from '@/lib/financeState';

import { scheduleVacancy } from '@/lib/scheduleCalendar';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Banknote,
  ChevronDown,
  SlidersHorizontal,
  Building2,
  CheckCircle2,
  Columns3,
  Download,
  List,
  ReceiptText,
  RotateCcw,
  WalletCards,
} from 'lucide-react';
import Dialog from '@/components/Dialog';
import BillingNav from '@/components/finance/BillingNav';
import DoctorBankingPanel from '@/components/DoctorBankingPanel';
import ShiftCashPaymentFields from '@/components/schedule/ShiftCashPaymentFields';
import ShiftPaymentMovements from '@/components/schedule/ShiftPaymentMovements';
import { readCashPayment, registerShiftPayment } from '@/lib/shiftCashPayment';
import { notify } from '@/lib/notifications';
import ShiftRecordSummary from '@/components/schedule/ShiftRecordSummary';
import { ShiftAgreementFields, ShiftFinancialDetails, ShiftPaymentHistory, useShiftRates } from '@/components/schedule/ShiftFinancialDetails';
import { createClient } from '@/lib/supabase/client';
import type { ReportCatalog } from '@/lib/shiftReport';
import { localDate, paymentFrequencyLabels } from '@/lib/scheduling';
import { canEditPermission, canViewPermission } from '@/lib/permissions';
import { buildAgreementSelection, chooseShiftRate, initialAgreementDraft } from '@/lib/shiftPricing';
import { useStore } from '@/store/useStore';
import { useWorkspacePeriod } from '@/components/WorkspaceDataBoundary';
import type { Doctor, Organization, PaymentFrequency, PaymentStatus, Sector, Shift, Unit } from '@/types';

type PeriodMode = 'week' | 'month' | 'all';
type FinanceView = 'list' | 'kanban';
type PaymentFilter = FinanceState | 'unpaid' | '';

const paymentStatusLabels: Record<PaymentStatus, string> = { pending: 'Pendente', paid: 'Pago' };

function addDays(value: string, amount: number) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + amount);
  return localDate(date);
}

function periodBounds(mode: PeriodMode, reference: string) {
  if (mode === 'all') return { start: '', end: '' };
  const date = new Date(`${reference}T12:00:00`);
  if (mode === 'week') {
    const start = addDays(reference, -((date.getDay() + 6) % 7));
    return { start, end: addDays(start, 6) };
  }
  const start = `${reference.slice(0, 7)}-01`;
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  return { start, end: `${reference.slice(0, 7)}-${String(lastDay).padStart(2, '0')}` };
}

function displayDate(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR');
}

function money(value: number) {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function recordFinanceState(shift: Shift, today: string): FinanceState {
  return !shift.doctorId && shift.status !== 'cancelled' ? 'unassigned' : financeState(shift, today);
}

function PaymentRecordDialog({ shift, vacancyLabel, organization, unit, sector, doctor, onClose }: {
  shift: Shift; vacancyLabel?: string; organization?: Organization; unit?: Pick<Unit, 'name'>; sector?: Pick<Sector, 'name' | 'coveragePeriods' | 'defaultStartTime' | 'defaultEndTime' | 'requiredDoctors'>; doctor?: Pick<Doctor, 'name' | 'specialty'>; onClose: () => void;
}) {
  const { currentUser, saving, updateShiftAgreement } = useStore();
  const [settlementBusy, setSettlementBusy] = useState(false);
  const [openedAt] = useState(Date.now);
  const [view, setView] = useState<'details' | 'agreement' | 'settlement' | 'adjustment'>('details');
  const [draft, setDraft] = useState(() => initialAgreementDraft(shift));
  const [baseline, setBaseline] = useState(shift);
  const [settlementId, setSettlementId] = useState('');
  const [error, setError] = useState('');
  const paid = shift.paymentStatus === 'paid';
  const canEdit = canEditPermission(currentUser, 'financeiro');
  const canAdjust = canEdit && canEditPermission(currentUser, 'configuracoes');
  const adjustment = view === 'adjustment';
  const canEditAgreement = canEdit && !paid && shift.paidAmount == null && !shift.paidAt
    && shift.approvalSource !== 'doctor' && shift.approvalSource !== 'legacy' && !['cancelled', 'completed'].includes(shift.status);
  const editingAgreement = (canEditAgreement && view === 'agreement') || (paid && canAdjust && adjustment);
  const { rates, ready, error: rateError, reload } = useShiftRates(shift.organizationId, true);
  const rate = chooseShiftRate(rates, shift, sector, doctor?.specialty);

  function openView(next: typeof view) {
    setError('');
    setDraft(initialAgreementDraft(shift));
    setBaseline(shift);
    if (next === 'settlement') setSettlementId(crypto.randomUUID());
    setView(next);
  }

  async function saveAgreement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingAgreement || !ready || saving) return;
    setError('');
    try {
      const selection = buildAgreementSelection(draft, rate, baseline, adjustment);
      if (!selection) return setError('Altere a modalidade ou selecione como definir o valor acordado.');
      if (await updateShiftAgreement(shift.id, selection, adjustment)) openView('details');
      else setError(useStore.getState().error || 'Não foi possível salvar o acordo.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Confira o acordo financeiro.'); }
  }

  async function refreshSettlement() {
    try { await useStore.getState().refreshWorkspace(); }
    catch { notify.warning('Atualize a página para consultar o pagamento.', { withinDialog: true }); }
  }

  async function saveSettlement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || settlementBusy || saving || !shift.doctorId || baseline.paymentAmount == null) return;
    setError('');
    const fields = new FormData(event.currentTarget);
    setSettlementBusy(true);
    const finish = notify.saving();
    try {
      await registerShiftPayment(shift.id, await readCashPayment(fields, shift.organizationId, settlementId));
      await refreshSettlement();
      openView('details');
      notify.success('Pagamento registrado.', { withinDialog: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível registrar o pagamento.');
    } finally {
      finish();
      setSettlementBusy(false);
    }
  }

  return <Dialog title="Ficha financeira do plantão" onClose={() => { if (!saving && !settlementBusy) onClose(); }} closeDisabled={settlementBusy}>
    <div className="space-y-4">
      <ShiftRecordSummary shift={shift} vacancyLabel={vacancyLabel} organization={organization?.name} unit={unit?.name} sector={sector?.name} doctor={doctor?.name} />
      <ShiftFinancialDetails shift={shift} showAgreement={!editingAgreement} />
      {shift.employmentType === 'pj' && shift.doctorId && canViewPermission(currentUser, 'dados_bancarios') && <DoctorBankingPanel key={shift.doctorId} doctor={shift.doctorId}/>}
      {view === 'details' && <div className="flex flex-wrap gap-2">
        {canEditAgreement && <>
          <button type="button" className="nv-button-secondary" onClick={() => openView('agreement')}>Editar acordo</button>
        </>}
        {canEdit && shift.doctorId && paymentBalance(shift) > 0 && <button type="button" className="nv-button"
          onClick={() => openView('settlement')}>Registrar pagamento</button>}
        {paid && canAdjust && <button type="button" className="nv-button-secondary" onClick={() => openView('adjustment')}>Ajuste administrativo</button>}
      </div>}
      {editingAgreement && <form className="space-y-3" onSubmit={saveAgreement}>
        {adjustment && <p className="rounded-lg bg-warning/10 p-3 text-sm text-warning">Corrija o valor acordado com justificativa. A baixa registrada, a modalidade e o valor efetivamente pago são preservados.</p>}
        {ready ? <ShiftAgreementFields draft={draft} onChange={setDraft} rate={rate} previous={baseline} adjustment={adjustment} mayRefresh={!adjustment && Boolean(shift.approvalStartedAt
          && Date.parse(shift.approvalStartedAt) > openedAt && shift.approvalSource !== 'doctor' && shift.approvalSource !== 'legacy'
          && shift.paidAmount == null && !shift.paidAt)} /> : <p role="status" className="text-sm text-text-muted">{rateError || 'Consultando valores padrão…'}{rateError && <button type="button" className="ml-2 text-primary underline" onClick={reload}>Tentar novamente</button>}</p>}
        <div className="flex flex-wrap justify-end gap-2"><button type="button" className="nv-button-secondary" disabled={saving} onClick={() => openView('details')}>Cancelar</button><AsyncButton busy={saving} className="nv-button" disabled={!ready || saving}>{adjustment ? 'Registrar ajuste' : 'Salvar acordo'}</AsyncButton></div>
      </form>}
      {view === 'settlement' && canEdit && <form className="space-y-3" onSubmit={saveSettlement}>
        <ShiftCashPaymentFields amount={paymentBalance(shift)}/>
        <div className="flex flex-wrap justify-end gap-2"><button type="button" className="nv-button-secondary" disabled={saving} onClick={() => openView('details')}>Cancelar</button><AsyncButton busy={settlementBusy} className="nv-button" disabled={saving || settlementBusy}>Salvar pagamento</AsyncButton></div>
      </form>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <ShiftPaymentMovements key={JSON.stringify([shift.id, shift.paidAmount, shift.paidAt])}
        shiftId={shift.id} canReverse={canAdjust} onChanged={refreshSettlement}/>
      <ShiftPaymentHistory key={JSON.stringify([shift.id, shift.paymentAgreement?.changed_at, shift.paidAt, shift.paymentNote])} shiftId={shift.id} />
    </div>
  </Dialog>;
}

function FinancePageContent({ params }: { params: URLSearchParams }) {
  const store = useStore();
  const month = params.get('month') || '';
  const initialFrequency = params.get('frequency');
  const initialStatus = params.get('status');
  const [periodMode, setPeriodMode] = useState<PeriodMode>(params.get('period') === 'all' ? 'all' : 'month');
  const [reference, setReference] = useState(/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month + '-01' : localDate());
  const [unitId, setUnitId] = useState('');
  const [sectorId, setSectorId] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [frequency, setFrequency] = useState<PaymentFrequency | ''>(initialFrequency === 'on_delivery' || initialFrequency === 'monthly' ? initialFrequency : '');
  const [paymentStatus, setPaymentStatus] = useState<PaymentFilter>(initialStatus === 'unpaid' ? initialStatus : '');
  const [view, setView] = useState<FinanceView>('list');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilterCount = [unitId, sectorId, specialty, frequency, paymentStatus].filter(Boolean).length;
  const requestedShift = params.get('shiftId');
  const [editingId, setEditingId] = useState<string | null>(requestedShift);
  const orgId = store.activeOrganizationId;
  const organization = store.organizations.find(item => item.id === orgId);
  const bounds = periodBounds(periodMode, reference);
  useWorkspacePeriod('main',bounds.start?{start:bounds.start,end:bounds.end}:null);
  const today = saoPauloDate();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const vacancyLabel = (shift: Shift) => shift.status === 'open' && !shift.doctorId
    ? scheduleVacancy(shift, { now }).label : undefined;

  const [catalog, setCatalog] = useState<ReportCatalog | null>(null);
  useEffect(() => {
    let live = true;
    if (orgId) void createClient()?.rpc('nv_report_catalog', { org: orgId, financial_only: true }).then(result => {
      if (live && !result.error) setCatalog(result.data);
    });
    return () => { live = false; };
  }, [orgId]);

  const units = useMemo(() => catalog?.units || store.units.filter(item => item.organizationId === orgId), [catalog, store.units, orgId]);
  const sectors = useMemo(() => catalog?.sectors || store.sectors.filter(item => item.organizationId === orgId), [catalog, store.sectors, orgId]);
  const doctors = useMemo(() => catalog?.doctors || store.doctors.filter(item => item.organizationId === orgId), [catalog, store.doctors, orgId]);
  const organizationShifts = useMemo(() => store.shifts.filter(item => item.organizationId === orgId), [store.shifts, orgId]);
  const editing = organizationShifts.find(shift => shift.id === editingId && shift.employmentType === 'pj' && (shift.doctorId || shift.paymentAgreement));
  const specialties = useMemo(() => [...new Set([
    ...organizationShifts.map(item => item.specialty).filter(Boolean),
    ...sectors.flatMap(item => item.specialties),
  ] as string[])].sort((a, b) => a.localeCompare(b, 'pt-BR')), [organizationShifts, sectors]);

  const filteredShifts = useMemo(() => organizationShifts
    .filter(item => !requestedShift || item.id === requestedShift)
    .filter(item => item.employmentType === 'pj' && (item.doctorId || item.paymentAgreement) && (item.status !== 'cancelled' || paymentStatus === 'cancelled') && (!bounds.start || (item.date >= bounds.start && item.date <= bounds.end)))
    .filter(item => !unitId || item.unitId === unitId)
    .filter(item => !sectorId || item.sectorId === sectorId)
    .filter(item => !specialty || item.specialty === specialty)
    .filter(item => !frequency || (item.paymentFrequency || 'on_delivery') === frequency)
    .filter(item => !paymentStatus || (item.paymentAmount != null && (paymentStatus === 'unpaid' ? item.doctorId && (item.paymentStatus !== 'paid' || paymentBalance(item) > 0) : recordFinanceState(item, today) === paymentStatus)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)), [organizationShifts, requestedShift, bounds.start, bounds.end, unitId, sectorId, specialty, frequency, paymentStatus, today]);

  const results = useResultsMotion(filteredShifts, view);
  const assigned = filteredShifts.filter(item => Boolean(item.doctorId));
  const vacancies = filteredShifts.filter(item => !item.doctorId);
  const total = assigned.reduce((sum, item) => sum + (item.paymentAmount || 0), 0);
  const paid = assigned.filter(item => item.paymentStatus === 'paid').reduce((sum, item) => sum + (item.paidAmount ?? item.paymentAmount ?? 0), 0);
  const pending = assigned.reduce((sum, item) => sum + paymentBalance(item), 0);
  const onDelivery = assigned.filter(item => (item.paymentFrequency || 'on_delivery') === 'on_delivery');
  const monthly = assigned.filter(item => item.paymentFrequency === 'monthly');
  const visibleSectors = sectors.filter(item => !unitId || item.unitId === unitId);

  function resetFilters() {
    setUnitId('');
    setSectorId('');
    setSpecialty('');
    setFrequency('');
    setPaymentStatus('');
  }

  const allDates = filteredShifts.map(item => item.date);
  const reportParams = new URLSearchParams(Object.fromEntries(Object.entries({
    empresa: orgId, inicio: bounds.start || allDates[0] || today, fim: bounds.end || allDates.at(-1) || today,
    unidade: unitId, posto: sectorId, especialidade: specialty, modalidade: frequency, pagamento: paymentStatus, plantao: requestedShift || '',
  }).filter(([, value]) => value)));

  function shiftContext(shift: Shift) {
    return {
      doctor: doctors.find(item => item.id === shift.doctorId),
      unit: units.find(item => item.id === shift.unitId),
      sector: sectors.find(item => item.id === shift.sectorId),
    };
  }

  return (
    <>
      <div className="space-y-6 max-md:space-y-4 animate-in fade-in duration-300">
        <header className="flex flex-wrap items-end justify-between gap-4 max-md:gap-2.5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Gestão financeira</p>
            <h1 className="nv-page-title mt-2 flex items-center gap-2"><WalletCards className="h-6 w-6 text-primary"/>Repasses PJ</h1>
            <p className="mt-1 text-sm text-text-muted">Concilie valores por unidade, setor e especialidade de {organization?.name || 'sua empresa'}.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canEditPermission(store.currentUser, 'configuracoes') && <Link className="nv-button-secondary max-md:min-h-10 max-md:px-2.5 max-md:text-xs" href="/financeiro/configuracao">Regras de vencimento</Link>}
            <Link className="nv-button-secondary max-md:min-h-10 max-md:px-2.5 max-md:text-xs" href="/configuracoes/valores-plantoes">Valores de plantões</Link>
            {requestedShift && <Link className="nv-button-secondary max-md:min-h-10 max-md:px-2.5 max-md:text-xs" href="/financeiro">Ver todos os pagamentos</Link>}
            <Link className="nv-button max-md:min-h-10 max-md:px-2.5 max-md:text-xs" href={`/financeiro/relatorio?${reportParams}`}><Download size={16}/>Relatório e exportação</Link>
          </div>
        </header>
        <BillingNav active="payable"/>

        {!canEditPermission(store.currentUser, 'financeiro') && <div className="flex items-center gap-2 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-text-secondary"><ReceiptText size={16} className="shrink-0 text-primary"/><span><strong className="font-semibold text-text-primary">Acesso somente para consulta.</strong> Você pode visualizar e exportar os dados financeiros, sem alterar valores ou pagamentos.</span></div>}

        <section aria-label="Filtros financeiros" className="nv-panel min-w-0 p-4 max-md:p-3">
          <button type="button" aria-expanded={filtersOpen} aria-controls="finance-filter-fields"
            onClick={() => setFiltersOpen(open => !open)}
            className="flex min-h-11 w-full items-center gap-2 rounded-lg text-left md:hidden">
            <SlidersHorizontal size={17} aria-hidden="true" className="shrink-0 text-primary"/>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">Filtros</span>
              <span className="block text-xs text-text-muted">
                {periodMode === 'week' ? 'Semanal' : periodMode === 'month' ? 'Mensal' : 'Todos os períodos'}
                {activeFilterCount > 0 && ` · ${activeFilterCount} ${activeFilterCount === 1 ? 'filtro ativo' : 'filtros ativos'}`}
              </span>
            </span>
            <ChevronDown size={16} aria-hidden="true" className={`shrink-0 text-text-muted ${filtersOpen ? 'rotate-180' : ''}`}/>
          </button>
          <div id="finance-filter-fields" className={filtersOpen ? 'min-w-0 max-md:mt-2' : 'hidden min-w-0 md:block'}>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-6">
              <label className="nv-label">Período<select className="nv-input" value={periodMode} onChange={event => setPeriodMode(event.target.value as PeriodMode)}><option value="week">Semanal</option><option value="month">Mensal</option><option value="all">Todos os períodos</option></select></label>
              <label className="nv-label">Referência<input className="nv-input" disabled={periodMode === 'all'} type={periodMode === 'week' ? 'date' : 'month'} value={periodMode === 'week' ? reference : reference.slice(0, 7)} onChange={event => setReference(periodMode === 'week' ? event.target.value : `${event.target.value}-01`)}/></label>
              <label className="nv-label">Unidade<select className="nv-input" value={unitId} onChange={event => { setUnitId(event.target.value); setSectorId(''); }}><option value="">Todas</option>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</select></label>
              <label className="nv-label">Setor<select className="nv-input" value={sectorId} onChange={event => setSectorId(event.target.value)}><option value="">Todos</option>{visibleSectors.map(sector => <option key={sector.id} value={sector.id}>{sector.name}</option>)}</select></label>
              <label className="nv-label">Especialidade<select className="nv-input" value={specialty} onChange={event => setSpecialty(event.target.value)}><option value="">Todas</option>{specialties.map(item => <option key={item} value={item}>{item}</option>)}</select></label>
              <button type="button" className="nv-button-secondary self-end" onClick={resetFilters}><RotateCcw size={15}/>Limpar filtros</button>
            </div>
            <div className="mt-3 grid gap-3 border-t border-border pt-3 sm:grid-cols-2 xl:max-w-[620px]">
              <label className="nv-label">Regime de pagamento<select className="nv-input" value={frequency} onChange={event => setFrequency(event.target.value as PaymentFrequency | '')}><option value="">À vista e mensal</option>{Object.entries(paymentFrequencyLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label className="nv-label">Situação<select className="nv-input" value={paymentStatus} onChange={event => setPaymentStatus(event.target.value as PaymentFilter)}>
                <option value="">Todos os pagamentos ativos</option>
                <option value="unpaid">Aguardando pagamento</option>
                {Object.entries(financeStateLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
            </div>
          </div>
        </section>

        <section className="grid overflow-hidden nv-panel sm:grid-cols-2 xl:grid-cols-5" aria-label="Resumo financeiro">
          <div className="p-5"><p className="text-xs text-text-muted">Total previsto</p><p key={money(total)} className="mt-2 text-xl font-semibold nv-metric tabular-nums">{money(total)}</p><p className="mt-1 text-[11px] text-text-muted">{assigned.length} plantões com médico</p></div>
          <div className="border-t border-border p-5 sm:border-l sm:border-t-0"><p className="text-xs text-text-muted">Pendente</p><p key={money(pending)} className="mt-2 text-xl font-semibold nv-metric tabular-nums text-warning">{money(pending)}</p><p className="mt-1 text-[11px] text-text-muted">Aguardando conciliação</p></div>
          <div className="border-t border-border p-5 xl:border-l xl:border-t-0"><p className="text-xs text-text-muted">Pago</p><p key={money(paid)} className="mt-2 text-xl font-semibold nv-metric tabular-nums text-success">{money(paid)}</p><p className="mt-1 text-[11px] text-text-muted">Baixado no período</p></div>
          <div className="border-t border-border p-5 sm:border-l xl:border-t-0"><p className="text-xs text-text-muted">À vista</p><p key={onDelivery.length} className="mt-2 text-xl font-semibold nv-metric tabular-nums">{onDelivery.length}</p><p className="mt-1 text-[11px] text-text-muted">{money(onDelivery.reduce((sum, item) => sum + (item.paymentAmount || 0), 0))}</p></div>
          <div className="border-t border-border p-5 xl:border-l xl:border-t-0"><p className="text-xs text-text-muted">Mensal</p><p key={monthly.length} className="mt-2 text-xl font-semibold nv-metric tabular-nums">{monthly.length}</p><p className="mt-1 text-[11px] text-text-muted">{money(monthly.reduce((sum, item) => sum + (item.paymentAmount || 0), 0))}</p></div>
        </section>
        {vacancies.length > 0 && <p className="text-sm text-text-muted">{vacancies.length} {vacancies.length === 1 ? 'posto sem alocação com condição financeira registrada' : 'postos sem alocação com condições financeiras registradas'}. Entram nos totais quando um médico for vinculado.</p>}

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
          <div><h2 className="font-semibold">Conciliação do período</h2><p className="mt-1 text-sm text-text-muted">{bounds.start ? `${displayDate(bounds.start)} – ${displayDate(bounds.end)}` : 'Todos os períodos'} · dados exclusivos da empresa ativa.</p></div>
          <div className="nv-segment self-start" role="group" aria-label="Modo de exibição">
            <button type="button" onClick={() => setView('list')} aria-pressed={view === 'list'} className="inline-flex items-center justify-center gap-2"><List size={15}/>Lista</button>
            <button type="button" onClick={() => setView('kanban')} aria-pressed={view === 'kanban'} className="inline-flex items-center justify-center gap-2"><Columns3 size={15}/>Kanban</button>
          </div>
        </div>

        {view === 'list' ? (
          <div ref={results} className="overflow-hidden nv-panel">
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tabela de repasses">
              <table className="w-full min-w-[980px] text-left text-sm">
                <thead className="border-b border-border bg-surface-muted font-semibold uppercase tracking-wide text-text-secondary"><tr><th className="px-4 py-3">Data</th><th className="px-4 py-3">Médico</th><th className="px-4 py-3">Unidade · setor</th><th className="px-4 py-3">Especialidade</th><th className="px-4 py-3">Regime</th><th className="px-4 py-3 text-right">Valor</th><th className="px-4 py-3">Situação</th><th className="px-4 py-3 text-right">Ficha</th></tr></thead>
                <tbody className="divide-y divide-border">{filteredShifts.map(shift => { const { doctor, unit, sector } = shiftContext(shift); const status = recordFinanceState(shift, today); return <tr key={shift.id} className="transition hover:bg-state-hover"><td className="px-4 py-3"><span className="block font-medium tabular-nums">{displayDate(shift.date)}</span><span className="text-xs text-text-muted">{shift.startTime}–{shift.endTime}</span></td><td className="px-4 py-3"><span className="block font-medium">{doctor?.name || (shift.doctorId ? 'Médico' : vacancyLabel(shift) || 'Sem médico atribuído')}</span><span className="text-xs text-text-muted">{doctor ? `${doctor.crm}-${doctor.crmUf}` : ''}</span></td><td className="px-4 py-3"><span className="block max-w-48 truncate font-medium">{unit?.name || 'Unidade'}</span><span className="text-xs text-text-muted">{sector?.name || shift.sector || 'Setor'}</span></td><td className="px-4 py-3 text-text-secondary">{shift.specialty || '—'}</td><td className="px-4 py-3"><span className="rounded-md bg-surface-muted px-2 py-1 text-xs font-medium">{paymentFrequencyLabels[shift.paymentFrequency || 'on_delivery']}</span></td><td className="px-4 py-3 text-right font-semibold tabular-nums">{shift.paymentAmount == null ? 'Não definido' : money(shift.paymentAmount)}</td><td className="px-4 py-3"><span className={`inline-flex items-center gap-1.5 text-xs font-medium ${status === 'paid' ? 'text-success' : 'text-warning'}`}>{status === 'paid' ? <CheckCircle2 size={14}/> : <ReceiptText size={14}/>} {shift.paymentAmount == null && shift.doctorId ? 'Sem valor definido' : financeStateLabels[status]}</span>{shift.doctorId && shift.paymentDueDate && <span className="block text-xs text-text-muted">Vence em {displayDate(shift.paymentDueDate)}</span>}{shift.paidAmount !== undefined && <span className="block text-xs text-text-muted">{money(shift.paidAmount)} pagos</span>}</td><td className="px-4 py-3 text-right"><button type="button" disabled={store.saving} onClick={() => setEditingId(shift.id)} className="text-xs font-semibold text-primary hover:underline">Ver ficha</button></td></tr>; })}</tbody>
              </table>
            </div>
            {!filteredShifts.length && <div className="py-16 text-center"><Banknote className="mx-auto h-6 w-6 text-text-muted"/><p className="mt-3 text-sm font-medium">Nenhum pagamento neste recorte</p><p className="mt-1 text-xs text-text-muted">Ajuste o período ou os filtros para consultar outros plantões.</p></div>}
          </div>
        ) : (
          <div ref={results} className="grid gap-5 xl:grid-cols-2">
            {(['pending', 'paid', ...(vacancies.length ? ['unassigned'] as const : [])] as const).map(status => { const items = status === 'unassigned' ? vacancies : assigned.filter(item => status === 'paid' ? item.paymentStatus === 'paid' && paymentBalance(item) === 0
              : item.paymentStatus !== 'paid' || paymentBalance(item) > 0); return <section key={status} className="overflow-hidden nv-panel"><header className="flex items-center justify-between border-b border-border px-4 py-3"><div><h3 className="font-semibold">{status === 'unassigned' ? financeStateLabels.unassigned : paymentStatusLabels[status]}</h3><p className="mt-0.5 text-xs text-text-muted">{items.length} registros · {money(items.reduce((sum, item) => sum + (item.paymentAmount || 0), 0))}</p></div><span className={`h-2.5 w-2.5 rounded-full ${status === 'paid' ? 'bg-success' : 'bg-warning'}`}/></header><div className="max-h-[680px] divide-y divide-border overflow-y-auto">{items.map(shift => { const { doctor, unit, sector } = shiftContext(shift); return <article key={shift.id} className="p-4 transition hover:bg-state-hover"><div className="flex items-start justify-between gap-4"><div className="min-w-0"><p className="truncate text-sm font-semibold">{doctor?.name || (shift.doctorId ? 'Médico' : vacancyLabel(shift) || 'Sem médico atribuído')}</p><p className="mt-1 truncate text-xs text-text-muted">{unit?.name} · {sector?.name || shift.sector}</p></div><p className="shrink-0 font-semibold tabular-nums">{shift.paymentAmount == null ? 'Não definido' : money(shift.paymentAmount)}</p></div><div className="mt-3 flex flex-wrap items-center gap-2 text-xs"><span className="rounded bg-surface-muted px-2 py-1">{displayDate(shift.date)}</span><span className="rounded bg-surface-muted px-2 py-1">{shift.specialty || 'Sem especialidade'}</span><span className="rounded bg-primary/10 px-2 py-1 font-medium text-primary">{paymentFrequencyLabels[shift.paymentFrequency || 'on_delivery']}</span></div><button type="button" disabled={store.saving} onClick={() => setEditingId(shift.id)} className="mt-4 text-xs font-semibold text-primary hover:underline">Ver ficha financeira</button></article>; })}{!items.length && <p className="px-4 py-12 text-center text-sm text-text-muted">Nenhum item nesta etapa.</p>}</div></section>; })}
          </div>
        )}

        {editing && <PaymentRecordDialog key={editing.id} vacancyLabel={vacancyLabel(editing)} shift={editing} organization={organization}
          {...shiftContext(editing)} onClose={() => setEditingId(null)} />}

        <p className="flex items-center gap-2 text-xs text-text-muted"><Building2 size={14}/>{organization?.name || 'Empresa'} · o acesso e as exportações respeitam o cliente selecionado.</p>
      </div>
    </>
  );
}

function FinanceRoute() {
  const params = useSearchParams();
  const { currentUser, activeOrganizationId } = useStore();
  if (!canViewPermission(currentUser, 'financeiro')) return <p className="nv-panel p-5 text-sm">Seu perfil não tem acesso ao financeiro desta empresa.</p>;
  return <FinancePageContent key={activeOrganizationId + '?' + params.toString()} params={params} />;
}

export default function FinancePage() {
  return <Suspense fallback={<p role="status">Carregando financeiro…</p>}><FinanceRoute /></Suspense>;
}
