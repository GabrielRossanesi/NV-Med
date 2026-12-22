'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Tags } from 'lucide-react';
import Dialog from '@/components/Dialog';
import { createClient } from '@/lib/supabase/client';
import { allocationLabels, initialLabels, labelStyle, labelVisible, type LabelData, type ScheduleLabel } from '@/lib/scheduleLabels';
import type { Shift } from '@/types';

type Operation = 'preferences' | 'reset' | 'assign' | 'save' | 'move' | 'toggle';
const empty: LabelData = { labels: [], assignments: {}, choices: {} };

export function useScheduleLabels(org: string, catalogOnly = false) {
  const [data, setData] = useState<LabelData>(empty);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const writing = useRef(false);
  const request = useRef(0);

  const load = useCallback((signal?: AbortSignal) => {
    if (!org) return;
    const version = ++request.current;
    async function fetchLabels() {
      const result = await createClient()?.rpc('nv_schedule_labels', { org, catalog_only: catalogOnly });
      if (!result || result.error || !Array.isArray(result.data?.labels)) throw new Error();
      return result.data as LabelData;
    }
    return fetchLabels().then(next => {
      if (signal?.aborted || version !== request.current) return;
      setData(next);
      setStatus('ready');
    }).catch(() => {
      if (!signal?.aborted && version === request.current) setStatus('error');
    });
  }, [org, catalogOnly]);

  useEffect(() => {
    const controller = new AbortController();
    function onFocus() { if (!writing.current) void load(controller.signal); }
    onFocus();
    window.addEventListener('focus', onFocus);
    return () => { controller.abort(); window.removeEventListener('focus', onFocus); };
  }, [load]);

  async function save(operation: Operation, payload: object) {
    if (writing.current || status !== 'ready') return false;
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await createClient()?.rpc('nv_write_schedule_labels', { org, operation, payload });
      if (result?.error?.code === '23505') {
        setError('Já existe uma etiqueta com esse nome.');
        return false;
      }
      if (!result || result.error) throw new Error();
      await load();
      return true;
    } catch {
      setError('Não foi possível salvar. Confira suas permissões e atualize a tela.');
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  return { data, status, busy, error, clearError: () => setError(''), save, load };
}

export const LabelContext = createContext<ReturnType<typeof useScheduleLabels> | null>(null);

function LabelScope({ org, children }: { org: string; children: ReactNode }) {
  const state = useScheduleLabels(org);
  return <LabelContext.Provider value={state}>{children}</LabelContext.Provider>;
}

export function ScheduleLabelProvider({ org, user, children }: { org: string; user: string; children: ReactNode }) {
  return <LabelScope key={org + ':' + user} org={org}>{children}</LabelScope>;
}

export function LabelBadge({ label, provisional }: { label: ScheduleLabel; provisional?: boolean }) {
  return <span className="nv-badge wrap-anywhere" data-employment-badge={label.employment || 'manual'} style={labelStyle(label.color)}>
    {label.name}{provisional && ' (previsto)'}
  </span>;
}

type Segment = Pick<Shift, 'id' | 'employmentType' | 'doctorId'>;

export function AllocationLabels({ shift, expanded = false, vacant = !shift.doctorId }: { shift: Segment; expanded?: boolean; vacant?: boolean }) {
  const state = useContext(LabelContext);
  const labels = allocationLabels(state?.data ?? initialLabels, shift.id, shift.employmentType, !expanded);
  return <>
    {!shift.employmentType && <span className="nv-badge" data-employment-badge="none">Sem vínculo</span>}
    {(expanded ? labels : labels.slice(0, 1)).map(label =>
      <LabelBadge key={label.id} label={label} provisional={vacant}/>)}
    {!expanded && labels.length > 1 && <span className="text-xs font-semibold">
      +{labels.length - 1}<span className="sr-only"> na ficha: {labels.slice(1).map(label => label.name).join(', ')}</span>
    </span>}
  </>;
}

function LabelPicker({ shift, onClose, children }: { shift?: Segment; onClose: () => void; children?: ReactNode }) {
  const { data, busy, error, save } = useContext(LabelContext)!;
  const options = data.labels.filter(label => label.active && (!shift || !label.employment));
  // The catalog can change while this dialog is open. Keep only explicit, unsaved choices.
  const [changes, setChanges] = useState<Record<string, boolean>>({});
  const selected = (label: ScheduleLabel) => changes[label.id] ?? (shift
    ? !!data.assignments[shift.id]?.includes(label.id) : labelVisible(data, label));
  async function submit(reset = false) {
    const ids = options.filter(selected).map(label => label.id);
    const success = shift ? await save('assign', { shiftId: shift.id, doctorId: shift.doctorId ?? null, ids })
      : await save(reset ? 'reset' : 'preferences', { ids });
    if (success) onClose();
  }
  return <Dialog flow={!!children} title={shift ? 'Etiquetas do trecho' : 'Etiquetas na Escala Geral'} size="sm" onClose={onClose} closeDisabled={busy}
    footer={<div className="flex flex-wrap items-center justify-end gap-2">
      {!shift && <button type="button" className="mr-auto min-h-11 text-sm font-semibold text-primary max-sm:w-full" disabled={busy}
        onClick={() => void submit(true)}>Restaurar padrões</button>}
      <button type="button" className="nv-button-secondary max-sm:flex-1" onClick={onClose} disabled={busy}>Cancelar</button>
      <button type="button" className="nv-button max-sm:flex-1" disabled={busy} onClick={() => void submit()}>{busy ? 'Salvando…' : shift ? 'Salvar etiquetas' : 'Aplicar'}</button>
    </div>}>
    <p className="mb-3 text-sm text-text-secondary">{shift ? 'As etiquetas automáticas seguem o vínculo do trecho.' : 'Essa escolha só muda os selos que você vê nesta empresa.'}</p>
    <div className="divide-y divide-border">
      {options.map(label => <label key={label.id} className="flex min-h-12 cursor-pointer items-center gap-3 py-1">
        <input type="checkbox" className="size-4 shrink-0 accent-primary" disabled={busy} checked={selected(label)}
          onChange={event => setChanges({ ...changes, [label.id]: event.target.checked })}/>
        <LabelBadge label={label}/>
      </label>)}
      {!options.length && <p className="text-sm text-text-muted">Nenhuma etiqueta ativa.</p>}
      {children}
    </div>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </Dialog>;
}

export function LabelPreferences({ children }: { children?: ReactNode }) {
  const state = useContext(LabelContext);
  const [open, setOpen] = useState(false);
  if (!state) return null;
  if (state.status === 'error') return <button className="nv-button-secondary" type="button" onClick={() => void state.load()}>Recarregar etiquetas</button>;
  return <>
    <button type="button" className="nv-button-secondary gap-2" disabled={state.status !== 'ready'}
      onClick={() => { state.clearError(); setOpen(true); }}><Tags size={16} aria-hidden="true"/>Etiquetas</button>
    {open && <LabelPicker onClose={() => setOpen(false)}>{children}</LabelPicker>}
  </>;
}

export function SegmentLabels({ shift, canEdit }: { shift: Shift; canEdit: boolean }) {
  const state = useContext(LabelContext);
  const [open, setOpen] = useState(false);
  if (!state || state.status !== 'ready') return null;
  const manual = canEdit && state.data.labels.some(label => label.active && !label.employment);
  if (!manual && !allocationLabels(state.data, shift.id, shift.employmentType, false).length) return null;
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <span className="text-text-secondary">Etiquetas das {shift.startTime} às {shift.endTime}</span>
    <AllocationLabels shift={shift} expanded/>
    {manual && <button className="min-h-11 font-semibold text-primary" type="button"
      onClick={() => { state.clearError(); setOpen(true); }}>Editar etiquetas</button>}
    {open && manual && <LabelPicker shift={shift} onClose={() => setOpen(false)}/>}
  </div>;
}
