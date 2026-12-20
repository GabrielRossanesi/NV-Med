'use client';

import { useCallback, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'framer-motion';
import { CalendarDays, Clock3 } from 'lucide-react';
import { CalendarPanel, type Range } from './CalendarPanel';
import { allowed, formatField, maskField, parseField, placeholders, two, type FieldKind } from './calendar';
import { usePickerPosition } from './usePickerPosition';

type FieldProps = {
  value?: string; defaultValue?: string; onValueChange?: (value: string) => void;
  label?: string; hint?: string; timeZone?: string;
  name?: string; required?: boolean; disabled?: boolean; autoComplete?: string; className?: string;
  min?: string; max?: string; today?: string; 'aria-label'?: string; title?: string;
  clearable?: boolean; range?: Range & { revision: number };
};
type Props = FieldProps & { type: FieldKind };

function ClockColumn({ label, size, value, update }: {
  label: string; size: number; value: number; update: (n: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = ref.current;
    const active = list?.children[value] as HTMLElement | undefined;
    if (!list || !active) return;
    const top = active.offsetTop - (list.clientHeight - active.offsetHeight) / 2;
    const animate = list.contains(document.activeElement) && Math.abs(list.scrollTop - top) < 150
      && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    list.scrollTo({ top, behavior: animate ? 'smooth' : 'instant' });
  }, [value]);
  function move(event: KeyboardEvent<HTMLDivElement>) {
    const next: Record<string, number> = { ArrowUp: (value + size - 1) % size, ArrowDown: (value + 1) % size, Home: 0, End: size - 1 };
    if (!(event.key in next)) return;
    event.preventDefault();
    update(next[event.key]);
    (ref.current?.children[next[event.key]] as HTMLElement)?.focus({ preventScroll: true });
  }
  return <div>
    <div className="nv-clock-label">{label}</div>
    <div ref={ref} className="nv-clock-list" role="group" aria-label={label} onKeyDown={move}>
      {Array.from({ length: size }, (_, n) => <button key={n} type="button" tabIndex={n === value ? 0 : -1}
        aria-pressed={n === value} onClick={() => update(n)}>{two(n)}</button>)}
    </div>
  </div>;
}

function ClockPanel({ value, choose, clear }: { value: string; choose: (value: string) => void; clear?: () => void }) {
  const [hour, setHour] = useState(Number(value.slice(0, 2)));
  const [minute, setMinute] = useState(Number(value.slice(3, 5)));
  const time = two(hour) + ':' + two(minute);
  return <>
    <div className="nv-clock-columns">
      <ClockColumn label="Horas" size={24} value={hour} update={setHour}/>
      <ClockColumn label="Minutos" size={60} value={minute} update={setMinute}/>
    </div>
    <div className="nv-calendar-actions">
      {clear && <button type="button" onClick={clear}>Limpar</button>}
      <button type="button" className="nv-apply" onClick={() => choose(time)}>Aplicar {time}</button>
    </div>
  </>;
}

type PopupProps = Props & {
  anchor: HTMLElement; id: string; value: string; openClock: boolean;
  close: (restore?: boolean) => void; commit: (value: string) => void;
};

function Popup({ anchor, id, value, type, range, openClock, min, max, today, timeZone, clearable, close, commit }: PopupProps) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  const [date, setDate] = useState(value.split('T')[0]);
  const [clock, setClock] = useState(openClock);
  const [time, setTime] = useState(value.split('T')[1] || '');
  const combined = type === 'datetime-local';
  const now = new Date();
  const localToday = today || new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const height = clock ? (combined ? 366 : 318) : type === 'month' ? 348 : range?.shortcuts ? 536 : range || combined ? 464 : 420;
  const panel = usePickerPosition(anchor, present, close, clock ? 222 : 332, height, height, clock ? 290 : 380, height);

  useLayoutEffect(() => {
    if (!present) return;
    panel.current?.querySelector<HTMLElement>('[tabindex="0"]:enabled, .nv-months [aria-pressed="true"]:enabled')?.focus({ preventScroll: true });
  }, [clock, present, panel]);

  function finish(next: string) { commit(next); close(); }
  const clear = clearable ? () => finish('') : undefined;
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    if (event.key === 'Tab') {
      const focusable = panel.current?.querySelectorAll('button:enabled:not([tabindex="-1"])');
      if (focusable && event.target === focusable[event.shiftKey ? 0 : focusable.length - 1]) close();
    }
  }
  return createPortal(<motion.div ref={panel} id={id} role="dialog" popover="manual" inert={!present}
    aria-label={clock ? 'Selecionar horário' : range ? 'Selecionar período' : 'Selecionar data'}
    className="nv-options nv-calendar" onClick={event => event.stopPropagation()} onKeyDown={keys}
    initial={{ opacity: 0, y: reduced ? 0 : -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduced ? 0 : -3 }}
    transition={{ duration: reduced ? 0 : .14, ease: 'easeOut' }}>
    {combined && <div className="nv-date-tabs">
      <button type="button" aria-pressed={!clock} onClick={() => setClock(false)}>{date ? formatField(date, 'date') : 'Data'}</button>
      <button type="button" aria-pressed={clock} onClick={() => setClock(true)}>{time || 'Horário'}</button>
    </div>}
    {clock ? <ClockPanel value={combined ? time : value} clear={clear} choose={next => {
      if (!combined) finish(next);
      else if (date) finish(date + 'T' + next);
      else { setTime(next); setClock(false); }
    }}/> : <CalendarPanel value={date} today={localToday} min={min} max={max} monthly={type === 'month'}
      range={range} close={close} clear={clear} choose={next => {
        if (!combined) finish(next);
        else if (time) finish(next + 'T' + time);
        else { setDate(next); setClock(true); }
      }}/>}
  </motion.div>, anchor.closest('dialog') ?? document.body);
}

