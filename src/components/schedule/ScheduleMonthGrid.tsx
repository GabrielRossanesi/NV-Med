import { List } from 'lucide-react';
import { useResultsMotion } from '../useResultsMotion';
import ScheduleAllocationList from './ScheduleAllocationList';
import type { ScheduleAllocation } from '@/lib/scheduleCalendar';

export type ScheduleMonthDay = { day: string; filled: number; required: number; entries: ScheduleAllocation[]; fractional?: boolean };
const weekdays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const dateLabel = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
const weekdayLabel = new Intl.DateTimeFormat('pt-BR', { weekday: 'long' });

function coverageLabel(item: ScheduleMonthDay) {
  const positions = item.required === 1 ? 'posto' : 'postos';
  if (item.fractional) return `${item.filled} de ${item.required} ${positions} com cobertura integral`;
  return `${item.filled} ${item.filled === 1 ? 'médico escalado' : 'médicos escalados'} para ${item.required} ${positions}`;
}

function resultLabel(count: number, vacanciesOnly: boolean) {
  const noun = vacanciesOnly ? count === 1 ? 'vaga' : 'vagas' : count === 1 ? 'item' : 'itens';
  return `${count} ${noun}`;
}

function DayCount({ item, filtered, vacanciesOnly }: { item: ScheduleMonthDay; filtered: boolean; vacanciesOnly: boolean }) {
  const title = `Cobertura total: ${coverageLabel(item)}`;
  if (filtered) return <span className="text-xs font-medium text-text-muted" title={title}>{resultLabel(item.entries.length, vacanciesOnly)}</span>;
  if (!item.required) return null;
  const ratio = Math.min(1, item.filled / item.required);
  return <span title={title}
    className={`inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums ${ratio === 1 ? 'text-success' : 'text-warning'}`}>
    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" strokeWidth="3" aria-hidden="true">
      <circle cx="10" cy="10" r="8" stroke="currentColor" opacity=".2"/>
      <circle cx="10" cy="10" r="8" stroke="currentColor" pathLength="1" strokeDasharray={`${ratio} 1`} transform="rotate(-90 10 10)"/>
    </svg>
    {`${item.filled}/${item.required}`}
  </span>;
}

