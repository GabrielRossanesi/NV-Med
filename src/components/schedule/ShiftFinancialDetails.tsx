'use client';

import { SingleSelect } from '@/components/selection/Select';
import { useEffect, useState } from 'react';
import { Clock3 } from 'lucide-react';
import { useConfirmation } from '@/components/ConfirmationProvider';
import { financeState, financeStateLabels, paymentBalance, saoPauloDate } from '@/lib/financeState';
import { paymentFrequencyLabels } from '@/lib/scheduling';
import { agreementForecast, allocationMinutes, formatShiftDuration, formatShiftMoney, formatShiftMoneyInput, parseMoneyCents, type AgreementDraft } from '@/lib/shiftPricing';
import { createClient } from '@/lib/supabase/client';
import { fetchShiftRates } from '@/services/supabaseService';
import type { PaymentFrequency, Shift, ShiftPaymentAgreement, ShiftRate, ShiftRateRow } from '@/types';

export function useShiftRates(organization: string, enabled: boolean) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; rates: ShiftRateRow[]; error: string }>();
  const key = `${organization}/${revision}`;
  useEffect(() => {
    if (!organization || !enabled) return;
    let current = true;
    void fetchShiftRates(organization).then(rates => {
      if (current) setResult({ key, rates, error: '' });
    }).catch((error: Error) => {
      if (current) setResult({ key, rates: [], error: error.message });
    });
    return () => { current = false; };
  }, [organization, enabled, key]);
  const active = enabled && result?.key === key ? result : undefined;
  return { rates: active?.rates || [], error: active?.error, ready: Boolean(active && !active.error), reload: () => setRevision(value => value + 1) };
}

