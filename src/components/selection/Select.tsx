'use client';

import { useCallback, useId, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent, type SelectHTMLAttributes } from 'react';
import { usePickerPosition } from './usePickerPosition';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'framer-motion';
import { Check, ChevronDown, Search } from 'lucide-react';

type Option = { value: string; label: string; disabled?: boolean };
type Multiple = {
  count: (amount?: number) => string; all: () => void; canSelectAll: boolean; clear: () => void; note?: string;
  quickSelect?: (values: string[]) => void;
};
type PanelProps = {
  anchor: HTMLElement; id: string; label: string; initial: string; options: Option[];
  selected: Set<string>; choose: (value: string) => void; close: (restore?: boolean) => void;
  multiple?: Multiple; empty?: string;
};

function searchable(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
}

function Panel({ anchor, id, label, initial, options, selected, choose, close, multiple, empty }: PanelProps) {
  const search = useRef<HTMLInputElement>(null);
  const present = useIsPresent();
  const reduced = useReducedMotion();
  const [query, setQuery] = useState(initial);
  // A batch belongs to this open panel. Dismissing it leaves the applied filter intact.
  const [draft, setDraft] = useState<Set<string> | null>(null);
  const quick = multiple?.quickSelect;
  const checked = draft ?? selected;
  function pick(value: string) {
    if (!quick) return choose(value);
    if (!draft) {
      close();
      quick([value]);
      return;
    }
    const next = new Set(draft);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setDraft(next);
  }
  const [cursor, setCursor] = useState(options.find(item => selected.has(item.value))?.value);
  const needle = searchable(query.trim());
  const filtered = needle ? options.filter(item => searchable(item.label).includes(needle)) : options;
  const enabled = filtered.filter(item => !item.disabled);
  const active = enabled.find(item => item.value === cursor) ?? enabled[0];
  const activeId = active && id + '-' + filtered.indexOf(active);
  const isMulti = Boolean(multiple);
  const canSearch = Boolean(multiple || options.length >= 7 || initial);
  const desiredHeight = Math.min(408, 14 + options.length * 46 + (canSearch ? 48 : 0) + (isMulti ? 92 : 0));
  const panel = usePickerPosition(anchor, present, close, isMulti ? 308 : 240, desiredHeight);

  useLayoutEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId, query]);

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    const { key, target } = event;
    if (key === 'Escape') {
      event.preventDefault();
      close();
    } else if (key === 'Tab') {
      const buttons = panel.current?.querySelectorAll('button:enabled');
      if (!buttons?.length || (event.shiftKey ? target === search.current : target === buttons[buttons.length - 1])) close();
    } else if (!(target instanceof HTMLButtonElement)) {
      if (key === 'Enter' || (key === ' ' && !query)) {
        event.preventDefault();
        if (active) pick(active.value);
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key) && enabled.length) {
        event.preventDefault();
        const index = enabled.indexOf(active);
        const next = key === 'Home' ? 0 : key === 'End' ? enabled.length - 1
          : (index + (key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length;
        setCursor(enabled[next].value);
      }
    }
  }

  return createPortal(
    <motion.div ref={panel} popover="manual" className="nv-options" inert={!present}
      initial={{ opacity: 0, y: reduced ? 0 : -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduced ? 0 : -3 }}
      transition={{ duration: reduced ? 0 : .14, ease: 'easeOut' }}
      onKeyDown={keyDown} onClick={event => event.stopPropagation()}>
      {canSearch && <div className="nv-options-search">
        <Search size={16} aria-hidden="true"/>
        <input ref={search} data-initial-focus type="search" role="combobox" aria-expanded aria-autocomplete="list" aria-controls={id}
          aria-activedescendant={activeId} aria-label={'Pesquisar · ' + label} placeholder="Pesquisar…" autoComplete="off"
          value={query} onChange={event => { event.stopPropagation(); setQuery(event.target.value); setCursor(undefined); }}/>
      </div>}
      {multiple && <div className="nv-options-tools">
        {quick && !draft && <button type="button" disabled={!options.length} onClick={() => {
          setDraft(new Set(selected));
          search.current?.focus({ preventScroll: true });
        }}>Selecionar vários</button>}
        <button type="button" onClick={() => { if (quick) close(); multiple.all(); }} disabled={!multiple.canSelectAll}>Selecionar todos</button>
        {(!quick || draft) && <button type="button" onClick={() => draft ? setDraft(new Set()) : multiple.clear()}>Limpar seleção</button>}
      </div>}
      <div id={id} data-initial-focus={canSearch ? undefined : true} role="listbox" aria-label={label} aria-multiselectable={multiple && (!quick || draft || selected.size > 1) ? true : undefined}
        tabIndex={canSearch ? -1 : 0} aria-activedescendant={activeId} className="nv-options-list">
        {filtered.map((item, index) => <div key={item.value} role="option" id={id + '-' + index}
          aria-selected={checked.has(item.value)} aria-disabled={item.disabled || undefined}
          data-active={active === item || undefined}
          onMouseDown={event => event.preventDefault()}
          onClick={() => { if (!item.disabled) { setCursor(item.value); pick(item.value); } }}>
          <span>{item.label}</span><Check size={17} strokeWidth={2.5} aria-hidden="true"/>
        </div>)}
      </div>
      {!filtered.length && <p role="status">{needle ? 'Nenhum resultado encontrado.' : empty || 'Nenhuma opção disponível.'}</p>}
      {multiple && (draft && quick ? <div className="mt-1 flex shrink-0 items-center justify-between gap-2 border-t border-border pt-1">
        <p role="status">{multiple.count(draft.size)}</p>
        <button type="button" className="nv-button" onClick={() => {
          close();
          if (draft.size === selected.size && [...draft].every(value => selected.has(value))) return;
          quick(options.filter(item => !item.disabled && draft.has(item.value)).map(item => item.value));
        }}>Concluir</button>
      </div> : <p role="status">{multiple.count()}{multiple.note && ' · ' + multiple.note}</p>)}
    </motion.div>, anchor.closest('dialog') ?? document.body,
  );
}