export default function ScheduleMonthGrid({ days, offset, selectedDate, today, onOpenDay, onOpenEntry, onSelectDate, mobile, showEmployment, mode = 'month', filtered = false, vacanciesOnly = false }: {
  days: ScheduleMonthDay[]; offset: number; selectedDate: string; today: string; onOpenDay: (day: string, origin: HTMLButtonElement) => void;
  onOpenEntry: (entry: ScheduleAllocation, day: string, origin: HTMLButtonElement) => void;
  onSelectDate: (date: string) => void; mobile?: boolean; showEmployment: boolean;
  mode?: 'month' | 'week' | 'day'; filtered?: boolean; vacanciesOnly?: boolean;
}) {
  const results = useResultsMotion(days.length, [mode, days[0]?.day, filtered, vacanciesOnly].join('/'));
  const compact = mobile && mode !== 'day';
  const agenda = mode === 'day' || compact;
  const visible = compact ? days.filter(item => item.day === selectedDate) : days;
  const columns = agenda ? 1 : 7;
  const start = agenda ? 0 : offset;
  const headings = mode === 'month' ? weekdays : days.map(item => weekdays[new Date(`${item.day}T12:00:00`).getDay()]);
  const periodLabel = mode === 'month' ? 'mensal' : mode === 'week' ? 'semanal' : 'diário';
  return <div ref={results} className="min-w-0">
    {filtered && <p role="status" className="border-b border-border px-4 py-2 text-xs text-text-secondary">
      {days.every(item => !item.entries.length)
        ? 'Nenhum plantão ou vaga corresponde aos filtros neste período. Confira a data ou os filtros.'
        : 'Consulte a cobertura total nos detalhes do dia.'}
    </p>}
    <div tabIndex={0} role="region" aria-label={`Calendário ${periodLabel} com médicos e vagas`}
      className={`relative min-w-0 scroll-pt-12 overflow-auto rounded-b-2xl focus-visible:outline-2 focus-visible:outline-primary ${mobile || mode === 'month' ? '' : 'max-h-[75vh]'}`}>
      {compact && <div role="group" aria-label="Selecionar dia" className="grid grid-cols-7 gap-0.5 border-b border-border p-1.5">
        {headings.map(heading => <span key={heading} className="py-1 text-center text-xs font-semibold text-text-muted">{heading}</span>)}
        {days.map((item, index) => {
          const open = item.entries.some(entry => entry.vacancyState === 'available');
          const count = filtered ? resultLabel(item.entries.length, vacanciesOnly) : coverageLabel(item);
          return <button key={item.day} type="button" className="nv-grid-date"
            style={index === 0 ? { gridColumnStart: offset + 1 } : undefined}
            aria-label={[dateLabel.format(new Date(item.day + 'T12:00:00')), count, open && 'Com vaga aberta'].filter(Boolean).join('. ')}
            aria-pressed={item.day === selectedDate} aria-current={item.day === today ? 'date' : undefined}
            onClick={() => onSelectDate(item.day)}>
            <span>{Number(item.day.slice(-2))}</span>
            <span className={open ? 'nv-grid-open font-bold text-danger' : 'text-text-muted'}>
              {filtered ? item.entries.length : item.required ? `${item.filled}/${item.required}` : '–'}
            </span>
          </button>;
        })}
        <div className="col-span-full flex flex-wrap items-center justify-between gap-1 px-1 py-1 text-[11px] text-text-muted">
          <span>{filtered ? 'Resultados por dia' : 'Postos cobertos / previstos'}</span>
          {days.some(item => item.entries.some(entry => entry.vacancyState === 'available')) &&
            <span className="nv-grid-open font-semibold text-danger">Vaga aberta</span>}
        </div>
      </div>}
      <table className={`nv-grid-table w-full table-fixed border-separate border-spacing-0 ${agenda ? '' : 'min-w-[56rem]'}`}>
        <caption className="sr-only">Médicos e vagas por dia · calendário {periodLabel}</caption>
        <thead className={agenda ? 'sr-only' : 'sticky top-0 z-10'}><tr>
          {agenda ? <th scope="col">Plantões do dia</th> : headings.map(day => <th key={day} scope="col">{day}</th>)}
        </tr></thead>
        <tbody>{Array.from({ length: Math.ceil((start + visible.length) / columns) }, (_, row) => <tr key={row}>
          {Array.from({ length: columns }, (_, column) => {
            const item = visible[row * columns + column - start];
            if (!item) return <td key={column} className="nv-grid-blank"/>;
            const date = new Date(`${item.day}T12:00:00`);
            const label = dateLabel.format(date);
            const current = item.day === today;
            return <td key={item.day} data-selected={!agenda && item.day === selectedDate}
              className={agenda ? 'px-3 pb-3' : 'px-1.5 pb-2 xl:px-2'}>
              <button type="button" aria-haspopup="dialog" onClick={event => onOpenDay(item.day, event.currentTarget)}
                title={`Ver plantões de ${label}`} aria-label={`Ver plantões de ${label}`} aria-current={current ? 'date' : undefined}
                aria-describedby={`schedule-count-${item.day}`}
                className={`my-0.5 flex min-h-11 w-full items-center gap-1.5 rounded-lg px-1 text-left hover:text-primary ${agenda ? 'sticky top-0 z-10 bg-card-bg' : 'hover:bg-state-hover'}`}>
                <span className={`grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold tabular-nums ${current ? 'bg-primary text-text-inverse' : 'text-foreground'}`} aria-hidden="true">{Number(item.day.slice(-2))}</span>
                {agenda && <span className="text-sm font-semibold first-letter:uppercase">{weekdayLabel.format(date)}</span>}
                <List size={14} aria-hidden="true" className="shrink-0 text-text-muted"/>
                <span aria-hidden="true" className="ml-auto inline-flex"><DayCount item={item} filtered={filtered} vacanciesOnly={vacanciesOnly}/></span>
              </button>
              <span hidden id={`schedule-count-${item.day}`}>
                {filtered && `${resultLabel(item.entries.length, vacanciesOnly)}. `}{coverageLabel(item)}
              </span>
              <ScheduleAllocationList entries={item.entries} showEmployment={showEmployment} mode={agenda ? 'day' : mode} onOpen={(entry, origin) => onOpenEntry(entry, item.day, origin)}/>
              {!item.entries.length && <p className="py-3 text-center text-xs text-text-muted">{filtered ? 'Nenhum resultado' : 'Sem plantões'}</p>}
            </td>;
          })}
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
}