export function ShiftAgreementFields({ canChangeFrequency = true, draft, onChange, rate, previous, adjustment = false, dueFor, minutes, allowResize = false, mayRefresh = false }: {
  draft: AgreementDraft; onChange: (draft: AgreementDraft) => void; rate?: ShiftRate; previous?: Shift; adjustment?: boolean;
  minutes?: number;
  allowResize?: boolean;
  canChangeFrequency?: boolean;
  mayRefresh?: boolean;
  dueFor?: Pick<Shift, 'organizationId' | 'date' | 'startTime' | 'endTime'>;
}) {
  const confirm = useConfirmation();
  const { organizationId, date, startTime, endTime } = dueFor ?? {};
  const dueKey = [organizationId, date, startTime, endTime, draft.frequency].join('/');
  const [due, setDue] = useState<{ key: string; value: string | null; error: boolean }>();
  useEffect(() => {
    if (!organizationId || !date || !startTime || !endTime || startTime === endTime) return;
    let live = true;
    const timer = setTimeout(() => void createClient()?.rpc('nv_preview_pj_due', {
      org: organizationId, shift_date: date, start_time: startTime, end_time: endTime, frequency: draft.frequency,
    }).then(({ data, error }) => {
      if (live) setDue({ key: dueKey, value: data as string | null, error: Boolean(error) });
    }), 350);
    return () => { live = false; clearTimeout(timer); };
  }, [organizationId, date, startTime, endTime, draft.frequency, dueKey]);
  const editing = Boolean(previous);
  const differentiated = draft.mode === 'override' || (draft.mode === 'keep' && previous?.paymentAgreement?.mode === 'override');
  const duration = minutes ?? (!dueFor && previous ? allocationMinutes(previous) : undefined);
  const forecast = agreementForecast(draft, rate, previous, duration, allowResize);
  const requiresReason = editing && (draft.mode !== 'keep' || draft.frequency !== (previous?.paymentFrequency || 'on_delivery'));
  const manual = draft.mode === 'manual';
  const hasValidPeriod = duration != null || Boolean(previous && !dueFor);
  const selectedStandard = previous ? forecast.standard : rate?.amount_cents;
  const showZero = (draft.mode === 'override' || manual) && parseMoneyCents(draft.amount) === 0;
  return <fieldset className="min-w-0 space-y-3" aria-label="Pagamento do plantão">
    {hasValidPeriod && <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
      {duration != null && <div><dt className="text-xs text-text-muted">Duração</dt><dd>{formatShiftDuration(duration)}</dd></div>}
      {forecast.hourly != null && <div><dt className="text-xs text-text-muted">Valor hora</dt><dd>{formatShiftMoney(forecast.hourly)}/h</dd></div>}
      <div><dt className="text-xs text-text-muted">Valor padrão</dt><dd>{forecast.standard == null ? 'Valor padrão não configurado' : formatShiftMoney(forecast.standard)}</dd></div>
    </dl>}
    {hasValidPeriod && forecast.scopeChanged && <p className="text-xs text-warning">A duração mudou. Revise a regra registrada para esta alocação.</p>}
    {hasValidPeriod && differentiated && forecast.durationChanged && <p className="text-xs text-warning">A duração mudou. Confira o valor diferenciado registrado.</p>}
    {mayRefresh && rate && previous && !draft.useCurrentRate && (rate.id !== previous.paymentAgreement?.rate?.id
      || rate.hourly_cents !== previous.paymentAgreement?.rate?.hourly_cents || forecast.scopeChanged) &&
      <button type="button" className="min-h-10 text-sm font-semibold text-primary underline" onClick={() => void confirm({
        title: 'Atualizar para a regra vigente?',
        description: 'A regra vigente será aplicada quando você salvar esta alocação. Informe o motivo da alteração.',
        confirmLabel: 'Aplicar regra vigente', onConfirm: () => { onChange({ ...draft, mode: 'default', useCurrentRate: true }); },
      })}>Aplicar regra vigente</button>}
    <label className="nv-label">Modalidade de pagamento<SingleSelect className="nv-input" disabled={adjustment || !canChangeFrequency} value={draft.frequency} onChange={event => onChange({ ...draft, frequencyEdited: true, frequency: event.target.value as PaymentFrequency })}>
      {Object.entries(paymentFrequencyLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </SingleSelect></label>
    {dueFor && startTime !== endTime && <p className="text-xs text-text-secondary">Vencimento previsto {due?.key !== dueKey ? 'em consulta'
      : due.error ? 'indisponível' : due.value ? displayDate(due.value) : 'sem data definida'}</p>}
    <label className="flex min-h-10 items-center gap-2 text-sm font-medium">
      <input type="checkbox" checked={differentiated} onChange={event => onChange({ ...draft,
        mode: event.target.checked ? 'override' : previous && selectedStandard != null && !draft.useCurrentRate ? 'recorded' : 'default',
        amount: event.target.checked && forecast.final != null ? formatShiftMoneyInput(forecast.final) : draft.amount,
        zeroConfirmed: false,
      })} /> Aplicar valor diferenciado
    </label>
    {(draft.mode === 'override' || manual) && <label className="nv-label">{manual ? 'Valor combinado (R$)' : 'Valor total diferenciado (R$)'}
      <input className="nv-input" inputMode="decimal" placeholder="0,00" required value={draft.amount}
        onChange={event => onChange({ ...draft, amount: event.target.value, zeroConfirmed: false })} />
    </label>}
    {draft.mode === 'override' && <label className="nv-label">Justificativa do valor diferenciado<textarea className="nv-input" rows={2} required minLength={3} maxLength={1000}
      value={draft.overrideReason} onChange={event => onChange({ ...draft, overrideReason: event.target.value })} /></label>}
    {differentiated && draft.mode === 'keep' && previous?.paymentAgreement?.override_reason &&
      <p className="text-xs text-text-secondary">{previous.paymentAgreement.override_reason} <button type="button" className="min-h-9 font-semibold text-primary underline" onClick={() => onChange({ ...draft, mode: 'override' })}>Editar valor diferenciado</button></p>}
    {adjustment && !differentiated && selectedStandard != null && !manual && draft.mode !== 'recorded' &&
      <button type="button" className="min-h-10 text-sm font-semibold text-primary underline" onClick={() => onChange({ ...draft, mode: 'recorded' })}>Usar valor padrão registrado</button>}
    {previous && !differentiated && !rate && !manual && <button type="button" className="min-h-10 text-sm font-semibold text-primary underline" onClick={() => onChange({ ...draft, mode: 'manual' })}>Editar valor combinado</button>}
    {(requiresReason || (showZero && manual)) && <label className="nv-label">{adjustment ? 'Motivo do ajuste administrativo' : 'Motivo da alteração financeira'}<textarea className="nv-input" rows={2} required minLength={3} maxLength={1000}
      value={draft.reason} onChange={event => onChange({ ...draft, reason: event.target.value })} /></label>}
    {showZero && <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" required checked={Boolean(draft.zeroConfirmed)} onChange={event => onChange({ ...draft, zeroConfirmed: event.target.checked })} /> Confirmo o valor zerado
    </label>}
    {hasValidPeriod && forecast.final != null && <p className="text-sm font-semibold" aria-live="polite">Valor final previsto {formatShiftMoney(forecast.final)}</p>}
  </fieldset>;
}

const displayMoney = (amount?: number | null) => amount == null ? '—' : formatShiftMoney(Math.round(amount * 100));
const displayDate = (date?: string) => date ? date.split('-').reverse().join('/') : '—';
const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

export function ShiftFinancialDetails({ shift, showAgreement = true, record = false }: { shift: Shift; record?: boolean; showAgreement?: boolean }) {
  const agreement = shift.paymentAgreement;
  const paid = shift.paymentStatus === 'paid';
  const minutes = agreement?.duration_minutes ?? allocationMinutes(shift);
  const standard = agreement?.standard_amount_cents ?? agreement?.rate?.amount_cents;
  const reviewDuration = agreement?.rate?.duration_minutes != null && minutes != null && agreement.rate.duration_minutes !== minutes;
  const rate = agreement?.hourly_rate_cents ?? agreement?.rate?.hourly_cents;
  const equivalent = minutes && shift.paymentAmount != null ? Math.round(shift.paymentAmount * 6000 / minutes) : null;
  const state = financeState(shift, saoPauloDate());
  const details = [
    ...(showAgreement ? [
      ...(minutes != null ? [['Duração', formatShiftDuration(minutes)]] : []),
      ...(rate != null ? [[record ? 'Valor por hora' : 'Valor hora', `${formatShiftMoney(rate)}/h`]]
        : record && equivalent != null ? [['Valor por hora equivalente', `${formatShiftMoney(equivalent)}/h`]]
        : record ? [['Valor por hora', 'Não informado']] : []),
      ['Valor padrão', standard == null ? 'Valor padrão não configurado' : formatShiftMoney(standard)],
      [record ? 'Valor do repasse' : 'Valor final previsto', shift.paymentAmount == null ? 'Indefinido' : displayMoney(shift.paymentAmount)],
      ['Modalidade', shift.paymentFrequency ? paymentFrequencyLabels[shift.paymentFrequency] : 'Não informada'],
    ] : []),
    ...(showAgreement || shift.paymentDueDate ? [[showAgreement ? 'Vencimento' : 'Vencimento registrado', displayDate(shift.doctorId ? shift.paymentDueDate : undefined)]] : []),
    ['Situação do pagamento', !shift.doctorId && shift.status !== 'cancelled' ? financeStateLabels.unassigned
      : record && shift.settlement?.review ? 'Revisar histórico' : financeStateLabels[state]],
    [record ? 'Valor devido ao médico' : 'Saldo pendente', shift.doctorId && shift.paymentAmount != null ? displayMoney(paymentBalance(shift)) : '—'],
    ...(showAgreement || paid ? [['Valor efetivamente pago', record && shift.settlement ? displayMoney(shift.settlement.paid) : paid ? displayMoney(shift.paidAmount ?? shift.paymentAmount) : '—']] : []),
    ...(showAgreement || shift.paidAt ? [['Data do pagamento', shift.paidAt ? displayDate(saoPauloDate(new Date(shift.paidAt))) : '—']] : []),
    ...(agreement ? [['Acordo definido em', dateTime.format(new Date(agreement.changed_at))]] : []),
  ];
  return <section className="space-y-3" aria-label="Dados financeiros registrados">
    <dl className={record ? "grid grid-cols-2 gap-4 text-sm tabular-nums sm:grid-cols-3 lg:grid-cols-4" : "grid grid-cols-2 gap-x-4 gap-y-3 text-xs"}>
      {details.map(([label, value]) => <div className="min-w-0" key={label}><dt className="text-text-muted">{label}</dt><dd className="mt-1 wrap-anywhere font-medium text-text-primary">
        {record && label === 'Situação do pagamento'
          ? <span className="nv-payment-state" data-state={shift.settlement?.review ? 'pending' : state}>{value}</span> : value}
      </dd></div>)}
    </dl>
    {showAgreement && reviewDuration && <p className="text-xs text-warning">Revise a regra de duração registrada para esta alocação.</p>}
    {showAgreement && agreement?.override_reason && <p className="whitespace-pre-wrap text-xs text-text-secondary"><strong>Justificativa do valor diferenciado</strong> · {agreement.override_reason}</p>}
    {shift.paymentNote && <p className="whitespace-pre-wrap text-xs text-text-secondary"><strong>Observação do pagamento</strong> · {shift.paymentNote}</p>}
  </section>;
}

type PaymentSnapshot = { advance?: string; amount: number; status: string; frequency: PaymentFrequency; agreement?: ShiftPaymentAgreement; reason?: string; note?: string; paid_amount?: number | null };
function snapshotStatus(snapshot: PaymentSnapshot) {
  return snapshot.status !== 'paid' ? 'Pendente' : (snapshot.paid_amount ?? snapshot.amount) < snapshot.amount ? 'Parcialmente pago' : 'Pago';
}
type HistoryItem = { id: number; actor_name: string | null; changed_at: string; previous: PaymentSnapshot | null; next: PaymentSnapshot };

export function ShiftPaymentHistory({ shiftId }: { shiftId: string }) {
  const [entries, setEntries] = useState<HistoryItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hasMore, setHasMore] = useState(false);
  async function load(before?: number) {
    setBusy(true);
    setError('');
    try {
      const result = await createClient()?.rpc('nv_shift_payment_history', { target: shiftId, before_id: before ?? null });
      if (!result || result.error) throw new Error();
      const page = result.data as HistoryItem[];
      setEntries(current => before ? [...(current || []), ...page] : page);
      setHasMore(page.length === 20);
    } catch { setError('Não foi possível consultar o histórico financeiro.'); }
    finally { setBusy(false); }
  }

  return <section className="space-y-2" aria-label="Histórico financeiro">
    {!entries && <button type="button" className="nv-button-secondary" disabled={busy} onClick={() => void load()}><Clock3 size={16} aria-hidden="true" />{busy ? 'Carregando…' : 'Consultar histórico financeiro'}</button>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {entries?.length === 0 && <p className="text-sm text-text-muted">Nenhuma alteração financeira registrada.</p>}
    {Boolean(entries?.length) && <ol className="divide-y divide-border rounded-xl border border-border">
      {entries?.map(entry => <li key={entry.id} className="space-y-1 px-3 py-2 text-xs">
        <p className="font-semibold">{entry.next.agreement?.kind === 'paid_adjustment' && entry.next.agreement.changed_at !== entry.previous?.agreement?.changed_at ? 'Ajuste administrativo · ' : ''}{entry.actor_name || 'Conta indisponível'} · {dateTime.format(new Date(entry.changed_at))}</p>
        {entry.next.advance && <p>Antecipação autorizada</p>}
        <p className="text-text-secondary">Repasse · {displayMoney(entry.previous?.amount)} → {displayMoney(entry.next.amount)} · {paymentFrequencyLabels[entry.next.frequency]}</p>
        <p>{entry.previous && <>{snapshotStatus(entry.previous)} → </>}{snapshotStatus(entry.next)}</p>
        {(entry.next.paid_amount != null || entry.previous?.paid_amount != null) && <p className="text-text-secondary">Valor efetivamente pago · {displayMoney(entry.previous?.paid_amount ?? 0)} → {displayMoney(entry.next.paid_amount ?? 0)}</p>}
        <p className="whitespace-pre-wrap text-text-muted">{entry.next.agreement?.changed_at !== entry.previous?.agreement?.changed_at ? entry.next.agreement?.reason || entry.next.agreement?.override_reason : entry.next.reason || entry.next.note}</p>
      </li>)}
    </ol>}
    {hasMore && <button type="button" className="nv-button-secondary" disabled={busy} onClick={() => void load(entries?.at(-1)?.id)}>{busy ? 'Carregando…' : 'Carregar registros anteriores'}</button>}
  </section>;
}
