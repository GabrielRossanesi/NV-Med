'use client';

import { LoadingRows } from '@/components/LoadingState';
import AsyncButton from '@/components/AsyncButton';
import { useEffect, useState } from 'react';
import { AlertCircle, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, ClipboardList, Clock3, List, Repeat2, UserRound, XCircle } from 'lucide-react';
import Dialog from '@/components/Dialog';
import EmploymentBadge from '@/components/schedule/EmploymentBadge';
import type { EmploymentType, ShiftApproval } from '@/types';
import { shiftApprovalLabels, automaticShiftApprovalMessage, portalApprovalAction } from '@/lib/shiftApproval';
import { createClient } from '@/lib/supabase/client';
import { portalError } from '@/lib/doctorPortal';
import { notify } from '@/lib/notifications';
import PresencePanel from '@/components/schedule/PresencePanel';
import { useLocationHash } from '@/components/useLocationHash';
import { coverageDuration } from '@/lib/fractionalCoverage';
import { portalSlot, vacancyLabels } from '@/lib/vacancy';
import { subscribePortalChanges, watchPortalUpdates } from '@/lib/portalRefresh';

type Status = keyof typeof vacancyLabels | 'exchange' | 'confirmed' | 'cancelled' | 'completed' | 'pending';
type ApplicationStatus = 'pending' | 'selected' | 'not_selected' | 'cancelled';
type Shift = {
  employment?: EmploymentType;
  approval_source?: ShiftApproval; approval_revision?: number;
  duration_minutes?: number;
  id: string; date: string; start_time: string; end_time: string; organization: string; unit: string;
  sector: string; specialty?: string; status: Status; notes?: string; assigned_to_me: boolean;
  starts_at?: string; upcoming: boolean; application?: ApplicationStatus;
};
type Application = Omit<Shift, 'status'> & { status: ApplicationStatus };
const shiftStyles = {
  uncovered: { label: vacancyLabels.uncovered, color: 'bg-surface-muted text-text-secondary', icon: AlertCircle },
  unavailable: { label: vacancyLabels.unavailable, color: 'bg-surface-muted text-text-secondary', icon: XCircle },
  open: { label: vacancyLabels.open, color: 'bg-danger/10 text-danger', icon: AlertCircle },
  exchange: { label: 'Disponível para troca', color: 'bg-warning/10 text-warning', icon: Repeat2 },
  confirmed: { label: 'Escalado', color: 'bg-success/10 text-success', icon: CheckCircle2 },
  cancelled: { label: 'Cancelado', color: 'bg-surface-muted text-text-secondary', icon: XCircle },
  completed: { label: 'Concluído', color: 'bg-surface-muted text-text-secondary', icon: CheckCircle2 },
  pending: { label: 'Aguardando confirmação', color: 'bg-warning/10 text-warning', icon: Clock3 },
};
const applicationLabels: Record<ApplicationStatus, string> = {
  pending: 'Aguardando decisão', selected: 'Aprovada', not_selected: 'Não selecionada', cancelled: 'Cancelada',
};
const displayDate = (value: string) => new Date(value + 'T12:00:00').toLocaleDateString('pt-BR', { dateStyle: 'full' });
const monthLabel = (year: number, month: number) => new Date(year, month - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

function shiftDate(year: number, month: number, day: number) {
  return [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
}

function StatusLabel({ status }: { status: Status }) {
  const { icon: Icon, label, color } = shiftStyles[status];
  return <span className={'nv-badge ' + color}><Icon size={15}/>{label}</span>;
}

function ShiftDetail({ shift, onClose, onSaved }: { shift: Shift; onClose: () => void; onSaved: (confirmed?: boolean) => void }) {
  const [action, setAction] = useState<'confirm' | 'act' | null>(null);
  const busy = action !== null;
  const [error, setError] = useState('');
  const canExchange = shift.assigned_to_me && shift.upcoming && (shift.status === 'confirmed' || shift.status === 'exchange');
  const canApply = !shift.assigned_to_me && shift.upcoming && (shift.status === 'open' || shift.status === 'exchange');
  const cancel = shift.assigned_to_me ? shift.status === 'exchange' : shift.application === 'pending';
  const approval = portalApprovalAction(shift);
  const [submitted, setSubmitted] = useState(false);
  async function confirm() {
    if (busy || submitted || !approval) return;
    setAction('confirm');
    setError('');
    const finish = notify.saving();
    try {
      const client = createClient();
      if (!client) throw new Error('Conexão indisponível.');
      const { error } = await client.rpc('nv_approve_shift', {
        target: shift.id, revision: shift.approval_revision, administrative: false,
      });
      if (error) throw new Error(portalError(error));
      setSubmitted(true);
      onSaved(true);
      notify.success('Alocação confirmada.', { withinDialog: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível confirmar o plantão.');
    } finally {
      finish();
      setAction(null);
    }
  }
  async function act() {
    if (!portalSlot(shift, Date.now()).upcoming) {
      setError('O prazo para este plantão terminou.');
      return;
    }
    setAction('act');
    setError('');
    try {
      const client = createClient();
      if (!client) throw new Error('Conexão indisponível.');
      const result = canExchange
        ? await client.rpc('nv_request_exchange', { target: shift.id, cancel_request: cancel })
        : await client.rpc('nv_apply_for_shift', { target: shift.id, cancel_application: cancel });
      if (result.error) throw new Error(portalError(result.error));
      onSaved();
      if (canExchange && !cancel) {
        notify.warning('Troca publicada.', { description: 'Você segue responsável até a aprovação.' });
      } else if (cancel) {
        notify.success(canExchange ? 'Solicitação de troca cancelada.' : 'Candidatura cancelada.');
      } else {
        notify.info('Candidatura enviada à coordenação.');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível atualizar o plantão.');
    } finally {
      setAction(null);
    }
  }
  return <Dialog title={shift.assigned_to_me ? 'Gerenciar plantão' : 'Detalhes do plantão'} onClose={onClose} closeDisabled={busy}>
    <div className="space-y-4">
      <div><p className="text-sm text-text-muted">{displayDate(shift.date)}</p>
        <p className="mt-1 text-2xl font-bold tabular-nums">{shift.start_time}–{shift.end_time}</p>
        {shift.duration_minutes != null && <p className="mt-1 text-sm text-text-secondary">{coverageDuration(shift.duration_minutes)}</p>}</div>
      <StatusLabel status={shift.status}/>
      {shift.status !== 'cancelled' && shift.approval_source && shift.approval_source !== 'pending' && <span role="status" className="ml-2 nv-badge bg-surface-muted text-text-secondary">
        {shiftApprovalLabels[shift.approval_source]}
      </span>}
      {shift.approval_source === 'automatic' && <p className="text-sm text-text-muted">{automaticShiftApprovalMessage}</p>}
      {(shift.assigned_to_me || shift.status === 'open') && <EmploymentBadge employment={shift.employment} provisional={shift.status === 'open'}/>}
      <dl className="grid grid-cols-2 gap-3 border-y border-border py-4 text-sm">
        {Object.entries({ Empresa: shift.organization, Unidade: shift.unit, Posto: shift.sector, Especialidade: shift.specialty || 'Geral' }).map(([label, value]) =>
          <div key={label}><dt className="text-text-muted">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
      </dl>
      {shift.notes && <p className="whitespace-pre-wrap text-sm">{shift.notes}</p>}
      {shift.application && <p className="text-sm">Candidatura · {applicationLabels[shift.application]}</p>}
      {canExchange && <p className="text-sm text-text-muted">Sua responsabilidade pelo plantão termina quando a coordenação aprovar um substituto.</p>}
      {error && <p role="alert" className="nv-feedback text-danger">{error}</p>}
      {approval && !submitted && <AsyncButton disabled={busy} busy={action === 'confirm'} pendingLabel="Registrando…" type="button" className={approval === 'pending' ? 'nv-button mr-2' : 'nv-button-secondary mr-2'} onClick={() => void confirm()}>
        {approval === 'pending' ? 'Confirmar minha alocação' : 'Registrar minha confirmação (opcional)'}
      </AsyncButton>}
      {(canExchange || canApply) && <AsyncButton disabled={busy} busy={action === 'act'} pendingLabel="Registrando…" type="button" className="nv-button" onClick={() => void act()}>{canExchange ? (cancel ? 'Cancelar solicitação de troca' : 'Solicitar troca') : (cancel ? 'Cancelar candidatura' : 'Enviar candidatura')}</AsyncButton>}
      {shift.assigned_to_me && shift.status !== 'cancelled' && <PresencePanel key={shift.approval_source} shiftId={shift.id} doctor/>}
    </div>
  </Dialog>;
}

export default function PortalSchedule({ enrollments, updates, destination }: {
  destination?: { id: string; date: string }; updates: EventTarget;
  enrollments: readonly { organization_id: string; status: string }[];
}) {
  useEffect(() => {
    const client = createClient();
    if (client) return subscribePortalChanges(client, enrollments, updates);
  }, [enrollments, updates]);
  const [today] = useState(() => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
  const [month, setMonth] = useState((destination?.date || today).slice(0, 7));
  const [day, setDay] = useState(destination?.date || today);
  const hash = useLocationHash();
  const [tab, setTab] = useState<'agenda' | 'schedule' | 'applications'>('agenda');
  const [schedule, setSchedule] = useState<Shift[] | null>(null);
  const [applications, setApplications] = useState<Application[] | null>(null);
  const [selectedId, setSelected] = useState<string | null>(destination?.id || null);
  const [now, setNow] = useState(Date.now);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [year, monthNumber] = month.split('-').map(Number);
  const days = new Date(year, monthNumber, 0).getDate();
  const first = shiftDate(year, monthNumber, 1);
  const last = shiftDate(year, monthNumber, days);
  const firstWeekday = (new Date(year, monthNumber - 1, 1).getDay() + 6) % 7;
  useEffect(() => {
    const client = createClient();
    if (!client) return;
    return watchPortalUpdates(async signal => {
      try {
        const result = tab === 'applications'
          ? await client.rpc('nv_portal_applications').abortSignal(signal)
          : await client.rpc('nv_portal_schedule', { from_date: first, to_date: last, mine: tab === 'agenda' }).abortSignal(signal);
        if (signal.aborted) return;
        if (result.error) throw result.error;
        setError('');
        setNow(Date.now());
        if (tab === 'applications') setApplications(result.data);
        else setSchedule(result.data);
      } catch {
        if (signal.aborted) return;
        setError(tab === 'applications' ? 'Não foi possível carregar as candidaturas.' : 'Não foi possível carregar os plantões.');
        if (tab === 'applications') setApplications(null);
        else setSchedule(null);
      }
    }, updates);
  }, [first, last, tab, revision, updates]);
  useEffect(() => {
    const next = schedule?.reduce((earliest, item) => {
      const start = Date.parse(item.starts_at || '');
      return item.upcoming && start > now ? Math.min(start, earliest) : earliest;
    }, Infinity);
    if (!next || !Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, next - Date.now())));
    return () => clearTimeout(timer);
  }, [schedule, now]);
  function navigate(offset: number) {
    const next = new Date(year, monthNumber - 1 + offset, 1);
    const value = shiftDate(next.getFullYear(), next.getMonth() + 1, 1);
    setMonth(value.slice(0, 7));
    setDay(value);
    setSchedule(null);
    setError('');
  }
  const grouped = new Map<string, Shift[]>();
  const slots = schedule?.map(item => portalSlot(item, now));
  const selected = slots?.find(item => item.id === selectedId);
  const pending = tab === 'agenda' ? slots?.filter(item => portalApprovalAction(item) === 'pending') : [];
  for (const shift of slots || []) {
    const existing = grouped.get(shift.date) || [];
    existing.push(shift);
    grouped.set(shift.date, existing);
  }
  function selectTab(value: typeof tab) {
    if (tab === value) return;
    setSelected(null);
    setTab(value);
    setSchedule(null);
    setApplications(null);
    setError('');
  }
  const tabs = [
    { value: 'agenda', desktop: 'Minha agenda', mobile: 'Agenda', icon: CalendarDays },
    { value: 'schedule', desktop: 'Escalas', mobile: 'Escalas', icon: List },
    { value: 'applications', desktop: 'Minhas candidaturas', mobile: 'Candidaturas', icon: ClipboardList },
  ] as const;
  return <section id="portal-plantoes" className="nv-panel space-y-4 p-4 sm:p-6">
    <h2 className="nv-section-title flex items-center gap-2"><CalendarDays size={21} className="text-primary"/>Plantões</h2>
    <nav aria-label="Visualizações dos plantões" className="nv-segment max-md:hidden">
      {tabs.map(({ value, desktop }) => <button key={value} type="button" aria-pressed={tab === value} onClick={() => selectTab(value)}>{desktop}</button>)}
    </nav>
    <nav className="nv-mobile-bar md:hidden" aria-label="Navegação do médico">
      {tabs.map(({ value, mobile, icon: Icon }) => <a key={value} href="#portal-plantoes" className="nv-mobile-link"
        aria-current={tab === value && hash !== '#portal-perfil' ? 'location' : undefined} onClick={() => selectTab(value)}>
        <Icon size={20} aria-hidden="true"/><span>{mobile}</span>
      </a>)}
      <a href="#portal-perfil" className="nv-mobile-link" aria-current={hash === '#portal-perfil' ? 'location' : undefined}>
        <UserRound size={20} aria-hidden="true"/><span>Perfil</span>
      </a>
    </nav>
    {error && <p role="alert" className="nv-feedback text-danger">{error} <button className="underline" onClick={() => setRevision(value => value + 1)}>Tentar novamente</button></p>}
    {selectedId && schedule && !selected && <p role="status" className="nv-feedback">Esta alocação não está mais na agenda deste mês.</p>}
    {!!pending?.length && <details open className="rounded-xl border border-warning/25 bg-warning/5 px-4">
      <summary className="cursor-pointer py-3 text-sm font-semibold text-warning">Aguardando sua confirmação ({pending.length})</summary>
      <ul className="max-h-56 divide-y divide-border overflow-y-auto border-t border-border">
        {pending.map(item => <li key={item.id}>
          <button type="button" className="flex w-full flex-wrap items-center justify-between gap-2 py-3 text-left text-sm hover:text-primary"
            onClick={() => { setDay(item.date); setSelected(item.id); }}>
            <span className="min-w-0 wrap-anywhere"><strong className="block tabular-nums">{item.date.split('-').reverse().join('/')} · {item.start_time}–{item.end_time}</strong>
              {item.unit} · {item.sector || 'Sem setor'}<span className="block text-xs text-text-muted">{item.organization}</span></span>
            <span className="font-semibold text-primary underline">Ver plantão</span>
          </button>
        </li>)}
      </ul>
    </details>}
    {tab === 'applications' ? <>
      {!applications && !error && <LoadingRows label="Carregando candidaturas…"/>}
      {applications?.length === 0 && <p className="nv-empty">Suas candidaturas aparecerão aqui.</p>}
      <ul className="divide-y divide-border">{applications?.map(item => <li key={item.id} className="space-y-1 py-3">
        <p className="font-semibold">{item.unit} · {item.sector}</p><p className="text-sm text-text-muted">{displayDate(item.date)} · {item.start_time}–{item.end_time} · {item.organization}</p>
        <p className="nv-badge">{applicationLabels[item.status]}</p>
      </li>)}</ul>
    </> : <div className="grid gap-4 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button className="nv-button-secondary size-11 shrink-0 p-0" type="button" onClick={() => navigate(-1)} aria-label="Mês anterior"><ChevronLeft size={18}/></button>
          <h3 className="text-center text-sm font-semibold capitalize sm:text-base">{monthLabel(year, monthNumber)}</h3>
          <button className="nv-button-secondary size-11 shrink-0 p-0" type="button" onClick={() => navigate(1)} aria-label="Próximo mês"><ChevronRight size={18}/></button>
        </div>
        <div className="grid grid-cols-7 gap-1 sm:gap-2">
          {['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(value => <span key={value} className="py-1 text-center text-xs font-medium text-text-muted">{value}</span>)}
          {Array.from({ length: firstWeekday }, (_, i) => <span key={'blank-' + i} aria-hidden="true"/>)}
          {Array.from({ length: days }, (_, i) => {
            const date = shiftDate(year, monthNumber, i + 1);
            const count = grouped.get(date)?.length || 0;
            return <button key={date} type="button" aria-pressed={day === date}
              aria-current={today === date ? 'date' : undefined} aria-label={displayDate(date) + ', ' + count + ' plantões'}
              className={'min-h-11 rounded-lg border text-sm tabular-nums transition-colors ' + (day === date ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-border bg-background hover:border-primary/45 hover:bg-state-hover')}
              onClick={() => setDay(date)}>{i + 1}{count > 0 && <span className="block text-[10px] font-semibold text-primary">{count}</span>}</button>;
          })}
        </div>
      </div>
      <div className="min-w-0 space-y-3 rounded-xl border border-border bg-background p-3 sm:p-4">
        <h3 className="text-sm font-semibold capitalize">{displayDate(day)}</h3>
        {!schedule && !error && <LoadingRows label="Carregando plantões…"/>}
        {schedule && !grouped.get(day)?.length && <p className="text-sm text-text-muted">Nenhum plantão nesta data.</p>}
        <ul className="space-y-2">{grouped.get(day)?.map(item => <li key={item.id}>
          <button type="button" className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card-bg p-3 text-left transition-colors hover:border-primary/45 hover:bg-table-row-hover" onClick={() => setSelected(item.id)}>
            <span><strong className="block text-sm tabular-nums">{item.start_time}–{item.end_time} · {item.unit}</strong>
              <span className="mt-1 block text-xs text-text-muted">{item.organization} · {item.sector}{item.specialty && ' · ' + item.specialty}</span></span>
            <div className="flex flex-wrap justify-end gap-1">{item.status === 'confirmed' && item.approval_source
              ? <span className="text-xs font-semibold text-text-secondary">{shiftApprovalLabels[item.approval_source]}</span>
              : <StatusLabel status={item.status}/>}{(item.assigned_to_me || item.status === 'open') && <EmploymentBadge employment={item.employment} provisional={item.status === 'open'}/>}</div>
          </button>
        </li>)}</ul>
      </div>
    </div>}
    {selected && <ShiftDetail key={selected.id + ':' + selected.approval_revision} shift={selected} onClose={() => setSelected(null)} onSaved={confirmed => {
      if (!confirmed) setSelected(null);
      updates.dispatchEvent(new Event('inbox'));
      setRevision(value => value + 1);
    }}/>}
  </section>;
}