export function useSelectPanel() {
  const id = useId();
  const [target, setTarget] = useState<{ anchor: HTMLElement; initial: string } | null>(null);
  const close = useCallback((restore = true) => {
    if (restore) target?.anchor.focus({ preventScroll: true });
    setTarget(null);
  }, [target]);
  const trigger = {
    'aria-haspopup': 'listbox' as const,
    'aria-controls': target ? id : undefined,
    'aria-expanded': Boolean(target),
    onClick(event: React.MouseEvent<HTMLElement>) {
      event.preventDefault();
      setTarget(target ? null : { anchor: event.currentTarget, initial: '' });
    },
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.metaKey || event.ctrlKey || event.altKey && event.key !== 'ArrowDown') return;
      if (['ArrowDown', 'ArrowUp', 'Enter', ' ', 'Home', 'End', 'F4'].includes(event.key) || event.key.length === 1) {
        event.preventDefault();
        setTarget({ anchor: event.currentTarget, initial: event.key.length === 1 ? event.key.trim() : '' });
      }
    },
  };
  function render(props: Omit<PanelProps, 'anchor' | 'initial' | 'close' | 'id'>) {
    return <AnimatePresence>{target && <Panel {...target} {...props} close={close} id={id}/>}</AnimatePresence>;
  }
  return { trigger, anchor: target?.anchor, close, render };
}

function commitOption(field: HTMLSelectElement, value: string) {
  if (field.matches(':disabled') || field.value === value) return;
  if (!Array.from(field.options).some(option => option.value === value && !option.disabled)) return;
  field.value = value;
  field.dispatchEvent(new Event('change', { bubbles: true }));
}

// The select remains the form control for validation, reset, autofill and native change handlers.
export function SingleSelect({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  const { trigger, anchor, close, render } = useSelectPanel();
  const field = anchor as HTMLSelectElement | undefined;
  // A catalog can finish loading after the picker opens. Read the updated options after React commits them.
  const [, refreshOptions] = useReducer(version => version + 1, 0);
  useLayoutEffect(() => {
    if (!field) return;
    const observer = new MutationObserver(() => {
      if (field.matches(':disabled')) close(false);
      else refreshOptions();
    });
    observer.observe(field, { childList: true, subtree: true, characterData: true, attributeFilter: ['disabled', 'value', 'label'] });
    return () => observer.disconnect();
  }, [field, close]);
  const options = field ? Array.from(field.options, option => ({
    label: option.label, value: option.value, disabled: option.disabled,
  })) : [];
  return <span className="nv-picker">
    <select {...props} {...trigger} className={className}
      onMouseDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
      }}>{children}</select>
    <ChevronDown size={16} aria-hidden="true"/>
    {render({
      options, label: props['aria-label'] || field?.labels?.[0]?.firstChild?.textContent || props.title || 'Opções',
      selected: new Set(field ? [field.value] : []),
      choose(value) {
        close();
        if (field) commitOption(field, value);
      },
    })}
  </span>;
}

type MultiProps = {
  label: string; placeholder: string; allLabel: string; plural: string; singular: string;
  options: (Option | string)[]; name?: string; value?: string[]; defaultValue?: string[];
  onChange?: (next: string[]) => void; onAll?: () => void; allNote?: string;
  empty?: string; disabled?: boolean; quickSelect?: boolean;
};

export function MultiSelect({ label, placeholder, allLabel, plural, singular, options, name, value, defaultValue,
  onChange, onAll, allNote, empty, disabled, quickSelect }: MultiProps) {
  const { trigger, anchor, render } = useSelectPanel();
  const [local, setLocal] = useState(defaultValue ?? []);
  const items = options.map(item => typeof item === 'string' ? { value: item, label: item } : item);
  const values = value ?? local;
  const selected = new Set(values);
  const current = items.filter(item => selected.has(item.value));
  const count = (amount = current.length) => amount + ' ' + (amount === 1 ? singular : plural);
  const allSelected = Boolean(allNote) || (current.length > 0 && current.length === items.length);
  const text = allSelected ? allLabel
    : current.length === 1 ? current[0].label : current.length ? count() : placeholder;

  function update(next: string[]) {
    if (anchor?.matches(':disabled')) return;
    if (value === undefined) setLocal(next);
    onChange?.(next);
  }

  return <span className="nv-picker">
    <button type="button" {...trigger} disabled={disabled} aria-label={label + ' · ' + text} title={text}
      className="nv-input text-left" data-empty={!current.length && !allNote || undefined}>{text}</button>
    <ChevronDown size={16} aria-hidden="true"/>
    {name && current.map(item => <input key={item.value} type="hidden" name={name} value={item.value} disabled={disabled}/>)}
    {render({
      options: items, label, selected, empty,
      choose(item) { update(selected.has(item) ? values.filter(v => v !== item) : [...values, item]); },
      multiple: {
        count, clear: () => update([]),
        quickSelect: quickSelect ? update : undefined,
        canSelectAll: items.some(item => !item.disabled) || (!quickSelect && Boolean(onAll)),
        all() {
          if (anchor?.matches(':disabled')) return;
          if (onAll) onAll();
          else update(Array.from(new Set([...values, ...items.filter(item => !item.disabled).map(item => item.value)])));
        },
        note: allNote,
      },
    })}
  </span>;
}
