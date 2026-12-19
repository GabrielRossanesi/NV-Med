'use client';

import { SingleSelect } from '@/components/selection/Select';
import { LoadingRows } from '@/components/LoadingState';
import AsyncButton from '@/components/AsyncButton';
import { useConfirmation } from '@/components/ConfirmationProvider';

import { useEffect, useState } from 'react';
import { ArrowRightLeft, History, Users } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { portalError } from '@/lib/doctorPortal';
import { notify } from '@/lib/notifications';
import { employmentLabel, employmentLabels, paymentFrequencyLabels } from '@/lib/scheduling';
import { canEditPermission, canPerformAction } from '@/lib/permissions';
import { useScheduleEdit, useScheduleDraft } from './ScheduleEditGuard';
import { allocationMinutes, buildRequiredPjAgreement, chooseShiftRate, formatShiftMoney, initialAgreementDraft, sectorFinanceDefaults } from '@/lib/shiftPricing';
import { useStore } from '@/store/useStore';
import { useWorkspaceOverview } from '@/components/WorkspaceOverviewProvider';
import type { EmploymentType, Shift, ShiftType } from '@/types';
import EmploymentBadge from './EmploymentBadge';
import { ShiftAgreementFields, useShiftRates } from './ShiftFinancialDetails';

type Candidate = { id: string; name: string; crm: string; uf: string };
type Opportunity = {
  id: string; shift_id: string; date: string; start_time: string; end_time: string; unit: string;
  sector: string; specialty?: string; original?: string; employment?: EmploymentType; settled?: boolean; unit_id: string; sector_id: string; shift_type: ShiftType; kind: 'vacancy' | 'exchange'; candidates: Candidate[];
};
type HistoryItem = { id: number; at: string; previous?: string; next?: string; actor?: string; previous_employment?: EmploymentType; next_employment?: EmploymentType };

