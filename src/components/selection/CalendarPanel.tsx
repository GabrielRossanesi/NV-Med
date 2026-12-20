import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { allowed, calendarDays, formatField, months, offsetDay, parseField, periods, shiftMonth, two } from './calendar';

export type Range = {
  from: string; to: string; end: boolean; endOptional?: boolean; shortcuts?: boolean;
  change: (from: string, to: string) => void;
};

type Props = {
  today: string; value: string; min?: string; max?: string; monthly: boolean;
  range?: Range; choose: (day: string) => void; close: () => void; clear?: () => void;
};

export function CalendarPanel({ today, value, min, max, monthly, range, choose, close, clear }: Props) {
  const [pending, setPending] = useState('');
  const [hover, setHover] = useState('');
  const [view, setView] = useState<'days' | 'months' | 'years'>(monthly ? 'months' : 'days');
  const [cursor, setCursor] = useState(() => {
    const initial = value || range?.from || today;
    const date = min && initial < min ? min : max && initial > max ? max : initial;
    const day = date.length === 7 ? date + '-01' : date;
    return parseField(formatField(day, 'date'), 'date') || today;
  });
  const grid = useRef<HTMLDivElement>(null);
  const focusDay = useRef(false);
  const year = Number(cursor.slice(0, 4));
  const month = Number(cursor.slice(5, 7));
  const start = pending || range?.from;
  const pickingEnd = Boolean(pending || range?.end);
  const end = pickingEnd ? hover || (pending ? '' : range?.to) : range?.to;
  const lower = pending || min;
  const selected = (item: string) => range ? item === start || item === end : item === value;
  const available = (day: string) => allowed(day, lower, max) && /^[0-9]{4}-/.test(day) && !day.startsWith('0000');
  const periodAvailable = (prefix: string) => allowed(prefix, lower?.slice(0, prefix.length), max?.slice(0, prefix.length));
  const step = view === 'days' ? 1 : view === 'months' ? 12 : 144;
  const firstYear = Math.floor(year / 12) * 12;
  const label = view === 'years' ? '12 anos' : view === 'months' ? 'ano' : 'mês';

  useLayoutEffect(() => {
    if (!focusDay.current && view === 'days') return;
    const target = view === 'days' ? '[tabindex="0"]:enabled' : '[aria-pressed="true"]:enabled';
    const option = grid.current?.querySelector<HTMLButtonElement>(target) ?? grid.current?.querySelector<HTMLButtonElement>('button:enabled');
    option?.focus({ preventScroll: true });
    focusDay.current = false;
  }, [cursor, view]);

  function pick(day: string) {
    if (range && !pickingEnd) {
      setPending(day);
      setCursor(monthly ? day + '-01' : day);
      setHover('');
      focusDay.current = cursor !== day;
    } else if (range) {
      range.change(start || '', day);
      close();
    } else choose(day);
  }

  function move(day: string) {
    if (!available(day) || day === cursor) return;
    focusDay.current = true;
    setCursor(day);
    if (pickingEnd) setHover(day);
  }

  function navigate(event: KeyboardEvent) {
    const weekday = calendarDays(cursor).indexOf(cursor) % 7;
    const jumps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday };
    if (event.key in jumps) move(offsetDay(cursor, jumps[event.key]));
    else if (event.key === 'PageUp' || event.key === 'PageDown') {
      move(shiftMonth(cursor, (event.shiftKey ? 12 : 1) * (event.key === 'PageUp' ? -1 : 1)));
    } else return;
    event.preventDefault();
  }

  function browse(amount: number) {
    const next = shiftMonth(cursor, amount);
    if (view !== 'days') return setCursor(next);
    setCursor(lower && next < lower ? lower : max && next > max ? max : next);
  }

  function canMove(direction: number) {
    if (view === 'years') return direction < 0 ? firstYear > 1 && (!lower || firstYear > Number(lower.slice(0, 4)))
      : firstYear + 12 <= 9999 && (!max || firstYear + 12 <= Number(max.slice(0, 4)));
    const next = shiftMonth(cursor, step * direction);
    return /^[0-9]{4}-/.test(next) && !next.startsWith('0000') && periodAvailable(next.slice(0, view === 'days' ? 7 : 4));
  }

  const current = monthly ? today.slice(0, 7) : today;
  return <>
    <div className="nv-calendar-nav">
      <button type="button" aria-label={label + ' anterior'} disabled={!canMove(-1)}
        onClick={() => browse(-step)}><ChevronLeft size={17}/></button>
      <div aria-live="polite">
        {view === 'days' && <button type="button" onClick={() => setView('months')}>{months[month - 1]}</button>}
        <button type="button" onClick={() => setView(view === 'years' ? 'months' : 'years')}>
          {view === 'years' ? firstYear + ' – ' + (firstYear + 11) : year}
        </button>
      </div>
      <button type="button" aria-label={'Próximo ' + label} disabled={!canMove(1)}
        onClick={() => browse(step)}><ChevronRight size={17}/></button>
    </div>
    {range && <div className="nv-period-label" role="status">{pickingEnd ? 'Data final' : 'Data inicial'}
      {start && <span>{formatField(start, monthly ? 'month' : 'date')} – {end ? formatField(end, monthly ? 'month' : 'date') : '…'}</span>}
    </div>}
    {view === 'days' ? <div key={cursor.slice(0, 7)} className="nv-days" ref={grid}
      onMouseLeave={() => setHover('')} onKeyDown={navigate}>
      {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map(day => <span key={day}>{day}</span>)}
      {calendarDays(cursor).map(day => <button key={day} type="button" data-day={day} tabIndex={cursor === day ? 0 : -1}
        aria-label={formatField(day, 'date')} aria-current={day === today ? 'date' : undefined}
        data-adjacent={day.slice(0, 7) !== cursor.slice(0, 7) || undefined}
        data-in-range={Boolean(start && end && day > start && day < end) || undefined}
        aria-pressed={selected(day)} disabled={!available(day)} onMouseEnter={() => { if (pickingEnd) setHover(day); }}
        onClick={() => pick(day)}>{Number(day.slice(-2))}</button>)}
    </div> : view === 'months' ? <div ref={grid} key={year} className="nv-months" onMouseLeave={() => setHover('')}>
      {months.map((name, index) => {
        const key = cursor.slice(0, 4) + '-' + two(index + 1);
        return <button type="button" key={name} disabled={!periodAvailable(key)} aria-pressed={monthly ? selected(key) : index + 1 === month}
          data-in-range={Boolean(monthly && start && end && key > start && key < end) || undefined}
          onMouseEnter={() => { if (monthly && pickingEnd) setHover(key); }}
          onClick={() => {
            if (monthly) return pick(key);
            const next = shiftMonth(cursor, index + 1 - month);
            setCursor(lower && next < lower ? lower : max && next > max ? max : next);
            setView('days');
            focusDay.current = true;
          }}>{name}</button>;
      })}
    </div> : <div ref={grid} className="nv-months" key={firstYear}>
      {Array.from({ length: 12 }, (_, index) => firstYear + index).map(item => <button type="button" key={item}
        disabled={item < 1 || item > 9999 || !periodAvailable(String(item).padStart(4, '0'))}
        aria-pressed={item === year} onClick={() => {
          setCursor(shiftMonth(cursor, (item - year) * 12));
          setView('months');
        }}>{item}</button>)}
    </div>}
    {range?.shortcuts && !monthly && <div className="nv-periods">
      {periods(today).map(([title, from, to]) => <button key={title} type="button" onClick={() => {
        range.change(from, to); close();
      }}>{title}</button>)}
    </div>}
    <div className="nv-calendar-actions">
      <button type="button" disabled={!available(current)} onClick={() => pick(current)}>{monthly ? 'Mês atual' : 'Ir para hoje'}</button>
      {pending && range?.endOptional && <button type="button" onClick={() => { range.change(pending, ''); close(); }}>Só início</button>}
      {clear && <button type="button" onClick={clear}>Limpar</button>}
    </div>
  </>;
}
