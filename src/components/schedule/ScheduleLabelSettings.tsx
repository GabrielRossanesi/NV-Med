'use client';

import { useContext, useState } from 'react';
import { ArrowDown, ArrowUp, Moon, Pencil, Plus, Sun } from 'lucide-react';
import Dialog from '@/components/Dialog';
import { notify } from '@/lib/notifications';
import { scheduleEmploymentNames, type ScheduleLabel } from '@/lib/scheduleLabels';
import { LabelBadge, LabelContext, useScheduleLabels } from './ScheduleLabels';
import ScheduleViewNamesButton from './ScheduleViewNames';

const palette = [
  ['Lilás', '#8150C8'], ['Âmbar', '#D88908'], ['Azul', '#2563EB'],
  ['Turquesa', '#008C86'], ['Rosa', '#CA4880'], ['Grafite', '#64748B'],
];
const newLabel: ScheduleLabel = { id: '', name: '', color: '#2563EB', employment: null, active: true, visible: true };

function Preview({ label }: { label: ScheduleLabel }) {
  return <div className="grid gap-2 sm:grid-cols-2">
    {(['day','night'] as const).map(kind => {
      const Icon = kind === 'day' ? Sun : Moon;
      return <div className="nv-schedule-entry nv-grid-shift min-w-0 p-3" key={kind} data-schedule-tone={kind}>
        <span className="flex items-center gap-1.5 text-xs font-medium">
          <Icon size={15} aria-hidden="true"/>{kind === 'day' ? 'Diurno 07:00–19:00' : 'Noturno 19:00–07:00'}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-1.5 text-sm font-semibold">Dra. Ana Ribeiro
          <LabelBadge label={{ ...label, name: label.name.trim() || 'Etiqueta' }}/>
        </span>
      </div>;
    })}
  </div>;
}

export default function ScheduleLabelSettings({ org }: { org: string }) {
  const state = useScheduleLabels(org, true);
  return <section className="nv-panel min-w-0 p-4 sm:p-6" aria-labelledby="schedule-label-settings">
    <LabelCatalog state={state}/>
  </section>;
}

export function ManageScheduleLabels() {
  const state = useContext(LabelContext)!;
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="block min-h-12 w-full text-left text-sm font-semibold text-primary hover:underline"
      disabled={state.busy} onClick={() => { state.clearError(); setOpen(true); }}>Gerenciar etiquetas</button>
    {open && <Dialog title="Gerenciar etiquetas" closeDisabled={state.busy}
      onClose={() => { state.clearError(); setOpen(false); }}>
      <LabelCatalog state={state} embedded/>
    </Dialog>}
  </>;
}

