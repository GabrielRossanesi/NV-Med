'use client';

import { useState } from 'react';
import AsyncButton from '@/components/AsyncButton';
import Dialog from '@/components/Dialog';
import { notify } from '@/lib/notifications';
import { canManageCompanySettings } from '@/lib/permissions';
import { defaultViewNames, maxViewNameLength, parseViewNames, viewKeys, type ScheduleViewNames } from '@/lib/scheduleLabels';
import { useStore } from '@/store/useStore';

export default function ScheduleViewNamesButton({ inMenu = false }: { inMenu?: boolean }) {
  const company = useStore(state => state.organizations.find(item => item.id === state.activeOrganizationId));
  const allowed = useStore(state => canManageCompanySettings(state.currentUser));
  const [open, setOpen] = useState(false);
  if (!company || !allowed) return null;
  return <>
    <button type="button" className={inMenu
      ? 'block min-h-12 w-full text-left text-sm font-semibold text-primary hover:underline'
      : 'nv-button-secondary'} onClick={() => setOpen(true)}>Nomes das escalas</button>
    {open && <NamesEditor key={company.id} org={company.id}
      initial={parseViewNames(company.settings.scheduleViewNames) ?? defaultViewNames} onClose={() => setOpen(false)}/>}
  </>;
}

function NamesEditor({ org, initial, onClose }: { org: string; initial: ScheduleViewNames; onClose: () => void }) {
  const [expected] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    if (busy) return;
    const names = parseViewNames(draft);
    if (!names) return setError('Preencha os quatro nomes sem repetir nenhum deles.');
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/workspace/schedule-names', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ org, names, expected }),
      });
      if (response.status === 409) return setError('As configurações mudaram. Atualize a página e confira os nomes.');
      if (response.status === 403) return setError('Você não tem permissão para editar as configurações desta empresa.');
      if (response.status !== 204) throw new Error();
      useStore.setState(state => ({ organizations: state.organizations.map(item => item.id === org
        ? { ...item, settings: { ...item.settings, scheduleViewNames: names } } : item) }));
      onClose();
      notify.success('Nomes das escalas salvos.');
    } catch {
      setError('Não foi possível salvar os nomes. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }
  return <Dialog title="Nomes das escalas" onClose={onClose} closeDisabled={busy}
    footer={<div className="flex flex-wrap items-center justify-end gap-2">
      <button type="button" disabled={busy} className="mr-auto min-h-11 text-sm font-semibold text-primary max-sm:w-full"
        onClick={() => { setDraft(defaultViewNames); setError(''); }}>Restaurar padrões</button>
      <button type="button" className="nv-button-secondary max-sm:flex-1" disabled={busy} onClick={onClose}>Cancelar</button>
      <AsyncButton type="submit" form="schedule-view-names" className="nv-button max-sm:flex-1" busy={busy} spinner>Salvar nomes</AsyncButton>
    </div>}>
    <form id="schedule-view-names" className="space-y-4" onSubmit={event => { event.preventDefault(); void save(); }}>
      <p className="text-sm text-text-secondary">Os nomes aparecem no menu da Escala Geral para toda a empresa. Os vínculos e as etiquetas permanecem iguais.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {viewKeys.map(key => <label className="nv-label min-w-0" key={key}>{defaultViewNames[key]}
          <input className="nv-input" value={draft[key]} required disabled={busy} maxLength={maxViewNameLength}
            onChange={event => { setDraft({ ...draft, [key]: event.target.value }); setError(''); }}/>
        </label>)}
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </form>
  </Dialog>;
}