function Decision({ item, organization, onSaved }: { item: Opportunity; organization: string; onSaved: () => void }) {
  const guard = useScheduleEdit();
  const confirm = useConfirmation();
  const [employment, setEmployment] = useState<EmploymentType | ''>('');
  const [draft, setDraft] = useState(() => initialAgreementDraft());
  const currentUser = useStore(state => state.currentUser);
  const sector = useStore(state => state.sectors.find(value => value.id === item.sector_id && value.organizationId === organization));
  const canEditFinance = canEditPermission(currentUser, 'financeiro');
  const rates = useShiftRates(organization, employment === 'pj' && canEditFinance);
  const [candidate, setCandidate] = useState('');
  const [employer, setEmployer] = useState('');
  const [action, setAction] = useState<'approve' | 'cancel' | null>(null);
  const busy = action !== null;
  const [error, setError] = useState('');
  useScheduleDraft(`approval:${item.id}`, JSON.stringify([candidate, employment, employer, draft]), busy, () => { setCandidate(''); setEmployment(''); setEmployer(''); setDraft(initialAgreementDraft()); });
  const candidateSpecialty = useStore(state => state.doctors.find(doctor => doctor.id === candidate && doctor.organizationId === organization)?.specialty);
  const targetShift = useStore(state => state.shifts.find(shift => shift.id === item.shift_id && shift.organizationId === organization));
  const zone = useStore(state => state.units.find(unit => unit.id === item.unit_id && unit.organizationId === organization)?.timeZone);
  const proposed: Shift = {
    id: item.shift_id, organizationId: organization, unitId: item.unit_id, sectorId: item.sector_id, doctorId: candidate,
    specialty: item.specialty, date: item.date, startTime: item.start_time, endTime: item.end_time, type: item.shift_type, status: 'confirmed',
    timeZone: targetShift?.timeZone, coveragePost: targetShift?.coveragePost,
  };
  const minutes = candidate ? allocationMinutes(proposed, targetShift?.timeZone || zone) : undefined;
  const reference = minutes == null ? undefined : chooseShiftRate(rates.rates, proposed, sector, candidateSpecialty, targetShift?.timeZone || zone);
  const frequency = sectorFinanceDefaults(rates.rates, item.sector_id).frequency;
  const agreementDraft = !draft.frequencyEdited && frequency ? { ...draft, frequency } : draft;

  function selectCandidate(next: string) {
    setCandidate(next);
    setEmployment('');
    setDraft(initialAgreementDraft());
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (!item.candidates.some(person => person.id === candidate) || !employment || item.settled || busy || !guard.check()) return;
    setError('');
    try {
      if (employment === 'pj' && (!canEditFinance || !rates.ready)) {
        throw new Error('Confirme o acordo PJ com acesso financeiro e consulte o valor padrão antes de aprovar.');
      }
      const agreement = employment === 'pj' ? buildRequiredPjAgreement(agreementDraft, reference) : null;
      const cents = agreement?.mode === 'default' ? reference?.amount_cents : agreement?.amount_cents;
      const payment = agreement && cents != null ? ` · ${formatShiftMoney(cents)} · ${paymentFrequencyLabels[agreement.frequency]}` : '';
      if (!await confirm({ title: 'Aprovar médico selecionado?', description: `${employmentLabel(employment)}${payment}`, tone: 'success', confirmLabel: 'Aprovar candidato' })) return;
      setAction('approve');
      const result = await guard.run(async () => createClient()?.rpc('nv_select_shift_candidate', {
        target: item.id, candidate, employment, employer: fields.get('employer'), agreement,
      }));
      if (!result) throw new Error('Conexão indisponível.');
      if (result.error) throw new Error(portalError(result.error));
      onSaved();
      notify.success(item.kind === 'exchange' ? 'Troca aprovada.' : 'Candidatura aprovada.', { description: 'O médico já consta na escala.', withinDialog: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível aprovar a candidatura.');
    } finally {
      setAction(null);
    }
  }
  async function cancel() {
    if (!guard.check()) return;
    if (!await confirm({ title: item.kind === 'exchange' ? 'Encerrar solicitação de troca?' : 'Encerrar candidaturas?', description: item.kind === 'exchange' ? 'O médico atual continuará responsável pelo plantão.' : 'O posto continuará sem médico atribuído.', tone: 'warning', confirmLabel: 'Encerrar solicitação' })) return;
    setAction('cancel');
    setError('');
    try {
      const result = await guard.run(async () => createClient()?.rpc('nv_cancel_shift_opportunity', { target: item.id }));
      if (!result) throw new Error('Conexão indisponível.');
      if (result.error) throw new Error(portalError(result.error));
      onSaved();
      if (item.kind === 'exchange') notify.success('Solicitação de troca encerrada.', { withinDialog: true });
      else notify.info('Candidaturas encerradas.', { description: 'O posto continua sem médico atribuído.', withinDialog: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível encerrar a troca.');
    } finally {
      setAction(null);
    }
  }
  if (!canPerformAction(currentUser, 'escala', 'approve')) return null;
  return <article><fieldset data-schedule-edit disabled={!guard.unlocked || busy} className="space-y-3 rounded-xl border border-border bg-card-bg p-4">
    <p className={'flex items-center gap-2 text-sm font-semibold ' + (item.kind === 'exchange' ? 'text-warning' : 'text-danger')}>
      {item.kind === 'exchange' ? <ArrowRightLeft size={17}/> : <Users size={17}/>}
      {item.kind === 'exchange' ? 'Troca de plantão' : 'Candidaturas para o posto'}
    </p>
    <h3 className="font-semibold">{item.unit} · {item.sector}</h3>
    <p className="text-sm text-text-muted">{item.date.split('-').reverse().join('/')} · {item.start_time}–{item.end_time}{item.specialty && ' · ' + item.specialty}</p>
    <div className="flex flex-wrap items-center gap-2 text-sm">{item.original && <span>Responsável atual · {item.original}</span>}
      <EmploymentBadge employment={item.employment} provisional={item.kind === 'vacancy'}/>
    </div>
    {item.settled && <p className="text-sm text-warning">Regularize o pagamento registrado antes de aprovar a troca.</p>}
    {item.candidates.length === 0 ? <p className="text-sm text-text-muted">Nenhuma candidatura pendente.</p> : <form onSubmit={save} className="space-y-3">
      <label className="nv-label">Candidatos ({item.candidates.length})
        <SingleSelect className="nv-input" value={candidate} onChange={event => selectCandidate(event.target.value)} required>
          <option value="">Selecione um médico</option>
          {item.candidates.map(person => <option key={person.id} value={person.id}>{person.name} · CRM {person.crm}/{person.uf}</option>)}
        </SingleSelect>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="nv-label">Modalidade de contratação<SingleSelect aria-label="Modalidade de contratação" className="nv-input" required value={employment} onChange={event => {
          setEmployment(event.target.value as EmploymentType || '');
          setDraft(initialAgreementDraft());
        }}>
          <option value="">Selecione</option>{Object.entries(employmentLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </SingleSelect></label>
        <label className="nv-label">Empregador<input className="nv-input" name="employer" maxLength={150} value={employer} onChange={event => setEmployer(event.target.value)} required={employment === 'pj'}/></label>
      </div>
      {employment === 'pj' && (canEditFinance ? (rates.ready
        ? <ShiftAgreementFields draft={agreementDraft} onChange={setDraft} rate={reference} minutes={minutes} dueFor={proposed}/>
        : <p className="text-sm text-text-muted" role="status">{rates.error || 'Consultando valores padrão…'}{rates.error && <button type="button" className="ml-2 underline" onClick={rates.reload}>Tentar novamente</button>}</p>)
        : <p className="text-sm text-warning">A confirmação de um acordo PJ exige permissão financeira.</p>)}
        {candidate && !item.candidates.some(person => person.id === candidate) && <p role="status" className="text-sm text-warning">Esta candidatura não está mais disponível. Selecione outro médico.</p>}
        <AsyncButton busy={action === 'approve'} pendingLabel="Registrando…" className="nv-button" disabled={busy || !item.candidates.some(person => person.id === candidate) || item.settled || (employment === 'pj' && (!canEditFinance || !rates.ready))}>Aprovar candidato</AsyncButton>
    </form>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <AsyncButton disabled={busy} busy={action === 'cancel'} pendingLabel="Encerrando…" className="nv-button-secondary" type="button" onClick={() => void cancel()}>
      {item.kind === 'exchange' ? 'Encerrar solicitação de troca' : 'Encerrar candidaturas atuais'}
    </AsyncButton>
  </fieldset></article>;
}

export default function ShiftSelectionPanel({ organization, shiftId, scope, onChanged }: {
  organization: string; shiftId?: string; scope?: 'exchange' | 'applications'; onChanged?: () => void;
}) {
  const currentUser = useStore(state => state.currentUser);
  const canHistory = canPerformAction(currentUser, 'escala', 'history');
  const [queue, setQueue] = useState<Opportunity[] | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const { live } = useWorkspaceOverview();
  useEffect(() => {
    const client = createClient();
    let active = true;
    if (client && organization) void Promise.all([
      client.rpc('nv_shift_selection_queue', { org: organization, target: shiftId || null, scope: scope || null }),
      shiftId && canHistory ? client.rpc('nv_shift_history', { target: shiftId }) : Promise.resolve(null),
    ]).then(([opportunities, events]) => {
      if (!active) return;
      if (opportunities.error || events?.error) setError('Não foi possível carregar as candidaturas e o histórico.');
      else {
        setError('');
        setQueue(opportunities.data);
        setHistory(events?.data || []);
      }
    });
    return () => { active = false; };
  }, [organization, shiftId, scope, revision, canHistory, live.queue, live.schedule, live.directory]);
  return <section className="space-y-3">
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {!queue && !error && <LoadingRows label="Carregando candidaturas…"/>}
    {queue?.length === 0 && <p className="text-sm text-text-muted">Nenhuma oportunidade com candidaturas ou troca em andamento.</p>}
    {queue?.map(item => <Decision key={item.id} item={item} organization={organization} onSaved={() => {
      setRevision(value => value + 1);
      onChanged?.();
    }}/>)}
    {shiftId && canHistory && <div className="space-y-2 border-t border-border pt-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><History size={16}/>Histórico de responsáveis e contratações</h3>
      {history.length === 0 && <p className="text-sm text-text-muted">Nenhuma mudança de responsável registrada.</p>}
      <ul className="divide-y divide-border">{history.map(event => <li key={event.id} className="py-2 text-sm">
        <p>{event.previous || 'Sem médico atribuído'} → {event.next || 'Sem médico atribuído'}</p>
        {(event.previous_employment || event.next_employment) && <p className="text-xs text-text-secondary">{employmentLabel(event.previous_employment)} → {employmentLabel(event.next_employment)}</p>}
        <p className="text-xs text-text-muted">{new Date(event.at).toLocaleString('pt-BR')}{event.actor && ' · ' + event.actor}</p>
      </li>)}</ul>
    </div>}
  </section>;
}
