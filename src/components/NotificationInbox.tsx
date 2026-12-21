'use client';

import AsyncButton, { useActionSuccess } from '@/components/AsyncButton';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import Dialog from './Dialog';

type Notification = { id: string; message: string; read_at?: string; date?: string; former_day?: string; shift_id?: string;
  start_time?: string; end_time?: string; unit?: string; sector?: string; doctor?: string; request_id?: string };
type Inbox = { items: Notification[]; unread: number; total: number };
type Preferences = { offers: boolean; reminders: boolean; documents: boolean };
const labels: Record<keyof Preferences, string> = {
  offers: 'Vagas e trocas compatíveis',
  reminders: 'Lembretes de plantão',
  documents: 'Análise e vencimento de documentos',
};

export default function NotificationInbox({ preferences = false, revision = 0, documentAlerts = 0, organization, updates, onShift }: {
  preferences?: boolean; revision?: number; documentAlerts?: number;
  organization?: string; updates?: EventTarget; onShift?: (id: string, date: string) => void;
}) {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [limit, setLimit] = useState(30);
  const [retry, setRetry] = useState(0);
  const sequence = useRef(0);
  const items = inbox?.items;
  const [settings, setSettings] = useState<Preferences | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const feedback = useActionSuccess();
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [marking, setMarking] = useState('');
  useEffect(() => {
    let active = true;
    const client = createClient();
    async function load() {
      const token = ++sequence.current;
      try {
        const result = await client?.rpc('nv_action_inbox', { org: organization || null, take_count: limit });
        if (!active || sequence.current !== token) return;
        if (!result || result.error || !Array.isArray(result.data?.items)) throw new Error();
        setInbox(result.data);
        setError('');
      } catch {
        if (active && sequence.current === token) {
          setInbox(null);
          setError('Não foi possível consultar as notificações.');
        }
      }
    }
    void load();
    updates?.addEventListener('change', load);
    updates?.addEventListener('inbox', load);
    return () => {
      active = false;
      updates?.removeEventListener('change', load);
      updates?.removeEventListener('inbox', load);
    };
  }, [organization, revision, open, limit, retry, updates]);
  useEffect(() => {
    let active = true;
    if (preferences) void createClient()?.rpc('nv_notification_preferences').then(result => {
      if (active && !result.error) setSettings(result.data);
    });
    return () => { active = false; };
  }, [preferences]);
  async function markRead(id: string) {
    setError('');
    setMarking(id);
    try {
      const token = ++sequence.current;
      const result = await createClient()?.rpc('nv_action_inbox', { org: organization || null, mark_read: id, take_count: limit });
      if (!result || result.error || !Array.isArray(result.data?.items)) throw new Error();
      if (sequence.current === token) setInbox(result.data);
      else setRetry(value => value + 1);
    } catch {
      setError('Não foi possível marcar a notificação como lida.');
    } finally {
      setMarking('');
    }
  }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError('');
    setNotice('');
    feedback.clear();
    setSaving(true);
    try {
      const result = await createClient()?.rpc('nv_save_notification_preferences', {
        offers: fields.has('offers'), reminders: fields.has('reminders'), documents: fields.has('documents'),
      });
      if (!result || result.error) throw new Error();
      feedback.confirm();
      setNotice('Preferências salvas.');
    } catch {
      setError('Não foi possível salvar as preferências.');
    } finally {
      setSaving(false);
    }
  }
  const unread = inbox?.unread || 0;
  const content = <div className="space-y-3">
      {error && <p role="alert" className="nv-feedback text-danger">{error} {!items && <button className="underline" onClick={() => setRetry(value => value + 1)}>Tentar novamente</button>}</p>}
      {!items && !error && <p role="status" className="text-sm text-text-muted">Carregando notificações…</p>}
      {items?.length === 0 && <p className="nv-empty">Você ainda não tem notificações.</p>}
      <ul className="divide-y divide-border">{items?.map(item => <li key={item.id} className="py-3 text-sm wrap-anywhere">
        <p className={item.read_at ? 'text-text-secondary' : 'font-semibold'}>{item.message}</p>
        {item.date && <div className="mt-1 text-text-secondary">
          {item.doctor && <p>{item.doctor}</p>}
          <p>{item.unit}{item.sector && ' · ' + item.sector}</p>
          <p className="tabular-nums">{item.date.split('-').reverse().join('/')} · {item.start_time}–{item.end_time}</p>
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          {item.former_day && onShift && <button className="min-h-11 font-semibold text-primary underline" onClick={() => {
            setOpen(false); onShift('', item.former_day!);
          }}>Ver agenda do dia</button>}
          {item.shift_id && item.date && (item.request_id && organization
            ? <Link className="inline-flex min-h-11 items-center font-semibold text-primary underline" onClick={() => setOpen(false)}
              href={'/escala/check-in?' + new URLSearchParams({ org: organization, date: item.date, shift: item.shift_id, review: item.request_id })}>Revisar presença</Link>
            : onShift && <button className="min-h-11 font-semibold text-primary underline" onClick={() => {
              setOpen(false); onShift(item.shift_id!, item.date!);
            }}>Ver plantão</button>)}
          {!item.read_at && <AsyncButton busy={marking === item.id} type="button" disabled={Boolean(marking)} className="min-h-11 font-medium text-text-secondary underline disabled:opacity-60" onClick={() => void markRead(item.id)}>Marcar como lida</AsyncButton>}
        </div>
      </li>)}</ul>
      {inbox && inbox.total > limit && <button className="nv-button-secondary" onClick={() => setLimit(value => value + 30)}>Ver mais avisos</button>}
      {preferences && settings && <details className="border-t border-border pt-3">
        <summary className="cursor-pointer text-sm font-semibold">Preferências de avisos</summary>
        <form className="mt-3 space-y-2" onSubmit={save}>
        {Object.entries(labels).map(([key, label]) => <label className="flex items-center gap-2 text-sm" key={key}>
          <input type="checkbox" name={key} defaultChecked={settings[key as keyof Preferences]}/>{label}
        </label>)}
        <AsyncButton completed={feedback.completed} busy={saving} className="nv-button-secondary">Salvar preferências</AsyncButton>
        {notice && <p role="status" className="nv-feedback text-success">{notice}</p>}
      </form></details>}
    </div>;
  const label = unread ? `${unread} ${unread === 1 ? 'notificação não lida' : 'notificações não lidas'}` : 'Notificações';
  return <>
      <button type="button" aria-label={label} title={label} aria-haspopup="dialog" onClick={() => setOpen(true)} className="relative grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-text-secondary transition-colors hover:bg-state-hover hover:text-primary">
        <Bell size={18} aria-hidden="true" />
        {unread > 0 && <span aria-hidden="true" className="absolute -top-0.5 right-0 grid min-h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-[var(--alert-inverse)] ring-2 ring-surface">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && <Dialog title="Central de notificações" onClose={() => setOpen(false)}>
        {documentAlerts > 0 && <Link href="/documentos?status=pending" onClick={() => setOpen(false)} className="mb-4 block rounded-xl border border-warning/25 bg-warning/10 p-3 text-sm font-semibold text-warning hover:underline">
          {documentAlerts} {documentAlerts === 1 ? 'médico com documentação pendente' : 'médicos com documentação pendente'} na empresa ativa
        </Link>}
        {content}
      </Dialog>}
    </>;
}
