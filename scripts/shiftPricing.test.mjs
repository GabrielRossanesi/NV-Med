import assert from 'node:assert/strict';
import test from 'node:test';
import { agreementForecast, allocationMinutes, buildAgreementSelection, buildRequiredPjAgreement, chooseShiftRate, formatHourlyInput, formatShiftDuration, initialAgreementDraft, parseHourlyCents, parseMoneyCents, proratedCents, rateDurationMinutes, sectorFinanceDefaults, simulateShiftRate } from '../src/lib/shiftPricing.ts';

const shift = { organizationId: 'a', unitId: 'u', sectorId: 's', doctorId: 'd', specialty: 'Cirurgia', date: '2026-11-29', startTime: '19:00', endTime: '07:00', type: 'onsite' };
const general = { id: 'general', organization_id: 'a', hourly_cents: 7917, amount_cents: 95000, active: true };
const unit = { ...general, id: 'unit', unit_id: 'u', specialty: 'Cirurgia' };
const post = { ...unit, id: 'post', sector_id: 's', turn: 'night', duration_minutes: 720, shift_type: 'onsite', hourly_cents: 10000, amount_cents: 120000 };

test('currency parsing uses exact integer cents and rejects extra precision and negatives', () => {
  for (const [input, result] of [['0', 0], ['1200,05', 120005], ['1200.5', 120050], ['9999999999,99', 999999999999], ['10,005', null], ['-1', null], ['1e3', null], ['', null]]) {
    assert.equal(parseMoneyCents(input), result);
  }
  assert.equal(allocationMinutes(shift), 720);
});

test('rate specificity honors scope, specialty, turn, duration and type in order', () => {
  assert.equal(chooseShiftRate([post, general, unit], shift).id, 'post');
  assert.equal(chooseShiftRate([post, general, unit], { ...shift, type: 'oncall' }).id, 'unit');
  assert.equal(chooseShiftRate([post, general, unit], { ...shift, unitId: 'other' }).id, 'general');
  assert.equal(chooseShiftRate([{ ...post, organization_id: 'b' }, { ...unit, active: false }], shift), undefined);
  assert.equal(chooseShiftRate([{ ...unit, specialty: undefined, turn: 'night' }, unit], shift).id, 'unit');
});

test('defaults apply to new agreements while existing values and manually entered values are preserved', () => {
  const previous = { ...shift, paymentAmount: 1100, paymentFrequency: 'on_delivery' };
  assert.equal(buildAgreementSelection(initialAgreementDraft(previous), post, previous), undefined);
  assert.equal(buildAgreementSelection(initialAgreementDraft(), post).rate_cents, 120000);
  const typed = { ...initialAgreementDraft(), mode: 'manual', amount: '1100,10' };
  assert.equal(buildAgreementSelection(typed).amount_cents, 110010);
  assert.throws(() => buildAgreementSelection(typed, post), /valor diferenciado/);
  assert.equal(typed.amount, '1100,10');
  for (const amount of ['1450,00', '1000,00']) {
    const selection = buildAgreementSelection({ ...typed, mode: 'override', amount, overrideReason: 'Valor negociado' }, post);
    assert.equal(selection.amount_cents, parseMoneyCents(amount));
  }
});

test('a change of modality sends the recorded financial baseline and requires a reason', () => {
  const previous = { ...shift, paymentAmount: 1200, paymentFrequency: 'on_delivery', paymentAgreement: { changed_at: '2026-11-10T13:00:00Z' } };
  const draft = { ...initialAgreementDraft(previous), frequency: 'monthly' };
  assert.throws(() => buildAgreementSelection(draft, post, previous), /motivo/);
  const selection = buildAgreementSelection({ ...draft, reason: 'Acordo mensal' }, post, previous);
  assert.equal(selection.mode, 'keep');
  assert.equal(selection.expected_amount_cents, 120000);
  assert.equal(selection.expected_changed_at, previous.paymentAgreement.changed_at);
});