function LabelCatalog({ state, embedded = false }: { state: ReturnType<typeof useScheduleLabels>; embedded?: boolean }) {
  const { data: { labels }, status, error, clearError, save, load, busy } = state;
  const [draft, setDraft] = useState<ScheduleLabel>();
  function edit(label?: ScheduleLabel) {
    clearError();
    setDraft(label);
  }
  async function submit() {
    if (!draft?.name.trim() || busy) return;
    if (await save('save', { ...draft, name: draft.name.trim(), id: draft.id || null })) {
      edit();
      notify.success('Etiqueta salva.');
    }
  }
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      {embedded ? <p className="text-sm text-text-secondary">As alterações valem para toda a empresa.</p>
        : <h3 id="schedule-label-settings" className="text-lg font-semibold">Etiquetas da escala</h3>}
      <div className="flex flex-wrap gap-2">
        {!embedded && <ScheduleViewNamesButton/>}
        {status === 'ready' && <button className="nv-button-secondary" type="button" onClick={() => edit(newLabel)} disabled={busy}>
          <Plus size={16} aria-hidden="true"/>Nova etiqueta</button>}
      </div>
    </div>
    {status === 'loading' && <p role="status" className="mt-3 text-sm">Carregando etiquetas…</p>}
    {status === 'error' && <button type="button" className="nv-button-secondary mt-3" onClick={() => void load()}>Recarregar etiquetas</button>}
    <ol className="mt-3 divide-y divide-border">
      {labels.map((label, index) => <li key={label.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
        <div className="flex min-w-0 flex-1 basis-48 flex-wrap items-center gap-2">
          <LabelBadge label={label}/>
          <span className="text-text-secondary">{label.employment ? 'Automática · ' + scheduleEmploymentNames[label.employment] : 'Manual'}</span>
        </div>
        <span className="text-sm text-text-muted sm:w-40">{!label.active ? 'Desativada' : label.visible ? 'Visível por padrão' : 'Oculta por padrão'}</span>
        <div className="ml-auto flex items-center">
          {([-1,1] as const).map(direction => {
            const Icon = direction === -1 ? ArrowUp : ArrowDown;
            return <button key={direction} className="grid size-11 place-items-center rounded-lg hover:bg-state-hover disabled:opacity-35"
              type="button" aria-label={(direction === -1 ? 'Subir ' : 'Descer ') + label.name} disabled={busy || !labels[index + direction]}
              onClick={() => void save('move', { id: label.id, direction })}><Icon size={16}/></button>;
          })}
          <button className="grid size-11 place-items-center rounded-lg hover:bg-state-hover" type="button" disabled={busy}
            aria-label={'Editar ' + label.name} onClick={() => edit(label)}><Pencil size={16}/></button>
          <button type="button" className="min-h-11 w-24 rounded-lg font-semibold text-primary hover:bg-state-hover" disabled={busy}
            aria-label={(label.active ? 'Desativar ' : 'Reativar ') + label.name}
            onClick={() => void save('toggle', { id: label.id, expected: label.active })}>{label.active ? 'Desativar' : 'Reativar'}</button>
        </div>
      </li>)}
    </ol>
    {error && !draft && <p role="alert" className="text-sm text-danger">{error}</p>}
    {draft && <Dialog title={draft.id ? 'Editar etiqueta' : 'Nova etiqueta'} onClose={() => edit()} closeDisabled={busy}
      footer={<div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="nv-button-secondary" disabled={busy} onClick={() => edit()}>Cancelar</button>
        <button type="submit" form="schedule-label-form" className="nv-button" disabled={busy || !draft.name.trim()}>{busy ? 'Salvando…' : 'Salvar etiqueta'}</button>
      </div>}>
      <form id="schedule-label-form" className="space-y-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <label className="nv-label">Nome da etiqueta
          <input className="nv-input" required maxLength={28} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })}/>
        </label>
        <fieldset>
          <legend className="nv-label">Cor</legend>
          <div className="flex flex-wrap items-center gap-1">
            {palette.map(([name, color]) => <button type="button" key={color} aria-label={name} title={name}
              className="grid size-11 place-items-center rounded-lg border-2 border-transparent aria-pressed:border-primary"
              aria-pressed={draft.color.toLowerCase() === color.toLowerCase()} onClick={() => setDraft({ ...draft, color })}>
              <span className="size-6 rounded-full" style={{ backgroundColor: color }}/>
            </button>)}
            <label className="flex cursor-pointer items-center gap-2 text-sm text-text-secondary">
              <input type="color" className="size-11 cursor-pointer" value={draft.color} onChange={event => setDraft({ ...draft, color: event.target.value })}/>
              Outra cor
            </label>
          </div>
        </fieldset>
        <label className="nv-label">Atribuição
          <select className="nv-input" value={draft.employment || ''} onChange={event => setDraft({ ...draft,
            employment: (event.target.value || null) as ScheduleLabel['employment'] })}>
            <option value="">Manual por trecho</option>
            {Object.entries(scheduleEmploymentNames).map(([key, name]) => <option key={key} value={key}>Automática por vínculo · {name}</option>)}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" checked={draft.visible} onChange={event => setDraft({ ...draft, visible: event.target.checked })}/>
          Visível por padrão na Escala Geral
        </label>
        <Preview label={draft}/>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </form>
    </Dialog>}
  </>;
}
