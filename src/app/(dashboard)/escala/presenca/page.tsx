'use client';

import { DatePicker } from '@/components/selection/DatePicker';
import { SingleSelect } from '@/components/selection/Select';
import { LoadingRows } from '@/components/LoadingState';
import AsyncButton from '@/components/AsyncButton';
import { useConfirmation } from '@/components/ConfirmationProvider';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import AccessGuard from '@/components/AccessGuard';
import { createClient } from '@/lib/supabase/client';
import { portalError } from '@/lib/doctorPortal';
import { useStore } from '@/store/useStore';
import { useWorkspaceOverview } from '@/components/WorkspaceOverviewProvider';
import AttendanceReport from '@/components/schedule/AttendanceReport';
import { attendanceTime } from '@/lib/shiftAttendance';

type Request = { id: string; kind: 'check_in' | 'check_out'; source?: 'manual' | 'gps'; date: string; time: string;
  at: string; unit: string; doctor: string; reason: string; zone?: string; geofence_required?: boolean | null };

function Queue({ organization }: { organization: string }) {
  const { live } = useWorkspaceOverview();
  const confirm = useConfirmation();
  const [queue, setQueue] = useState<Request[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    let active = true;
    const client = createClient();
    if (client && organization) void client.rpc('nv_attendance_queue', { org: organization }).then(result => {
      if (!active) return;
      if (result.error) setError('Não foi possível consultar as solicitações.');
      else setQueue(result.data);
    });
    return () => { active = false; };
  }, [organization, live.attendance, live.schedule]);
  async function review(event: React.FormEvent<HTMLFormElement>, item: Request) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const approve = form.get('decision') === 'approve';
    if (approve && item.source !== 'gps' && !form.get('effective')) {
      setError('Informe o horário efetivo antes de confirmar o registro manual.');
      return;
    }
    const { id } = item;
    if (!await confirm({ title: approve ? 'Confirmar registro de presença?' : 'Rejeitar registro de presença?', description: 'A decisão e a justificativa serão registradas no histórico.', tone: approve ? 'success' : 'danger', confirmLabel: approve ? 'Confirmar presença' : 'Rejeitar registro' })) return;
    setBusy(id);
    setError('');
    setNotice('');
    try {
      const result = await createClient()?.rpc('nv_review_presence', { target: id, approve, note: form.get('note'), effective_local: form.get('effective') || null });
      if (!result) throw new Error('Conexão indisponível.');
      if (result.error) throw new Error(portalError(result.error));
      setQueue(current => current?.filter(item => item.id !== id) || []);
      setNotice('Decisão de presença registrada.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível registrar a decisão.');
    } finally {
      setBusy('');
    }
  }
  return <section className="space-y-4">
    {notice && <p role="status" className="text-sm text-success">{notice}</p>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {!queue && !error && <LoadingRows label="Carregando solicitações…"/>}
    {queue?.length === 0 && <p className="text-sm text-text-muted">Nenhum registro de presença aguardando análise.</p>}
    {queue?.map(item => <article key={item.id} className="space-y-3 rounded-xl border border-border bg-card-bg p-4">
      <h2 className="font-semibold">{item.kind === 'check_in' ? 'Check-in' : 'Check-out'} · {item.doctor}</h2>
      <p className="text-sm text-text-muted">{item.unit} · {item.date.split('-').reverse().join('/')} · {item.time}</p>
      <p className="text-sm text-text-muted">{item.source === 'gps' ? item.geofence_required === false ? 'Saída sem validação geográfica' : 'Localização declarada' : 'Solicitação manual'} · {attendanceTime(item.at,item.zone)}</p>
      <p className="whitespace-pre-wrap text-sm">{item.reason}</p>
      <form onSubmit={event => void review(event, item)} className="space-y-3">
        <label className="nv-label">Decisão<SingleSelect className="nv-input" name="decision"><option value="approve">Aprovar</option><option value="reject">Rejeitar</option></SingleSelect></label>
        {item.source !== 'gps' && <DatePicker label="Data e horário efetivos" timeZone={item.zone || 'America/Sao_Paulo'} name="effective" type="datetime-local" hint="Obrigatório para aprovar. Use o horário da unidade."/>}
        <label className="nv-label">Justificativa<textarea className="nv-input" name="note" required minLength={10} maxLength={1000} rows={2}/>
          {item.source === 'gps' && <span className="text-xs font-normal text-text-muted">Para aprovar, confira a presença com um registro ou responsável da unidade e informe a fonte usada.</span>}
        </label>
        <AsyncButton busy={busy === item.id} pendingLabel="Registrando…" className="nv-button" disabled={Boolean(busy)}>Confirmar decisão</AsyncButton>
      </form>
    </article>)}
  </section>;
}
export default function AttendancePage() {
  const organization = useStore(state => state.activeOrganizationId);
  return <AccessGuard requiredPermission="escala" action="approve"><div className="space-y-5">
    <header className="border-b border-border pb-4">
      <Link href="/escala" className="text-sm font-semibold text-primary underline">Voltar à escala</Link>
      <h1 className="mt-2 text-2xl font-bold">Presença</h1>
    </header>
    <Suspense fallback={<p role="status" className="text-sm">Consultando presença…</p>}><AttendanceReport organization={organization}/></Suspense>
    <details className="nv-panel space-y-3 p-4">
      <summary className="cursor-pointer font-semibold">Revisão de presença</summary>
      <Queue key={organization} organization={organization}/>
    </details>
  </div></AccessGuard>;
}
