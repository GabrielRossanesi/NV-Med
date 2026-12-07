import { coverageKindForShift, sectorCoveragePeriods } from './scheduling.ts';
import { coveragePlanInterval } from './fractionalCoverage.ts';
import type { PaymentFrequency, Sector, SectorFinanceDefaults, Shift, ShiftAgreementSelection, ShiftRate, ShiftRateRow, ShiftRateScope } from '../types/index.ts';

export const shiftTypeLabels = { onsite: 'Presencial', oncall: 'Sobreaviso', telemedicine: 'Telemedicina' } as const;
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatShiftMoney = (cents: number) => money.format(cents / 100);
export const formatShiftMoneyInput = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');
const hourlyInput = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const formatHourlyInput = (cents: number) => hourlyInput.format(cents / 100);

export function parseHourlyCents(value: string) {
  const text = value.trim();
  const normalized = /^\d{1,3}(?:[.]\d{3})+(?:,\d{1,2})?$/.test(text) ? text.replaceAll('.', '') : text;
  const cents = parseMoneyCents(normalized);
  return cents != null && cents > 0 && cents <= 9_999_999_999 ? cents : null;
}

export function parseMoneyCents(value: string) {
  const match = /^(\d{1,10})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  return match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : null;
}

export function allocationMinutes(shift: Pick<Shift, 'date' | 'startTime' | 'endTime' | 'coveragePost' | 'timeZone'>, zone?: string, fullDay = Boolean(shift.coveragePost)) {
  if (shift.startTime === shift.endTime && !fullDay) return undefined;
  const span = coveragePlanInterval(shift, shift.coveragePost?.timeZone || zone || shift.timeZone || 'America/Sao_Paulo');
  return span && (span.end - span.start) / 60_000;
}

export function formatShiftDuration(duration: number) {
  const rounded = Math.round(duration);
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  if (rest) return `${hours}h${String(rest).padStart(2, '0')}min`;
  return hours === 1 ? '1 hora' : `${hours} horas`;
}

export function rateDurationMinutes(hours: string, minutes: string) {
  if (!/^\d{1,2}$/.test(hours) || !/^\d{1,2}$/.test(minutes) || Number(minutes) >= 60) return null;
  const total = Number(hours) * 60 + Number(minutes);
  return total >= 1 && total <= 1440 ? total : null;
}

export const proratedCents = (hourly: number, minutes: number) => Math.round(hourly * minutes / 60);

const rateFields = ['sector_id', 'unit_id', 'specialty', 'turn', 'duration_minutes', 'shift_type'] as const;
type RateField = (typeof rateFields)[number];

const rateMatchesField = (rate: ShiftRateScope, scope: ShiftRateScope, field: RateField) =>
  rate[field] == null || rate[field] === scope[field];

export function sameShiftRateScope(rate: ShiftRateScope, scope: ShiftRateScope) {
  return rateFields.every(field => rate[field] === scope[field]);
}

export function sectorFinanceDefaults(rates: ShiftRateRow[], sectorId?: string): SectorFinanceDefaults {
  const scoped = rates.filter(item => item.post_default && item.active && item.sector_id === sectorId);
  const general = scoped.find(item => item.turn === null);
  return { amount_cents: general?.hourly_cents ?? null, day_cents: scoped.find(item => item.turn === 'day')?.hourly_cents ?? null,
    night_cents: scoped.find(item => item.turn === 'night')?.hourly_cents ?? null,
    frequency: general?.payment_frequency ?? null, notes: general?.financial_notes ?? '' };
}

export function chooseShiftRate(rates: ShiftRateRow[], shift: Shift, sector?: Pick<Sector, 'coveragePeriods' | 'defaultStartTime' | 'defaultEndTime' | 'requiredDoctors'>, doctorSpecialty?: string, zone?: string, fullDay?: boolean) {
  const duration = allocationMinutes(shift, zone, fullDay);
  if (duration == null) return undefined;
  return resolveShiftRate(rates, shift.organizationId, {
    sector_id: shift.sectorId || null,
    unit_id: shift.unitId || null,
    specialty: shift.specialty || doctorSpecialty || null,
    turn: coverageKindForShift({ ...shift, coveragePost: undefined }, sector ? sectorCoveragePeriods(sector) : []),
    duration_minutes: duration,
    shift_type: shift.type,
  });
}

