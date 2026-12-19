'use client';

import { SingleSelect } from '@/components/selection/Select';
import { LoadingRows } from '@/components/LoadingState';
import AsyncButton from '@/components/AsyncButton';
import { useId, useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import Dialog from '@/components/Dialog';
import { useShiftRates } from '@/components/schedule/ShiftFinancialDetails';
import ShiftRateSimulator, { ShiftRateScenarios } from '@/components/schedule/ShiftRateSimulator';
import { canEditPermission, canViewPermission } from '@/lib/permissions';
import { sectorCoveragePeriods } from '@/lib/scheduling';
import { formatHourlyInput, formatShiftMoney, parseHourlyCents, rateDurationMinutes, rateScopeLabel, sameShiftRateScope, shiftTypeLabels } from '@/lib/shiftPricing';
import { notify } from '@/lib/notifications';
import { saveShiftRate } from '@/services/supabaseService';
import { useStore } from '@/store/useStore';
import type { CoveragePeriodKind, ShiftRateRow, ShiftType } from '@/types';

function initialRateDraft(rule?: ShiftRateRow) {
  const turn: CoveragePeriodKind | '' = rule?.turn ?? '';
  const type: ShiftType | '' = rule?.shift_type ?? '';
  return {
    unit: rule?.unit_id ?? '', sector: rule?.sector_id ?? '', specialty: rule?.specialty ?? '',
    turn, type, exactDuration: rule?.duration_minutes != null,
    hours: String(Math.floor((rule?.duration_minutes ?? 0) / 60)), minutes: String((rule?.duration_minutes ?? 0) % 60),
    amount: rule?.hourly_cents != null ? formatHourlyInput(rule.hourly_cents) : '', active: rule?.active ?? true,
  };
}

function RateSettings({ organization, canEdit }: { organization: string; canEdit: boolean }) {
  const formId = useId();
  const { organizations, units, sectors } = useStore();
  const company = organizations.find(item => item.id === organization);
  const companyUnits = units.filter(item => item.organizationId === organization);
  const companySectors = sectors.filter(item => item.organizationId === organization);
  const { rates: rateRows, error, ready, reload } = useShiftRates(organization, true);
  const rates = rateRows.filter(rule => rule.hourly_cents != null || rule.amount_cents != null);
  const [editing, setEditing] = useState<ShiftRateRow | 'new' | null>(null);
  const [draft, setDraft] = useState(() => initialRateDraft());
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const existing = editing && editing !== 'new' ? editing : undefined;
  const specialties = [...new Set([...(company?.settings.specialties || []), ...companyUnits.flatMap(item => item.specialties),
    ...companySectors.flatMap(item => [...item.specialties, item.primarySpecialty || '']), ...rates.map(rule => rule.specialty || '')].filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const amount = parseHourlyCents(draft.amount);
  const duration = draft.exactDuration ? rateDurationMinutes(draft.hours, draft.minutes) : null;
  const draftScope = { unit_id: draft.unit || null, sector_id: draft.sector || null, specialty: draft.specialty || null,
    turn: draft.turn || null, shift_type: draft.type || null, duration_minutes: duration };
  const duplicate = rateRows.some(rule => rule.id !== existing?.id && !rule.post_default && sameShiftRateScope(rule, draftScope));
  const draftRule = amount != null && (!draft.exactDuration || duration != null) && !duplicate
    ? { ...draftScope, id: existing?.id || 'draft-rate', organization_id: organization, hourly_cents: amount, amount_cents: null, active: draft.active }
    : undefined;
  const draftSector = companySectors.find(item => item.id === draft.sector && item.unitId === draft.unit);
  const draftTurn = draft.turn || 'day';
  const draftStart = (draftSector && sectorCoveragePeriods(draftSector).find(period => period.kind === draftTurn)?.startTime)
    || (draftTurn === 'night' ? '19:00' : '07:00');

  function edit(rule: ShiftRateRow | 'new') {
    setEditing(rule);
    setDraft(initialRateDraft(rule === 'new' ? undefined : rule));
    setFailure('');
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || !editing || busy) return;
    setFailure('');
    if (amount === null) return setFailure('Informe um valor por hora maior que zero em reais, com até duas casas decimais.');
    if (draft.exactDuration && duration == null) return setFailure('Informe uma duração de até 24 horas.');
    if (duplicate) return setFailure('Já existe uma regra para este recorte. Edite a regra cadastrada.');
    setBusy(true);
    try {
      await saveShiftRate(organization, existing?.id || null, {
        ...draftScope, hourly_cents: amount, active: draft.active,
      });
      setEditing(null);
      notify.success('Regra financeira salva');
      reload();
    } catch (saveError) { setFailure(saveError instanceof Error ? saveError.message : 'Não foi possível salvar a regra.'); }
    finally { setBusy(false); }
  }

  return <div className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <Link href="/financeiro" className="text-sm font-semibold text-primary underline">Voltar ao financeiro</Link>
        <h1 className="nv-page-title mt-2">Valores de plantões</h1>
        <p className="mt-2 text-sm text-text-muted">Referências de {company?.name || 'empresa ativa'} para a negociação de novos plantões.</p>
      </div>
      {canEdit && <button className="nv-button" type="button" onClick={() => edit('new')} disabled={!ready}><Plus size={17} aria-hidden="true" /> Nova regra</button>}
    </header>
    <ShiftRateSimulator {...{ organization, ready, error, specialties }} rates={rateRows} units={companyUnits} sectors={companySectors} />
    <section className="nv-panel space-y-3 p-4 sm:p-5" aria-label="Valores padrão cadastrados">
      <p className="text-sm text-text-secondary">O posto tem prioridade sobre a unidade, seguida da empresa. Dentro de cada nível, o sistema prioriza especialidade, turno, duração e modalidade assistencial, nessa ordem.</p>
      {error && <p role="alert" className="text-sm text-danger">{error} <button type="button" className="font-semibold underline" onClick={reload}>Tentar novamente</button></p>}
      {!ready && !error && <LoadingRows label="Carregando referências…"/>}
      {ready && rates.length === 0 && <p className="nv-empty">Nenhum valor padrão cadastrado. Ainda é possível definir o valor diretamente na ficha do plantão.</p>}
      {ready && rates.length > 0 && <ul className="divide-y divide-border border-t border-border">
        {rates.map(rule => <li key={rule.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0"><p className="wrap-anywhere font-medium">{rateScopeLabel(rule, companyUnits.find(item => item.id === rule.unit_id)?.name, companySectors.find(item => item.id === rule.sector_id)?.name)}</p>
            <p className="mt-1 text-sm text-text-secondary">{rule.hourly_cents != null ? `${formatShiftMoney(rule.hourly_cents)}/h`
              : rule.amount_cents != null ? `Valor anterior de ${formatShiftMoney(rule.amount_cents)}` : null}
              <span className="nv-badge ml-1">{rule.hourly_cents == null ? 'Revisão necessária' : rule.active ? 'Regra ativa' : 'Regra inativa'}</span></p></div>
          {rule.post_default && rule.unit_id ? <Link className="nv-button-secondary" href={`/unidades/${rule.unit_id}`}>Ver configuração do posto</Link>
            : canEdit && <button type="button" className="nv-button-secondary" onClick={() => edit(rule)}>Editar regra</button>}
        </li>)}
      </ul>}
    </section>
    {editing && canEdit && <Dialog title={existing ? 'Editar regra financeira' : 'Nova regra financeira'} closeDisabled={busy}
      onClose={() => { if (!busy) setEditing(null); }}
      footer={<div className="flex justify-end gap-2">
        <button type="button" className="nv-button-secondary" disabled={busy} onClick={() => setEditing(null)}>Cancelar</button>
        <AsyncButton busy={busy} type="submit" form={formId} className="nv-button">Salvar regra</AsyncButton>
      </div>}>
      <form id={formId} className="space-y-4" onSubmit={save} aria-busy={busy}>
        <fieldset className="space-y-4" disabled={busy}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="nv-label">Unidade<SingleSelect className="nv-input" value={draft.unit} onChange={event => setDraft({ ...draft, unit: event.target.value, sector: '' })}>
              <option value="">Todas as unidades</option>{companyUnits.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </SingleSelect></label>
            <label className="nv-label">Posto<SingleSelect className="nv-input" value={draft.sector} disabled={!draft.unit} onChange={event => setDraft({ ...draft, sector: event.target.value })}>
              <option value="">Todos os postos</option>{companySectors.filter(item => item.unitId === draft.unit).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </SingleSelect></label>
            <label className="nv-label">Especialidade<SingleSelect className="nv-input" value={draft.specialty} onChange={event => setDraft({ ...draft, specialty: event.target.value })}>
              <option value="">Todas as especialidades</option>{specialties.map(item => <option key={item}>{item}</option>)}
            </SingleSelect></label>
            <label className="nv-label">Turno<SingleSelect className="nv-input" value={draft.turn} onChange={event => setDraft({ ...draft, turn: event.target.value as typeof draft.turn })}><option value="">Qualquer turno</option><option value="day">Diurno</option><option value="night">Noturno</option></SingleSelect></label>
            <label className="nv-label">Duração do plantão (horas)<SingleSelect className="nv-input" value={draft.exactDuration ? 'exact' : 'any'} onChange={event => setDraft({ ...draft, exactDuration: event.target.value === 'exact' })}>
              <option value="any">Qualquer duração</option><option value="exact">Duração específica</option>
            </SingleSelect></label>
            <label className="nv-label">Modalidade assistencial<SingleSelect className="nv-input" value={draft.type} onChange={event => setDraft({ ...draft, type: event.target.value as typeof draft.type })}>
              <option value="">Todas as modalidades</option>{Object.entries(shiftTypeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </SingleSelect></label>
          </div>
          {draft.exactDuration && <fieldset className="grid grid-cols-2 gap-3" aria-label="Duração específica">
            <label className="nv-label">Horas<input className="nv-input" type="number" inputMode="numeric" min={0} max={24} step={1} required value={draft.hours} onChange={event => setDraft({ ...draft, hours: event.target.value })} /></label>
            <label className="nv-label">Minutos adicionais<input className="nv-input" type="number" inputMode="numeric" min={0} max={59} step={1} required value={draft.minutes} onChange={event => setDraft({ ...draft, minutes: event.target.value })} /></label>
          </fieldset>}
          {existing?.hourly_cents == null && existing?.amount_cents != null && <p className="text-sm text-warning">Confira o valor anterior de {formatShiftMoney(existing.amount_cents)} e informe o valor por hora.</p>}
          <label className="nv-label">Valor por hora (R$)<input className="nv-input" inputMode="decimal" placeholder="0,00" required maxLength={16}
            value={draft.amount} onChange={event => setDraft({ ...draft, amount: event.target.value })}
            onBlur={() => { if (amount != null) setDraft(current => ({ ...current, amount: formatHourlyInput(amount) })); }} /></label>
          <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={draft.active} onChange={event => setDraft({ ...draft, active: event.target.checked })} /> Regra ativa</label>
          {failure && <p role="alert" className="text-sm text-danger">{failure}</p>}
        </fieldset>
        <details className="rounded-lg border border-border px-3">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Simular antes de salvar</summary>
          <div className="pb-3">
            {draftRule ? <ShiftRateScenarios organization={organization} rates={[...rateRows.filter(rule => rule.id !== draftRule.id), draftRule]}
              units={companyUnits} sectors={companySectors} unitId={draft.unit} sector={draftSector} specialty={draft.specialty || draftSector?.primarySpecialty || ''}
              type={draft.type || 'onsite'} start={draftStart} draftId={draftRule.id} />
              : <p className="text-sm text-text-secondary">{amount == null ? 'Informe um valor por hora válido para simular.'
                : draft.exactDuration && duration == null ? 'Informe uma duração válida para simular.'
                  : 'Já existe uma regra para este recorte. Edite a regra cadastrada.'}</p>}
          </div>
        </details>
      </form>
    </Dialog>}
  </div>;
}

export default function ShiftRatesPage() {
  const { currentUser, activeOrganizationId } = useStore();
  if (!canViewPermission(currentUser, 'financeiro')) return <p className="nv-panel p-5 text-sm">Seu perfil não tem acesso aos valores de plantões.</p>;
  if (!activeOrganizationId) return <p className="nv-panel p-5 text-sm">Selecione uma empresa para consultar os valores de plantões.</p>;
  return <RateSettings key={activeOrganizationId} organization={activeOrganizationId} canEdit={canEditPermission(currentUser, 'financeiro')} />;
}
