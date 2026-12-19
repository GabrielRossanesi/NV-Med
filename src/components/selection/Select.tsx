'use client';

import { useCallback, useId, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent, type SelectHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'framer-motion';
import { Check, ChevronDown, Search } from 'lucide-react';

type Option = { value: string; label: string; disabled?: boolean };
type Multiple = { count: string; all: () => void; canSelectAll: boolean; clear: () => void; note?: string };
type PanelProps = {
  anchor: HTMLElement; id: string; label: string; initial: string; options: Option[];
  selected: Set<string>; choose: (value: string) => void; close: (restore?: boolean) => void;
  multiple?: Multiple; empty?: string;
};

function searchable(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
}

function Panel({ anchor, id, label, initial, options, selected, choose, close, multiple, empty }: PanelProps) {
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const present = useIsPresent();
  const reduced = useReducedMotion();
  const [query, setQuery] = useState(initial);
  const [cursor, setCursor] = useState(options.find(item => selected.has(item.value))?.value);
  const needle = searchable(query.trim());
  const filtered = needle ? options.filter(item => searchable(item.label).includes(needle)) : options;
  const enabled = filtered.filter(item => !item.disabled);
  const active = enabled.find(item => item.value === cursor) ?? enabled[0];
  const activeId = active && id + '-' + filtered.indexOf(active);
  const isMulti = Boolean(multiple);
  const canSearch = Boolean(multiple || options.length >= 7 || initial);
  const desiredHeight = Math.min(408, 14 + options.length * 46 + (canSearch ? 48 : 0) + (isMulti ? 92 : 0));
  const reposition = useRef<() => void>(null);

  useLayoutEffect(() => {
    const box = panel.current;
    if (!box || !present) return;
    // A top-layer popover escapes overflow while remaining in its modal's focus scope.
    box.showPopover?.();
    const viewport = window.visualViewport;
    function position() {
      if (!box) return;
      const rect = anchor.getBoundingClientRect();
      const left = (viewport?.offsetLeft ?? 0) + 8;
      const top = (viewport?.offsetTop ?? 0) + 8;
      const width = (viewport?.width ?? window.innerWidth) - 16;
      const height = (viewport?.height ?? window.innerHeight) - 16;
      const below = top + height - rect.bottom - 6;
      const above = rect.top - top - 6;
      const size = Math.min(width, Math.max(rect.width, isMulti ? 308 : 240));
      box.style.width = size + 'px';
      box.style.left = Math.max(left, Math.min(rect.left, left + width - size)) + 'px';
      const up = above > below && below < desiredHeight;
      const space = Math.min(height, Math.max(Math.min(240, height), up ? above : below));
      box.style.maxHeight = Math.min(408, space) + 'px';
      const y = up ? rect.top - box.offsetHeight - 6 : rect.bottom + 6;
      box.style.top = Math.max(top, Math.min(y, top + height - box.offsetHeight)) + 'px';
    }
    function outside(event: Event) {
      if (event.target instanceof Node && !anchor.contains(event.target) && !box?.contains(event.target)) close(false);
    }
    reposition.current = position;
    position();
    (search.current ?? list.current)?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(box);
    observer.observe(anchor);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    return () => {
      reposition.current = null;
      observer.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
    };
  }, [anchor, close, desiredHeight, isMulti, present]);

  useLayoutEffect(() => { reposition.current?.(); });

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
        if (active) choose(active.value);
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
        <input ref={search} type="search" role="combobox" aria-expanded aria-autocomplete="list" aria-controls={id}
          aria-activedescendant={activeId} aria-label={'Pesquisar · ' + label} placeholder="Pesquisar…" autoComplete="off"
          value={query} onChange={event => { event.stopPropagation(); setQuery(event.target.value); setCursor(undefined); }}/>
      </div>}
      {multiple && <div className="nv-options-tools">
        <button type="button" onClick={multiple.all} disabled={!multiple.canSelectAll}>Selecionar todos</button>
        <button type="button" onClick={multiple.clear}>Limpar seleção</button>
      </div>}
      <div id={id} ref={list} role="listbox" aria-label={label} aria-multiselectable={multiple ? true : undefined}
        tabIndex={canSearch ? -1 : 0} aria-activedescendant={activeId} className="nv-options-list">
        {filtered.map((item, index) => <div key={item.value} role="option" id={id + '-' + index}
          aria-selected={selected.has(item.value)} aria-disabled={item.disabled || undefined}
          data-active={active === item || undefined}
          onMouseDown={event => event.preventDefault()}
          onClick={() => { if (!item.disabled) { setCursor(item.value); choose(item.value); } }}>
          <span>{item.label}</span><Check size={17} strokeWidth={2.5} aria-hidden="true"/>
        </div>)}
      </div>
      {!filtered.length && <p role="status">{needle ? 'Nenhum resultado encontrado.' : empty || 'Nenhuma opção disponível.'}</p>}
      {multiple && <p role="status">{multiple.count}{multiple.note && ' · ' + multiple.note}</p>}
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
  empty?: string; disabled?: boolean;
};

export function MultiSelect({ label, placeholder, allLabel, plural, singular, options, name, value, defaultValue,
  onChange, onAll, allNote, empty, disabled }: MultiProps) {
  const { trigger, anchor, render } = useSelectPanel();
  const [local, setLocal] = useState(defaultValue ?? []);
  const items = options.map(item => typeof item === 'string' ? { value: item, label: item } : item);
  const values = value ?? local;
  const selected = new Set(values);
  const current = items.filter(item => selected.has(item.value));
  const count = current.length + ' ' + (current.length === 1 ? singular : plural);
  const allSelected = Boolean(allNote) || (current.length > 0 && current.length === items.length);
  const text = allSelected ? allLabel
    : current.length === 1 ? current[0].label : current.length ? count : placeholder;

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
        canSelectAll: Boolean(onAll) || items.some(item => !item.disabled),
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