function resolveShiftRate(rates: ShiftRateRow[], organization: string, scope: ShiftRateScope & { duration_minutes: number }) {
  let winner: ShiftRate | undefined;
  let best = -1;
  for (const rate of rates) {
    if (rate.hourly_cents == null || !rate.active || rate.organization_id !== organization
      || !rateFields.every(field => rateMatchesField(rate, scope, field))) continue;
    const score = rateFields.reduce((value, field) => value * 2 + Number(rate[field] != null), 0) * 2 + Number(!rate.post_default);
    if (score > best) {
      winner = { ...rate, hourly_cents: rate.hourly_cents, amount_cents: proratedCents(rate.hourly_cents, scope.duration_minutes) };
      best = score;
    }
  }
  return winner;
}

export function simulateShiftRate(rates: ShiftRateRow[], organization: string, scope: ShiftRateScope & { duration_minutes: number }) {
  const rate = resolveShiftRate(rates, organization, scope);
  if (rate) return { kind: 'applied', rate } as const;

  const candidates = rates.filter(rule => rule.organization_id === organization && (rule.hourly_cents != null || rule.amount_cents != null))
    .map(rule => ({ rule, mismatches: rateFields.filter(field => !rateMatchesField(rule, scope, field)) }));
  const closest = candidates.find(candidate => !candidate.mismatches.length)
    ?? candidates.filter(({ rule }) => rule.active && rule.hourly_cents != null)
      .sort((a, b) => a.mismatches.length - b.mismatches.length)[0]
    ?? candidates.sort((a, b) => a.mismatches.length - b.mismatches.length)[0];
  return closest ? { kind: 'unmatched', ...closest } as const : { kind: 'empty' } as const;
}

export function rateScopeLabel(rate: ShiftRateScope, unitName?: string, sectorName?: string) {
  const place = rate.sector_id ? sectorName || 'Posto específico' : rate.unit_id ? unitName || 'Unidade específica' : 'Empresa';
  const duration = rate.duration_minutes;
  return [place, rate.specialty, rate.turn === 'night' ? 'Noturno' : rate.turn === 'day' ? 'Diurno' : null,
    duration ? formatShiftDuration(duration) : 'Qualquer duração',
    rate.shift_type ? shiftTypeLabels[rate.shift_type] : null].filter(Boolean).join(' · ');
}

export type AgreementDraft = {
  mode: 'keep' | 'default' | 'manual' | 'override' | 'recorded';
  amount: string;
  frequency: PaymentFrequency;
  frequencyEdited?: boolean;
  reason: string;
  overrideReason: string;
  useCurrentRate?: boolean;
  zeroConfirmed?: boolean;
};

export function initialAgreementDraft(shift?: Shift): AgreementDraft {
  return { mode: shift?.id || shift?.doctorId || shift?.paymentAgreement ? 'keep' : 'default', amount: shift?.paymentAmount == null ? '' : formatShiftMoneyInput(Math.round(shift.paymentAmount * 100)),
    frequency: shift?.paymentFrequency || 'on_delivery', reason: '', overrideReason: shift?.paymentAgreement?.override_reason || '' };
}

