'use client';

import { SingleSelect } from '@/components/selection/Select';
import AsyncButton from '@/components/AsyncButton';
import { useState } from 'react';
import Dialog from '@/components/Dialog';
import { ShiftAgreementFields, useShiftRates } from './ShiftFinancialDetails';
import { allocationMinutes, buildRequiredPjAgreement, chooseShiftRate, formatShiftMoneyInput, initialAgreementDraft, sectorFinanceDefaults } from '@/lib/shiftPricing';
import { localDate, employmentLabels } from '@/lib/scheduling';
import { masterDates, type MasterDefinition, type MasterRule } from '@/lib/masterSchedule';
import { saveMasterRule } from '@/services/masterScheduleService';
import { notify } from '@/lib/notifications';
import type { Doctor, Sector, Shift, ShiftPaymentAgreement, Unit } from '@/types';
import { useScheduleEdit, useScheduleDraft } from './ScheduleEditGuard';

export default function MasterRuleEditor({ organization, unitId, sectorId, doctors, units, sectors, rule, effectiveDate, canFinance, onClose, onSaved }: {
  organization: string; unitId: string; sectorId: string; doctors: Doctor[]; units: Unit[]; sectors: Sector[];
  rule?: MasterRule; effectiveDate?: string; canFinance: boolean; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const guard = useScheduleEdit();
  const today = localDate();
  const sector = sectors.find(item => item.id === (rule?.definition.sector_id || sectorId));
  const [spec, setSpec] = useState<MasterDefinition>(() => rule?.definition || {
    doctor_id: '', unit_id: unitId, sector_id: sectorId, specialty: sector?.primarySpecialty || '',
    start_time: sector?.defaultStartTime || '07:00', end_time: sector?.defaultEndTime || '19:00',
    frequency: 'weeks', interval_weeks: 1, weekdays: [new Date(`${today}T12:00:00`).getDay()],
    start_date: today, anchor_date: today, end_date: null, employment_type: 'clt', employer_name: null, type: 'onsite',
  });
  const [since, setSince] = useState([today, rule?.effective_from || '', effectiveDate || ''].sort().at(-1)!);
  const [horizon, setHorizon] = useState(rule?.horizon_months || 3);
  const [agreement, setAgreement] = useState(() => {
    const draft = initialAgreementDraft();
    const existing = rule?.finance?.payment_agreement as ShiftPaymentAgreement | undefined;
    const amount = rule?.finance?.payment_amount;
    const frequency = rule?.finance?.payment_frequency;
    if (frequency === 'monthly' || frequency === 'on_delivery') {
      draft.frequency = frequency;
      draft.frequencyEdited = true;
    }
    if ((existing?.mode === 'override' || existing?.mode === 'manual') && typeof amount === 'number') {
      draft.mode = 'override';
      draft.amount = formatShiftMoneyInput(Math.round(amount * 100));
      draft.overrideReason = existing.override_reason || existing.reason || '';
    }
    return draft;
  });
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useScheduleDraft(`master-rule:${rule?.id || 'new'}`, JSON.stringify([spec, since, horizon, agreement]), busy, onClose);
  const rates = useShiftRates(organization, canFinance && spec.employment_type === 'pj');
  const firstDate = [since, spec.start_date].sort().at(-1)!;
  const planned = spec.coverage_plan;
  const nextDay = planned && planned.end_time <= planned.start_time && spec.start_time < planned.start_time;
  const shiftDate = nextDay ? new Date(Date.parse(firstDate + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10) : firstDate;
  const prototype: Shift = { id: '', organizationId: organization, doctorId: spec.doctor_id, unitId: spec.unit_id,
    sectorId: spec.sector_id, specialty: spec.specialty, date: shiftDate, startTime: spec.start_time, endTime: spec.end_time, type: spec.type, status: 'pending' };
  const selectedSector = sectors.find(item => item.id === spec.sector_id);
  const zone = units.find(unit => unit.id === spec.unit_id)?.timeZone;
  const minutes = spec.doctor_id ? allocationMinutes(prototype, zone, Boolean(planned)) : undefined;
  const rate = minutes == null ? undefined : chooseShiftRate(rates.rates, prototype, selectedSector, undefined, zone, Boolean(planned));
  const postFrequency = sectorFinanceDefaults(rates.rates, spec.sector_id).frequency;
  const effectiveAgreement = !agreement.frequencyEdited && postFrequency ? { ...agreement, frequency: postFrequency } : agreement;
  const end = new Date(`${today}T12:00:00`); end.setMonth(end.getMonth() + horizon + 1, 0);
  const dates = masterDates(spec, rule ? since : today, localDate(end));
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (!guard.check()) return; setBusy(true); setError('');
    const finishSaving = notify.saving();
    try {
      if (!spec.weekdays.length) throw new Error('Selecione pelo menos um dia da semana.');
      if (spec.employment_type === 'pj' && (!rates.ready || minutes == null)) throw new Error('Confira os horários e aguarde a consulta dos valores padrão.');
      const finance = spec.employment_type === 'pj' ? buildRequiredPjAgreement(effectiveAgreement, rate) : null;
      const result = await guard.run(() => saveMasterRule(organization, rule?.id || null, spec, rule?.revision || 0, rule ? since : spec.start_date, horizon, finance, confirmed));
      if (!result) return;
      await onSaved();
      onClose();
      notify.success(rule ? 'Recorrência atualizada.' : 'Recorrência cadastrada.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Não foi possível salvar a recorrência.'); }
    finally { finishSaving(); setBusy(false); }
  }
  return <Dialog title={rule ? 'Editar recorrência' : 'Cadastrar médico fixo'} size="lg" onClose={() => !busy && guard.transition(onClose)}>
    <form data-schedule-edit onSubmit={save} aria-busy={busy}><fieldset disabled={!guard.unlocked || busy} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="nv-label sm:col-span-2">Médico responsável<SingleSelect className="nv-input" required disabled={Boolean(rule)} value={spec.doctor_id} onChange={e => setSpec({ ...spec, doctor_id: e.target.value })}>
          <option value="">Selecione o médico</option>{doctors.filter(d => d.organizationId === organization && (d.status === 'active' || d.id === spec.doctor_id)).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </SingleSelect></label>
        <label className="nv-label">Unidade<SingleSelect className="nv-input" required value={spec.unit_id} onChange={e => setSpec({ ...spec, unit_id: e.target.value, sector_id: '', specialty: '' })}>
          {units.filter(u => u.status === 'active').map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
        </SingleSelect></label>
        <label className="nv-label">Setor<SingleSelect className="nv-input" required value={spec.sector_id} onChange={e => { const s = sectors.find(s => s.id === e.target.value); setSpec({ ...spec, sector_id: e.target.value, specialty: s?.primarySpecialty || '' }); }}>
          <option value="">Selecione o setor</option>{sectors.filter(s => s.unitId === spec.unit_id && s.status === 'active').map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </SingleSelect></label>
        <p className="text-xs text-text-muted sm:col-span-2">Especialidade do setor: <strong>{spec.specialty || 'Configure a especialidade principal antes de salvar.'}</strong></p>
        <label className="nv-label">Início<input className="nv-input" type="time" required value={spec.start_time} onChange={e => setSpec({ ...spec, start_time: e.target.value })}/></label>
        <label className="nv-label">Término<input className="nv-input" type="time" required value={spec.end_time} onChange={e => setSpec({ ...spec, end_time: e.target.value })}/></label>
        {spec.end_time < spec.start_time && <p className="text-xs text-primary sm:col-span-2">O plantão termina no dia seguinte.</p>}
        <fieldset className="space-y-2 rounded-lg border border-border p-3 sm:col-span-2">
          <legend className="sr-only">Cobertura do posto recorrente</legend>
          <label className="flex min-h-9 items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={Boolean(spec.coverage_plan)} onChange={event => setSpec({
              ...spec, coverage_plan: event.target.checked ? { start_time: spec.start_time, end_time: spec.end_time, capacity: 1 } : undefined,
            })}/>Definir período do posto
          </label>
          {spec.coverage_plan && <div className="grid gap-2 sm:grid-cols-3">
            <label className="nv-label">Início previsto<input type="time" className="nv-input" required value={spec.coverage_plan.start_time}
              onChange={event => setSpec({ ...spec, coverage_plan: { ...spec.coverage_plan!, start_time: event.target.value } })}/></label>
            <label className="nv-label">Fim previsto<input type="time" className="nv-input" required value={spec.coverage_plan.end_time}
              onChange={event => setSpec({ ...spec, coverage_plan: { ...spec.coverage_plan!, end_time: event.target.value } })}/></label>
            <label className="nv-label">Médicos simultâneos<input type="number" className="nv-input" required min={1} max={20} value={spec.coverage_plan.capacity}
              onChange={event => setSpec({ ...spec, coverage_plan: { ...spec.coverage_plan!, capacity: Number(event.target.value) } })}/></label>
            <p className="text-xs text-text-secondary sm:col-span-3">O início e o término acima definem a alocação do médico fixo. Os trechos descobertos geram vagas com publicação pendente.</p>
          </div>}
        </fieldset>
        <label className="nv-label">Frequência<SingleSelect className="nv-input" value={spec.frequency === 'monthly' ? 'monthly' : String(spec.interval_weeks)} onChange={e => setSpec({ ...spec, frequency: e.target.value === 'monthly' ? 'monthly' : 'weeks', interval_weeks: e.target.value === 'monthly' ? 1 : Number(e.target.value) })}>
          <option value="1">Semanal</option><option value="2">Quinzenal</option><option value="monthly">Mensal</option>{spec.interval_weeks > 2 && <option value={spec.interval_weeks}>A cada {spec.interval_weeks} semanas</option>}
        </SingleSelect></label>
        {spec.frequency === 'weeks' && <label className="nv-label">Intervalo em semanas<input className="nv-input" type="number" min={1} max={52} required value={spec.interval_weeks} onChange={e => setSpec({ ...spec, interval_weeks: Number(e.target.value) })}/></label>}
        <label className="nv-label">Primeiro dia da recorrência<input className="nv-input" type="date" required value={spec.start_date} onChange={e => setSpec({ ...spec, start_date: e.target.value })}/></label>
        <label className="nv-label">Data de referência<input className="nv-input" type="date" required max={spec.start_date} value={spec.anchor_date} onChange={e => setSpec({ ...spec, anchor_date: e.target.value })}/></label>
        <label className="nv-label">Data final opcional<input className="nv-input" type="date" min={spec.start_date} value={spec.end_date || ''} onChange={e => setSpec({ ...spec, end_date: e.target.value || null })}/></label>
        <label className="nv-label">Meses futuros a gerar<input className="nv-input" type="number" min={1} max={12} required value={horizon} onChange={e => setHorizon(Number(e.target.value))}/></label>
      </div>
      <fieldset><legend className="nv-label">Dias da semana</legend><div className="mt-2 flex flex-wrap gap-3">{['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((label, day) => <label key={day} className="flex min-h-10 items-center gap-1.5 text-sm"><input type="checkbox" checked={spec.weekdays.includes(day)} onChange={e => setSpec({ ...spec, weekdays: e.target.checked ? [...spec.weekdays, day] : spec.weekdays.filter(d => d !== day) })}/>{label}</label>)}</div></fieldset>
      <p className="text-xs leading-5 text-text-muted">{spec.frequency === 'monthly' ? 'O mês usa a mesma posição da semana da data de referência. Meses sem essa ocorrência são pulados.' : 'A alternância usa a semana da data de referência, inclusive na virada do mês e do ano.'}</p>
      <div className="grid gap-4 sm:grid-cols-2"><label className="nv-label">Contratação<SingleSelect className="nv-input" value={spec.employment_type} onChange={e => setSpec({ ...spec, employment_type: e.target.value as MasterDefinition['employment_type'] })}>{Object.entries(employmentLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</SingleSelect></label>
        <label className="nv-label">Modalidade do plantão<SingleSelect className="nv-input" value={spec.type} onChange={e => setSpec({ ...spec, type: e.target.value as MasterDefinition['type'] })}><option value="onsite">Presencial</option><option value="oncall">Sobreaviso</option><option value="telemedicine">Telemedicina</option></SingleSelect></label></div>
      {spec.employment_type === 'pj' && <>
        <label className="nv-label">Empresa PJ<input className="nv-input" required maxLength={150} value={spec.employer_name || ''} onChange={e => setSpec({ ...spec, employer_name: e.target.value })}/></label>
        {canFinance ? <ShiftAgreementFields draft={effectiveAgreement} onChange={setAgreement} rate={rate} minutes={minutes} /> : <p role="alert" className="text-sm text-warning">A criação ou revisão de recorrências PJ exige edição financeira.</p>}
        {rates.error && <p role="alert" className="text-sm text-danger">{rates.error}</p>}
      </>}
      {rule && <label className="nv-label">Alterar ocorrências a partir de<input className="nv-input" type="date" min={[today, rule.effective_from].sort().at(-1)} required value={since} onChange={e => setSince(e.target.value)}/></label>}
      <section className="rounded-lg border border-border bg-surface-muted/30 p-4"><h3 className="text-sm font-semibold">Próximas datas · {dates.length} ocorrências</h3><p className="mt-2 text-xs leading-6 text-text-secondary">{dates.slice(0, 8).map(d => new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR')).join(' · ') || 'Confira as datas e os dias selecionados.'}{dates.length > 8 ? ' …' : ''}</p><p className="mt-2 text-xs text-text-muted">Plantões realizados, pagamentos consolidados e alterações manuais serão preservados. Novas atribuições ficam aguardando confirmação.</p></section>
      {rule && <label className="flex items-start gap-2 text-sm"><input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/><span>Confirmo a revisão das ocorrências futuras a partir da data informada, incluindo as já publicadas.</span></label>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" className="nv-button-secondary" disabled={busy} onClick={() => guard.transition(onClose)}>Cancelar</button><AsyncButton busy={busy} className="nv-button" disabled={busy || !spec.specialty || spec.employment_type === 'pj' && (!canFinance || !rates.ready)}>Salvar recorrência e gerar plantões</AsyncButton></div>
    </fieldset></form>
  </Dialog>;
}
