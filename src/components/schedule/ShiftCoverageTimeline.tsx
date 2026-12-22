'use client';
import { TimePicker } from '@/components/selection/DatePicker';
import { SingleSelect } from '@/components/selection/Select';
import { scheduleVacancy, type VacancyContext } from '@/lib/scheduleCalendar';
import { getDoctorInitial } from '@/lib/doctorName';

import { useEffect, useState } from 'react';
import { CircleCheck, CircleDashed, Pencil, Plus, UserRoundPlus, X } from 'lucide-react';
import { coverageClock, coverageDraftInterval, type CoverageDraftSegment, type editCoverageSegment } from '@/lib/coverageDraft';
import { coverageDuration, coverageMinutes, coverageSpan, type CoverageSpan } from '@/lib/fractionalCoverage';
import type { CoveragePeriodKind, Doctor, Shift } from '@/types';

export interface CoverageAssignment {
  shift?: Shift;
  doctorId?: string;
  interval: { date: string; startTime: string; endTime: string };
}

export function CoverageSplitEditor({ shift, span, timeZone, doctors, eligible, onApply, onBack }: {
  shift: Shift;
  span: CoverageSpan;
  timeZone: string;
  doctors: Doctor[];
  eligible: (assignment: CoverageAssignment) => Promise<string[]>;
  onApply: (assignments: CoverageAssignment[]) => string | undefined;
  onBack: () => void;
}) {
  const [division, setDivision] = useState(coverageClock(span.start + Math.floor(coverageMinutes(span) / 2) * 60_000, timeZone));
  const [doctorId, setDoctorId] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ key: string; ids: string[]; firstAllowed: boolean; error?: string }>();
  const first = coverageDraftInterval(coverageClock(span.start, timeZone), division, span, timeZone);
  const second = first && coverageDraftInterval(division, coverageClock(span.end, timeZone), { start: first.end, end: span.end }, timeZone);
  const key = first && second ? JSON.stringify({ first, second }) : '';
  useEffect(() => {
    if (!key) return;
    let current = true;
    const { first, second } = JSON.parse(key) as { first: CoverageAssignment['interval']; second: CoverageAssignment['interval'] };
    Promise.all([eligible({ shift, interval: first }), eligible({ interval: second })]).then(([firstIds, ids]) => {
      if (current) setResult({ key, ids, firstAllowed: firstIds.includes(shift.doctorId!) });
    }).catch(() => {
      if (current) setResult({ key, ids: [], firstAllowed: false, error: 'Não foi possível consultar os médicos elegíveis.' });
    });
    return () => { current = false; };
  }, [eligible, key, shift]);
  const checked = result?.key === key ? result : undefined;
  const allowed = checked?.firstAllowed && (!doctorId || checked.ids.includes(doctorId));
  return <div className="space-y-3" aria-labelledby="coverage-split-heading">
    <h3 id="coverage-split-heading" className="text-sm font-semibold">Dividir plantão</h3>
    <TimePicker label="Horário da divisão" value={division}
      onValueChange={next => { setDivision(next); setError(''); }}/>
    <label className="nv-label">Médico do segundo intervalo<SingleSelect className="nv-input" value={doctorId} disabled={!checked || Boolean(checked.error)}
      onChange={event => { setDoctorId(event.target.value); setError(''); }}>
      <option value="">Deixar sem médico</option>
      {doctorId && !checked?.ids.includes(doctorId) && <option value={doctorId} disabled>{doctors.find(item => item.id === doctorId)?.name || 'Médico selecionado'}</option>}
      {doctors.filter(item => checked?.ids.includes(item.id)).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </SingleSelect></label>
    {!key ? <p role="status" className="text-xs text-danger">Informe um horário entre o início e o término da alocação.</p>
      : !checked ? <p role="status" className="text-xs text-text-secondary">Consultando médicos elegíveis…</p>
        : checked.error ? <p role="status" className="text-xs text-danger">{checked.error}</p>
          : !allowed && <p role="status" className="text-xs text-danger">A divisão proposta tem um médico inelegível para o intervalo.</p>}
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="nv-button" disabled={!allowed} onClick={event => {
        const invalid = event.currentTarget.closest('[aria-labelledby="coverage-split-heading"]')?.querySelector<HTMLInputElement>('input:invalid');
        if (invalid) return void invalid.reportValidity();
        if (!first || !second) return;
        setError(onApply([{ shift, doctorId: shift.doctorId, interval: first }, ...(doctorId ? [{ doctorId, interval: second }] : [])]) || '');
      }}>Aplicar divisão</button>
      <button type="button" className="nv-button-secondary" onClick={onBack}>Voltar à alocação</button>
    </div>
  </div>;
}

