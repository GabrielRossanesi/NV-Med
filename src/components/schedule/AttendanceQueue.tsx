'use client';

import { DatePicker } from '@/components/selection/DatePicker';
import { SingleSelect } from '@/components/selection/Select';
import { LoadingRows } from '@/components/LoadingState';
import { useConfirmation } from '@/components/ConfirmationProvider';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { portalError } from '@/lib/doctorPortal';
import { notify } from '@/lib/notifications';
import { useWorkspaceOverview } from '@/components/WorkspaceOverviewProvider';
import { attendanceTime } from '@/lib/shiftAttendance';

export type ReviewRequest = { id: string; kind: 'check_in' | 'check_out'; source?: 'manual' | 'gps'; date: string; time: string;
  at: string; unit: string; doctor: string; reason: string; zone?: string; geofence_required?: boolean | null };

export default function AttendanceQueue({ organization, requests, onSaved }: {
  organization: string; requests?: ReviewRequest[]; onSaved?: () => void;
}) {
  const { live } = useWorkspaceOverview();
  const confirm = useConfirmation();
  const [queue, setQueue] = useState<ReviewRequest[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (requests) return;
    let active = true;
    const client = createClient();
    if (client && organization) void client.rpc('nv_attendance_queue', { org: organization }).then(result => {
      if (!active) return;
      if (result.error) setError('Não foi possível consultar as solicitações.');
      else { setError(''); setQueue(result.data); }
    });
    return () => { active = false; };
  }, [organization, live.attendance, live.schedule, requests]);
  async function review(event: React.FormEvent<HTMLFormElement>, item: ReviewRequest) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const approve = form.get('decision') === 'approve';
    if (approve && item.source !== 'gps' && !form.get('effective')) {
      setError('Informe o horário efetivo antes de confirmar o registro manual.');
      return;
    }
    const { id } = item;
    setError('');
    setNotice('');
    const saved = await confirm({
      title: approve ? 'Confirmar registro de presença?' : 'Rejeitar registro de presença?',
      description: 'A decisão e a justificativa serão registradas no histórico.',
      tone: approve ? 'success' : 'danger', confirmLabel: approve ? 'Confirmar presença' : 'Rejeitar registro',
      onConfirm: async () => {
        const finish = notify.saving();
        try {
          const result = await createClient()?.rpc('nv_review_presence', {
            target: id, approve, note: form.get('note'), effective_local: form.get('effective') || null,
          });
          if (!result || result.error) {
            setError(result?.error ? portalError(result.error) : 'Conexão indisponível.');
            notify.error('Não foi possível registrar a decisão.', { description: 'Volte ao formulário para conferir os dados.' });
            return false;
          }
          return true;
        } finally { finish(); }
      },
    });
    if (saved) {
      setQueue(current => current?.filter(item => item.id !== id) || []);
      if (requests) notify.success('Decisão de presença registrada.', { withinDialog: true });
      else setNotice('Decisão de presença registrada.');
      onSaved?.();
    }
  }
  const items = requests ?? queue;
  return <section className="space-y-4">
    {notice && <p role="status" className="text-sm text-success">{notice}</p>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {!items && !error && <LoadingRows label="Carregando solicitações…"/>}
    {items?.length === 0 && <p className="text-sm text-text-muted">Nenhum registro de presença aguardando análise.</p>}
    {items?.map(item => <article key={item.id} className="space-y-3 rounded-xl border border-border bg-card-bg p-4">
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
        <button type="submit" className="nv-button">Confirmar decisão</button>
      </form>
    </article>)}
  </section>;
}