test('an open shift can keep a quote, omit the amount, or explicitly record zero', () => {
  const vacancy = { ...shift, id: 'vacancy', doctorId: undefined, paymentAmount: 1200, paymentFrequency: 'monthly' };
  assert.equal(buildAgreementSelection(initialAgreementDraft(vacancy), post, vacancy), undefined);
  assert.equal(buildAgreementSelection(initialAgreementDraft()), undefined);
  assert.equal(buildAgreementSelection({ ...initialAgreementDraft(), frequency: 'monthly' }).mode, 'keep');
  assert.throws(() => buildAgreementSelection({ ...initialAgreementDraft(), mode: 'manual', amount: '0' }), /Confirme o valor zerado/);
  assert.equal(buildAgreementSelection({ ...initialAgreementDraft(), mode: 'manual', amount: '0', zeroConfirmed: true, reason: 'Plantão voluntário' }).amount_cents, 0);
  assert.equal(buildAgreementSelection({ ...initialAgreementDraft(), mode: 'override', amount: '1', overrideReason: 'Exceção' }).amount_cents, 100);
  const edit = { ...initialAgreementDraft(vacancy), frequency: 'on_delivery', reason: 'Prazo combinado' };
  assert.equal(buildAgreementSelection(edit, post, vacancy).expected_amount_cents, 120000);
});

test('post settings supply modality even without a default price and detailed pricing wins a tie', () => {
  const info = { ...general, id: 'info', unit_id: 'u', sector_id: 's', turn: null, post_default: true, amount_cents: null, hourly_cents: null, payment_frequency: 'monthly', financial_notes: 'Interno' };
  const turn = { ...info, id: 'turn', turn: 'night', hourly_cents: 10000 };
  const pricing = { ...turn, id: 'pricing', post_default: false, hourly_cents: 10417 };
  const rates = [info, turn, pricing];
  assert.equal(sectorFinanceDefaults(rates, 's').frequency, 'monthly');
  assert.equal(sectorFinanceDefaults(rates, 's').night_cents, 10000);
  assert.equal(chooseShiftRate([info], shift), undefined);
  assert.equal(chooseShiftRate(rates, shift).id, 'pricing');
});

test('a fresh PJ agreement can record an unconfigured price without creating a zero obligation', () => {
  const draft = { ...initialAgreementDraft(), frequency: 'monthly', frequencyEdited: true };
  assert.deepEqual([buildRequiredPjAgreement(draft).mode, buildRequiredPjAgreement(draft).amount_cents], ['unconfigured', undefined]);
  assert.equal(buildRequiredPjAgreement(draft, post).rate_cents, 120000);
  assert.equal(buildRequiredPjAgreement({ ...draft, mode: 'manual', amount: '1400,00' }).amount_cents, 140000);
});

test('hourly rate inputs use Brazilian currency and whole or fractional hours', () => {
  assert.equal(formatHourlyInput(125000), '1.250,00');
  assert.equal(parseHourlyCents('1.250,00'), 125000);
  for (const value of ['0', '-7', '125,001', 'e2']) assert.equal(parseHourlyCents(value), null);
  assert.deepEqual([rateDurationMinutes('6', '30'), rateDurationMinutes('24', '0'), rateDurationMinutes('24', '1')], [390, 1440, null]);
  assert.deepEqual([formatShiftDuration(390), formatShiftDuration(1440)], ['6h30min', '24 horas']);
});