function Field({ value, defaultValue, onValueChange, disabled, required, name, autoComplete, className = 'nv-input',
  clearable = !required, ...props }: Props) {
  const { type, min, max, range } = props;
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [local, setLocal] = useState(defaultValue ?? '');
  const current = value ?? local;
  const [edit, setEdit] = useState<{ base: string; text: string; rangeRevision?: number }>();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [opening, setOpening] = useState(0);
  const [touched, setTouched] = useState(false);
  const close = useCallback((restore = true) => {
    setAnchor(null);
    if (restore) input.current?.focus({ preventScroll: true });
  }, [setAnchor]);
  const raw = edit?.base === current && edit.rangeRevision === range?.revision ? edit.text : formatField(current, type);
  const parsed = parseField(raw, type);
  const message = parsed === null ? (type === 'time' ? 'Informe um horário de 00:00 a 23:59.' : 'Use uma data válida em ' + placeholders[type] + '.')
    : parsed && !allowed(parsed, min, max) ? range?.end ? 'A data final deve ser igual ou posterior à inicial.'
      : min && parsed < min ? 'A partir de ' + formatField(min, type) + '.' : 'Até ' + formatField(max!, type) + '.' : '';
  const showError = Boolean(message && (touched || (!edit && range?.end)) && !disabled);
  useLayoutEffect(() => { input.current?.setCustomValidity(message); }, [message]);
  useLayoutEffect(() => {
    const form = input.current?.form;
    function reset() { setEdit(undefined); setLocal(defaultValue ?? ''); setTouched(false); }
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, [defaultValue]);

  function commit(next: string) {
    setEdit(undefined);
    setTouched(false);
    if (value === undefined) setLocal(next);
    onValueChange?.(next);
  }

  function manual(field: HTMLInputElement) {
    const text = maskField(field.value, type);
    const next = parseField(text, type);
    const digits = field.value.slice(0, field.selectionStart ?? field.value.length).replace(/\D/g, '').length;
    if (next !== null && (next ? allowed(next, min, max) : clearable || required)) commit(next);
    else setEdit({ base: current, text, rangeRevision: range?.revision });
    setTouched(text.length === placeholders[type].length);
    if (field.value !== text) {
      let pos = 0;
      while (pos < text.length && text.slice(0, pos).replace(/\D/g, '').length < digits) pos++;
      requestAnimationFrame(() => { if (document.activeElement === field) field.setSelectionRange(pos, pos); });
    }
  }

  const clock = type === 'time';
  const Icon = clock ? Clock3 : CalendarDays;
  function open() {
    // Reopening during an exit animation must start a fresh range or clock draft.
    setEdit(undefined);
    setOpening(previous => previous + 1);
    setAnchor(input.current?.parentElement ?? null);
  }
  return <span className={props.label ? 'nv-label' : 'block min-w-0'}>
    {props.label && <label htmlFor={id + '-field'}>{props.label}</label>}
    <span className="nv-temporal">
      <input id={id + '-field'} ref={input} type="text" role="combobox" aria-autocomplete="none" inputMode="numeric" className={className} value={raw} placeholder={placeholders[type]}
        autoComplete={autoComplete ?? 'off'} required={required} disabled={disabled} aria-label={props['aria-label']} title={props.title}
        aria-haspopup="dialog" aria-expanded={Boolean(anchor)} aria-controls={anchor ? id + opening : undefined}
        aria-invalid={showError || undefined} aria-describedby={showError ? id + '-error' : undefined}
        onChange={event => manual(event.currentTarget)} onBlur={() => {
          setTouched(true);
          if (!raw && !clearable && !required) setEdit(undefined);
        }} onInvalid={() => setTouched(true)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'F4') { event.preventDefault(); open(); }
          if (event.key === 'Escape' && (anchor || edit)) {
            event.preventDefault(); event.stopPropagation(); close(); setEdit(undefined);
          }
        }}/>
      <button type="button" aria-label={(clock ? 'Abrir relógio' : 'Abrir calendário') + ' · ' + (props.label || props['aria-label'])} disabled={disabled}
        aria-expanded={Boolean(anchor)} aria-haspopup="dialog" aria-controls={anchor ? id + opening : undefined}
        onClick={() => anchor ? close() : open()}><Icon aria-hidden="true" size={17}/></button>
      {name && <input type="hidden" name={name} value={message ? '' : parsed ?? ''} disabled={disabled}/>}
      {showError && <span id={id + '-error'} role="alert">{message}</span>}
      <AnimatePresence>{anchor && !disabled && <Popup key={opening} {...props} anchor={anchor} id={id + opening} value={current} openClock={clock}
        clearable={clearable} close={close} commit={commit}/>}</AnimatePresence>
    </span>
    {props.hint && <span className="text-xs font-normal text-text-muted">{props.hint}</span>}
  </span>;
}