export function agreementForecast(draft: AgreementDraft, rate?: ShiftRate, previous?: Shift, minutes?: number, allowResize = false) {
  const saved = previous?.paymentAgreement;
  const recorded = Boolean(previous) && !draft.useCurrentRate;
  const hourly = recorded ? saved?.hourly_rate_cents ?? saved?.rate?.hourly_cents : rate?.hourly_cents;
  const savedMinutes = saved?.duration_minutes ?? (previous && allocationMinutes(previous));
  const durationChanged = Boolean(previous && minutes != null && savedMinutes != null && minutes !== savedMinutes);
  const standard = recorded
    ? hourly != null && minutes != null && allowResize ? proratedCents(hourly, minutes) : saved?.standard_amount_cents ?? saved?.rate?.amount_cents
    : rate?.amount_cents;
  const negotiatedHourly = saved?.hourly_rate_cents != null && (!saved.origin || saved.origin === 'negotiated_hourly');
  const fixed = draft.mode === 'override' || (draft.mode === 'keep' && saved?.mode === 'override' && !negotiatedHourly);
  const baseline = previous?.paymentAmount == null ? undefined : Math.round(previous.paymentAmount * 100);
  const final = draft.mode === 'override' || draft.mode === 'manual' ? parseMoneyCents(draft.amount)
    : draft.mode === 'default' || draft.mode === 'recorded' ? standard
    : allowResize && !fixed && hourly != null && durationChanged ? standard : baseline;
  return { hourly, standard, final, durationChanged, fixed,
    scopeChanged: recorded && saved?.rate?.duration_minutes != null && minutes != null && saved.rate.duration_minutes !== minutes };
}

export function buildAgreementSelection(draft: AgreementDraft, rate?: ShiftRate, previous?: Shift, adjustment = false, allowUnconfigured = false): ShiftAgreementSelection | undefined {
  const frequency = draft.frequency;
  if (draft.mode === 'keep' && previous && frequency === (previous.paymentFrequency || 'on_delivery') && !adjustment) return undefined;
  if (draft.mode === 'default' && draft.useCurrentRate && !rate) throw new Error('Valor padrão não configurado para estes horários.');
  const mode = draft.mode === 'default' && !rate ? (allowUnconfigured ? 'unconfigured' : 'manual') : draft.mode;
  if (adjustment && mode === 'keep') throw new Error('Selecione como o valor acordado será corrigido.');
  if (!previous && mode === 'manual' && !draft.amount.trim() && !allowUnconfigured) {
    if (!draft.frequencyEdited && frequency === 'on_delivery') return undefined;
    return { mode: 'keep', frequency, rate_id: null, rate_cents: null, reason: '', override_reason: '' };
  }
  if (mode === 'manual' && rate) throw new Error('Há um valor padrão neste recorte. Aplique a referência ou marque valor diferenciado para manter o valor digitado.');
  const reason = draft.reason.trim();
  const overrideReason = draft.overrideReason.trim();
  if (previous && reason.length < 3) throw new Error('Informe o motivo da alteração financeira.');
  if (mode === 'override' && overrideReason.length < 3) throw new Error('Informe a justificativa do valor diferenciado.');
  const amount = mode === 'manual' || mode === 'override' ? parseMoneyCents(draft.amount) : undefined;
  if (amount === null) throw new Error('Informe um valor em reais, com até duas casas decimais.');
  if (amount === 0 && (!draft.zeroConfirmed || (overrideReason || reason).length < 3)) throw new Error('Confirme o valor zerado e informe a justificativa.');
  if (mode === 'default' && previous && !adjustment && !draft.useCurrentRate) throw new Error('Confirme a atualização para a regra vigente.');
  return {
    mode, frequency, amount_cents: amount, rate_id: rate?.id || null, rate_cents: rate?.amount_cents ?? null,
    rate_hourly_cents: rate?.hourly_cents, use_current_rate: draft.useCurrentRate, zero_confirmed: draft.zeroConfirmed,
    reason, override_reason: overrideReason,
    expected_amount_cents: previous?.paymentAmount == null ? undefined : Math.round(previous.paymentAmount * 100),
    expected_frequency: previous ? previous.paymentFrequency || 'on_delivery' : undefined,
    expected_changed_at: previous?.paymentAgreement?.changed_at,
  };
}

export function buildRequiredPjAgreement(draft: AgreementDraft, rate?: ShiftRate, allowUnconfigured = true) {
  const selection = buildAgreementSelection(draft, rate, undefined, false, allowUnconfigured);
  if (!selection || selection.mode === 'keep') {
    throw new Error('Informe o valor combinado e confirme a modalidade de pagamento do plantão PJ.');
  }
  return selection;
}