test('forecast uses the allocation duration and rounds once to cents', () => {
  const hourly = { ...general, amount_cents: null, hourly_cents: 12500 };
  const specific = { ...hourly, id: 'six-hours', hourly_cents: 13000, duration_minutes: 360 };
  for (const [start, end, minutes, cents, fullDay] of [
    ['08:00','13:00',300,62500], ['07:00','19:00',720,150000], ['19:00','07:00',720,150000],
    ['07:00','13:30',390,81250], ['19:00','01:00',360,78000], ['07:00','07:00',1440,300000,true],
  ]) {
    const draft = { ...shift, startTime: start, endTime: end };
    assert.equal(allocationMinutes(draft, undefined, fullDay), minutes);
    assert.equal(chooseShiftRate([hourly, specific], draft, undefined, undefined, undefined, fullDay).amount_cents, cents);
  }
  assert.equal(allocationMinutes({ ...shift, endTime: shift.startTime }), undefined);
  assert.equal(chooseShiftRate([{ ...hourly, hourly_cents: null, amount_cents: 120000 }], shift), undefined);
  assert.equal(allocationMinutes({ ...shift, date:'2026-03-08', startTime:'00:00', endTime:'06:00' }, 'America/New_York'), 300);
  assert.equal(allocationMinutes({ ...shift, date:'2026-03-08', startTime:'02:30', endTime:'06:00' }, 'America/New_York'), undefined);
  assert.equal(proratedCents(12501, 1), 208);
});

test('tariff simulator resolves the same winner as scheduling for each synthetic segment', () => {
  const hourly = { ...general, hourly_cents: 12500 };
  const night = { ...post, duration_minutes: 360, hourly_cents: 13000 };
  const rates = [hourly, night, { ...night, organization_id: 'other', hourly_cents: 99999 }];
  for (const [startTime, endTime, turn, duration_minutes, cents] of [
    ['07:00', '19:00', 'day', 720, 150000], ['07:00', '13:30', 'day', 390, 81250],
    ['13:00', '19:00', 'day', 360, 75000], ['19:00', '01:00', 'night', 360, 78000],
  ]) {
    const result = simulateShiftRate(rates, 'a', { unit_id: 'u', sector_id: 's', specialty: 'Cirurgia', shift_type: 'onsite', turn, duration_minutes });
    assert.equal(result.kind, 'applied');
    assert.deepEqual(result.rate, chooseShiftRate(rates, { ...shift, startTime, endTime }));
    assert.equal(result.rate.amount_cents, cents);
  }
});

test('tariff simulator explains restrictions without treating unavailable or foreign rules as prices', () => {
  const scope = { ...post, duration_minutes: 390 };
  const unavailable = { ...post, duration_minutes: 390, active: false, hourly_cents: null };
  for (const minutes of [390, 360]) {
    const result = simulateShiftRate([post], 'a', { ...scope, duration_minutes: minutes });
    assert.deepEqual(result, { kind: 'unmatched', rule: post, mismatches: ['duration_minutes'] });
  }
  assert.deepEqual(simulateShiftRate([post, unavailable], 'a', scope), { kind: 'unmatched', rule: unavailable, mismatches: [] });
  assert.deepEqual(simulateShiftRate([{ ...post, organization_id: 'other' }], 'a', scope), { kind: 'empty' });
});

test('saved hourly rate survives rule changes and a differentiated total stays fixed', () => {
  const rate = { ...post, amount_cents: 150000, hourly_cents: 12500 };
  const previous = { ...shift, id:'existing', paymentAmount:1500, paymentAgreement:{
    mode:'default', origin:'hourly_rule', rate, hourly_rate_cents:12500, duration_minutes:720, standard_amount_cents:150000,
  } };
  const newRate = { ...rate, hourly_cents:14000, amount_cents:84000 };
  const draft = initialAgreementDraft(previous);
  assert.equal(agreementForecast(draft, newRate, previous, 360, true).final, 75000);
  assert.equal(agreementForecast(draft, newRate, previous, 360, false).final, 150000);
  assert.equal(agreementForecast(draft, newRate, previous, 360, true).scopeChanged, true);
  const override = { ...previous, paymentAmount:1800, paymentAgreement:{ ...previous.paymentAgreement, mode:'override' } };
  assert.deepEqual([agreementForecast(initialAgreementDraft(override), newRate, override, 360, true).final,
    agreementForecast({ ...draft, mode:'recorded' }, newRate, override, 360, true).final], [180000, 75000]);
  assert.equal(agreementForecast({ ...draft, mode:'default', useCurrentRate:true }, newRate, previous, 360, true).final, 84000);
});