export default function ShiftCoverageTimeline({ vacancyContext, result, doctors, timeZone, kind, selectedKey, selectedId, onClose, renderDoctor, renderVacancyDetails, restriction, canEdit, canAdd, onSelect, busy }: {
  vacancyContext: VacancyContext;
  result: ReturnType<typeof editCoverageSegment>;
  doctors: Doctor[];
  timeZone: string;
  kind: CoveragePeriodKind;
  selectedKey?: string;
  selectedId?: string;
  onClose?: () => void;
  renderDoctor?: (segment: CoverageDraftSegment) => React.ReactNode;
  renderVacancyDetails?: (shift: Shift) => React.ReactNode;
  restriction: (shift?: Shift) => string | undefined;
  canEdit: boolean;
  canAdd: boolean;
  onSelect: (segment: CoverageDraftSegment, split?: boolean) => void;
  busy: boolean;
}) {
  const [chooseAllocation, setChooseAllocation] = useState(false);
  const timeline = result?.segments || [];
  const selected = (item: CoverageDraftSegment) => item.key === selectedKey || Boolean(selectedId && item.shift?.id === selectedId);
  const time = (at: number) => coverageClock(at, timeZone);
  const range = (span: CoverageSpan) => `${time(span.start)}–${time(span.end)}`;
  const vacancy = (item: CoverageDraftSegment) => {
    if (!item.shift || item.shift.doctorId) return;
    const saved = coverageSpan(item.shift);
    if (saved && (saved.start !== item.start || saved.end !== item.end)) return;
    return scheduleVacancy(item.shift, vacancyContext);
  };
  const name = (item: CoverageDraftSegment) => item.shift?.doctorId
    ? doctors.find(doctor => doctor.id === item.shift?.doctorId)?.name || 'Médico escalado' : vacancy(item)?.label || 'Intervalo sem médico';
  const select = (item: CoverageDraftSegment, split = false) => {
    setChooseAllocation(false);
    onSelect(item, split);
  };
  const laneEnds: number[] = [];
  const marker = (index: number) => renderDoctor && timeline[index].shift?.doctorId ? index % 4 : undefined;
  const writableVacancy = timeline.find(item => !item.shift?.doctorId && !restriction(item.shift));
  const writableAllocations = timeline.filter(item => item.shift?.doctorId && !restriction(item.shift));
  const canAddDoctor = canEdit && (canAdd || Boolean(writableVacancy?.shift)) && (Boolean(writableVacancy) || writableAllocations.length > 0);

  const add = canAddDoctor && <button type="button" className="nv-button-secondary" onClick={() => {
    if (writableVacancy) select(writableVacancy);
    else if (writableAllocations.length === 1) select(writableAllocations[0], coverageMinutes(writableAllocations[0]) > 1);
    else setChooseAllocation(true);
  }}><Plus size={16} aria-hidden="true"/>Adicionar médico</button>;
  const complete = result?.totals.uncoveredMinutes === 0;
  const Status = complete ? CircleCheck : CircleDashed;
  const header = (
    <div className="flex items-start justify-between gap-2">
      <div><h3 className="text-base font-semibold">Cobertura do posto</h3>
        {result && !renderDoctor && <p className="mt-1 text-sm tabular-nums text-text-secondary">{range(result.span)}</p>}</div>
      {result && <strong className={renderDoctor ? 'nv-record-progress' : 'text-sm tabular-nums'} data-complete={complete}>
        {renderDoctor && <Status size={15} aria-hidden="true"/>}{Math.floor(100 * result.totals.coveredMinutes / result.totals.plannedMinutes)}% coberto</strong>}
      {onClose && <button type="button" aria-label="Recolher cobertura" onClick={onClose} className="grid size-11 shrink-0 place-items-center rounded-lg text-text-muted hover:bg-state-hover"><X size={17} aria-hidden="true"/></button>}
    </div>
  );
  const meter = result && <>
      <dl className="grid grid-cols-3 gap-2 border-y border-border py-3" aria-live="polite">
        {([['Previstas', result.totals.plannedMinutes], ['Cobertas', result.totals.coveredMinutes], ['Descobertas', result.totals.uncoveredMinutes]] as const).map(([label, minutes]) =>
          <div key={label}><dt className="text-xs text-text-muted">{label}</dt>
            <dd className={`mt-1 text-base font-semibold tabular-nums ${label === 'Descobertas' && minutes ? 'text-danger' : ''}`}>{coverageDuration(minutes)}</dd></div>)}
      </dl>
      <div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-y-1" aria-label="Barra de cobertura">
          {timeline.map((segment, index) => {
            let lane = laneEnds.findIndex(end => end <= segment.start);
            if (lane < 0) lane = laneEnds.length;
            laneEnds[lane] = segment.end;
            const duration = result.span.end - result.span.start;
            const width = (segment.end - segment.start) / duration * 100;
            return <button type="button" key={segment.key} disabled={Boolean(renderDoctor && restriction(segment.shift))} onClick={() => select(segment)} aria-pressed={selected(segment)}
              aria-label={`${name(segment)}, ${range(segment)}`} title={`${name(segment)}, ${range(segment)}`}
              data-clinician={marker(index)}
              style={{ gridArea: `${lane + 1} / 1`, width: `${width}%`, marginInlineStart: `${(segment.start - result.span.start) / duration * 100}%` }}
              data-schedule-tone={segment.shift?.doctorId ? kind : renderDoctor || vacancy(segment)?.available ? 'available' : 'unpublished'} className="nv-coverage-segment disabled:opacity-100 nv-schedule-entry min-h-11 min-w-0 overflow-hidden rounded-sm text-xs font-medium hover:brightness-95 aria-pressed:outline-2 aria-pressed:-outline-offset-2 aria-pressed:outline-primary">
              {renderDoctor ? <span aria-hidden="true" className="nv-segment-label">
                <span className="nv-segment-name">{segment.shift?.doctorId ? name(segment) : 'Sem médico'}</span>
                <span className="nv-segment-short">{segment.shift?.doctorId ? getDoctorInitial(name(segment)) : <UserRoundPlus size={14}/>}</span>
                <span>{coverageDuration(coverageMinutes(segment))}</span>
              </span> : width >= 24 && <span aria-hidden="true" className="block truncate px-1">{name(segment)}</span>}
            </button>;
          })}
        </div>
        <div aria-hidden="true" className="relative mt-1 flex justify-between text-[11px] tabular-nums text-text-secondary">
          <span>{time(result.span.start)}</span>
          {renderDoctor && laneEnds.length === 1 && boundaryLabels(timeline, result.span).map(({ at, left }) =>
            <span key={at} className="absolute -translate-x-1/2" style={{ left }}>{time(at)}</span>)}
          <span>{time(result.span.end)}</span>
        </div>
      </div>
    </>;
  const entries = <>
      {renderDoctor && <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">Médicos escalados</h3>{add || (canEdit && <button type="button" className="nv-button-secondary" disabled title="Sem intervalos disponíveis"><Plus size={16}/>Adicionar médico</button>)}
      </div>}
      {chooseAllocation && <p role="status" className="text-sm text-text-secondary">Escolha o horário que deseja dividir.</p>}
      <ul aria-label="Intervalos do posto" className={renderDoctor ? 'space-y-2.5' : 'divide-y divide-border'}>
        {timeline.map((segment, index) => <li key={segment.key} data-clinician={marker(index)} className="min-w-0 space-y-2">
          {renderDoctor && segment.shift?.doctorId ? <>
            {renderDoctor(segment)}
            {chooseAllocation && !restriction(segment.shift) && <button type="button" className="nv-button-secondary" onClick={() => select(segment, true)}>Dividir este horário</button>}
          </> :
          <button type="button" aria-pressed={selected(segment)} disabled={Boolean(renderDoctor && restriction(segment.shift))} onClick={() => select(segment)} data-coverage-key={segment.key}
            className={`flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-state-hover aria-pressed:bg-primary/10 ${renderDoctor ? 'text-danger disabled:opacity-100' : ''}` }>
            {renderDoctor && <UserRoundPlus size={17} aria-hidden="true" className="shrink-0"/>}
            <span className="min-w-0 flex-1 break-words text-sm font-medium">{name(segment)}</span>
            <span className="shrink-0 text-right text-xs tabular-nums text-text-secondary">{range(segment)}<span className="block">{coverageDuration(coverageMinutes(segment))}</span></span>
            {!restriction(segment.shift) && <Pencil size={14} className="shrink-0 text-text-muted" aria-hidden="true"/>}
          </button>}
          {renderVacancyDetails && segment.shift && vacancy(segment) && renderVacancyDetails(segment.shift)}
        </li>)}
      </ul>
      {!renderDoctor && add}
    </>;
  const invalid = <p role="status" className="nv-feedback text-danger">Confira os horários e a capacidade do posto.</p>;
  if (!renderDoctor) return <section id="shift-coverage-panel" className="min-w-0 space-y-4" aria-label="Cobertura do posto">
    {header}
    {result ? <fieldset disabled={busy} className="min-w-0 space-y-3">{meter}{entries}</fieldset> : invalid}
  </section>;

  return <section id="shift-roster" className="nv-record-layout" data-single-doctor={timeline.filter(segment => segment.shift?.doctorId).length === 1} aria-label="Cobertura do posto">
    <fieldset disabled={busy} className="nv-record-meter">
      {header}
      {result ? meter : invalid}
    </fieldset>
    {result && <fieldset disabled={busy} className="nv-record-roster min-w-0 space-y-3">{entries}</fieldset>}
  </section>;
}

// Keep labels apart on small screens without changing the true width of any segment.
function boundaryLabels(segments: CoverageDraftSegment[], span: CoverageSpan) {
  const labels: { at: number; left: string }[] = [];
  let previous = 0;
  for (const { start } of segments) {
    const ratio = (start - span.start) / (span.end - span.start);
    if (ratio - previous < .22 || ratio > .78) continue;
    labels.push({ at: start, left: ratio * 100 + '%' });
    previous = ratio;
  }
  return labels;
}