export function DatePicker({ type = 'date', ...props }: FieldProps & { type?: Exclude<FieldKind, 'time'> }) {
  return <Field key={type} type={type} {...props}/>;
}

export function TimePicker(props: FieldProps) {
  return <Field type="time" {...props}/>;
}

type RangeProps = {
  labels: [string, string]; from?: string; to?: string; onChange?: Range['change'];
  names?: [string, string]; required?: boolean; endOptional?: boolean; shortcuts?: boolean; today?: string; monthly?: boolean;
};

export function DateRangePicker({ labels, from, to, names, required, endOptional, shortcuts, today, monthly, onChange }: RangeProps) {
  const [local, setLocal] = useState([from || '', to || '']);
  const [revision, setRevision] = useState(0);
  const [start, end] = onChange ? [from || '', to || ''] : local;
  const change = onChange ?? ((a, b) => setLocal([a, b]));
  // An explicit calendar selection supersedes both drafts even when the stored dates are unchanged.
  function selectRange(a: string, b: string) {
    setRevision(previous => previous + 1);
    change(a, b);
  }
  const range = { from: start, to: end, shortcuts, revision, change: selectRange, endOptional: !required || endOptional };
  const type = monthly ? 'month' : 'date';
  return <>
    <DatePicker label={labels[0]} type={type} name={names?.[0]} required={required} today={today}
      range={{ ...range, end: false }} value={start} onValueChange={next => change(next, end)}/>
    <DatePicker label={labels[1]} type={type} name={names?.[1]} required={required && !endOptional} today={today}
      range={{ ...range, end: true }} value={end} min={start} onValueChange={next => change(start, next)}/>
  </>;
}
