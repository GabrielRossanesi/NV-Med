import { TimePicker } from '@/components/selection/DatePicker';
import { SingleSelect } from '@/components/selection/Select';
import { useState } from 'react';
import { coverageKindForShift, coveragePeriodLabel, sectorCoveragePeriods } from '@/lib/scheduling';
import { formatShiftDuration, formatShiftMoney, rateScopeLabel, shiftTypeLabels, simulateShiftRate } from '@/lib/shiftPricing';
import type { Sector, ShiftRateRow, ShiftType, Unit } from '@/types';

const scenarios = [
  { title: 'Plantão de 12h', segments: [[0, 720]] },
  { title: 'Plantão de 6h30', segments: [[0, 390]] },
  { title: 'Dois trechos de 6h', segments: [[0, 360], [360, 720]] },
] as const;

const differentCriterion = {
  unit_id: 'outra unidade', sector_id: 'outro posto', specialty: 'outra especialidade',
  turn: 'outro turno', shift_type: 'outra modalidade assistencial',
};

function offsetTime(start: string, offset: number) {
  const [hours, minutes] = start.split(':').map(Number);
  const total = (hours * 60 + minutes + offset) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

type SimulatorProps = {
  organization: string;
  rates: ShiftRateRow[];
  units: Unit[];
  sectors: Sector[];
};

export function ShiftRateScenarios({ organization, rates, units, sectors, unitId, sector, specialty, type, start, draftId }: SimulatorProps & {
  unitId: string;
  sector?: Sector;
  specialty: string;
  type: ShiftType;
  start: string;
  draftId?: string;
}) {
  const periods = sector ? sectorCoveragePeriods(sector) : [];
  const describe = (rule: ShiftRateRow) => rateScopeLabel(rule, units.find(unit => unit.id === rule.unit_id)?.name,
    sectors.find(item => item.id === rule.sector_id)?.name);

  return <div className="@container" aria-live="polite" aria-atomic="true">
    <div className="grid gap-3 @2xl:grid-cols-3">
      {scenarios.map(({ title, segments }) => <section key={title} aria-label={title} className="min-w-0 rounded-lg border border-border bg-surface-muted/35 p-3 sm:p-4">
        <h3 className="font-semibold text-text-primary">{title}</h3>
        <ul className="mt-2 divide-y divide-border">
          {segments.map(([from, to]) => {
            const startTime = offsetTime(start, from);
            const endTime = offsetTime(start, to);
            const turn = coverageKindForShift({ startTime, endTime }, periods);
            const result = simulateShiftRate(rates, organization, {
              unit_id: unitId || null, sector_id: sector?.id || null, specialty: specialty || null,
              shift_type: type, turn, duration_minutes: to - from,
            });
            return <li key={from} className="space-y-1 py-2 first:pt-1 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="text-xs text-text-secondary"><span className="whitespace-nowrap font-medium tabular-nums">{startTime}–{endTime}</span> · {coveragePeriodLabel(turn)}</span>
                <strong className={result.kind === 'applied' ? 'text-base tabular-nums text-text-primary' : 'text-sm text-warning'}>
                  {result.kind === 'applied' ? formatShiftMoney(result.rate.amount_cents) : 'Sem regra aplicável'}
                </strong>
              </div>
              {result.kind === 'applied' && <div className="text-xs text-text-secondary">
                <p className="wrap-anywhere"><strong>{result.rate.id === draftId ? 'Regra em edição' : 'Regra aplicada'}</strong> · {describe(result.rate)}</p>
                <p className="mt-1 tabular-nums">{formatShiftMoney(result.rate.hourly_cents)}/h × {formatShiftDuration(to - from)}</p>
              </div>}
              {result.kind === 'empty' && <p className="text-xs text-text-secondary">A empresa ainda não tem tarifas cadastradas.</p>}
              {result.kind === 'unmatched' && <div className="text-xs text-text-secondary">
                <p className="wrap-anywhere">Regra mais próxima · {describe(result.rule)}</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {!result.rule.active && <li>A regra está inativa.</li>}
                  {result.rule.hourly_cents == null && <li>A regra antiga ainda precisa de um valor por hora.</li>}
                  {result.mismatches.map(field => <li key={field}>{field === 'duration_minutes' && result.rule.duration_minutes != null
                    ? <>A regra exige {formatShiftDuration(result.rule.duration_minutes)}. Este trecho tem {formatShiftDuration(to - from)}.</>
                    : field !== 'duration_minutes' && <>A regra exige {differentCriterion[field]}.</>}</li>)}
                </ul>
              </div>}
            </li>;
          })}
        </ul>
      </section>)}
    </div>
  </div>;
}

export default function ShiftRateSimulator({ organization, rates, units, sectors, specialties, ready, error }: SimulatorProps & {
  specialties: string[];
  ready: boolean;
  error?: string;
}) {
  const [unitId, setUnitId] = useState('');
  const [sectorId, setSectorId] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [type, setType] = useState<ShiftType>('onsite');
  const [start, setStart] = useState('07:00');
  const unit = units.find(item => item.id === unitId);
  const unitSectors = sectors.filter(item => item.unitId === unit?.id);
  const sector = unitSectors.find(item => item.id === sectorId);

  return <section className="nv-panel space-y-4 p-4 sm:p-5" aria-labelledby="shift-rate-simulator-title" aria-busy={!ready && !error}>
    <div>
      <h2 id="shift-rate-simulator-title" className="nv-section-title">Simulador de tarifas</h2>
      <p className="mt-1 text-sm text-text-secondary">Compare o valor previsto por trecho com as regras cadastradas para a empresa ativa.</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <label className="nv-label">Unidade<SingleSelect className="nv-input min-w-0" value={unit?.id ?? ''} onChange={event => { setUnitId(event.target.value); setSectorId(''); }}>
        <option value="">Sem unidade específica</option>{units.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </SingleSelect></label>
      <label className="nv-label">Posto<SingleSelect className="nv-input min-w-0" value={sector?.id ?? ''} disabled={!unit} onChange={event => {
        setSectorId(event.target.value);
        const selected = unitSectors.find(item => item.id === event.target.value);
        const primary = selected?.primarySpecialty || (selected?.specialties.length === 1 ? selected.specialties[0] : '');
        if (primary) setSpecialty(primary);
      }}>
        <option value="">Sem posto específico</option>{unitSectors.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </SingleSelect></label>
      <label className="nv-label">Especialidade<SingleSelect className="nv-input min-w-0" value={specialty} onChange={event => setSpecialty(event.target.value)}>
        <option value="">Sem especialidade</option>{specialties.map(item => <option key={item}>{item}</option>)}
      </SingleSelect></label>
      <label className="nv-label">Modalidade assistencial<SingleSelect className="nv-input min-w-0" value={type} onChange={event => setType(event.target.value as ShiftType)}>
        {Object.entries(shiftTypeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </SingleSelect></label>
      <TimePicker label="Início dos cenários" className="nv-input min-w-0" value={start} onValueChange={next => setStart(next)}/>
    </div>
    {error ? <p className="text-sm text-danger">O simulador depende das referências financeiras. Tente carregá-las novamente abaixo.</p>
      : !ready ? <p role="status" className="text-sm text-text-muted">Carregando referências para simular…</p>
        : !start ? <p role="status" className="text-sm text-text-muted">Informe o horário de início para calcular os cenários.</p>
          : <ShiftRateScenarios {...{ organization, rates, units, sectors, sector, specialty, type, start }} unitId={unit?.id ?? ''} />}
  </section>;
}
