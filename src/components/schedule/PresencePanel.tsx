'use client';

import { SingleSelect } from '@/components/selection/Select';
import AsyncButton from '@/components/AsyncButton';
import { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { portalError } from '@/lib/doctorPortal';
import { attendanceOrigin, attendanceStatus, attendanceTime, requestShiftLocation, type AttendanceSummary, type AttendanceKind } from '@/lib/shiftAttendance';
import { notify } from '@/lib/notifications';

export const presenceLabels = { check_in: 'Check-in', check_out: 'Check-out' } as const;
const requestLabels = { pending: 'aguardando análise', approved: 'aprovada', rejected: 'rejeitada', superseded: 'encerrada' } as const;

export default function PresencePanel({ shiftId, doctor = false }: { shiftId: string; doctor?: boolean }) {
  const [data, setData] = useState<AttendanceSummary | null>(null);
  const [error, setError] = useState('');
  const [action, setAction] = useState<'record' | 'manual' | null>(null);
  const busy = action !== null;
  const [manual, setManual] = useState(false);
  const [kind, setKind] = useState<AttendanceKind>('check_in');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    const client = createClient();
    if (client) void client.rpc('nv_presence_summary', { target: shiftId }).then(result => {
      if (!active) return;
      if (result.error) setError('Não foi possível consultar os registros de presença.');
      else if (!result.data) setError('Os registros de presença estão indisponíveis para este acesso.');
      else setData(result.data);
    });
    return () => { active = false; };
  }, [shiftId, revision]);
  async function record(eventKind: AttendanceKind) {
    if (busy || !data) return;
    setError('');
    setAction('record');
    try {
      const location = data.geofence_required === false ? null : await requestShiftLocation(navigator.geolocation, window.isSecureContext);
      const result = await createClient()?.rpc('nv_record_attendance', {
        target: shiftId, event_kind: eventKind, lat: location?.latitude ?? null, lon: location?.longitude ?? null, precision_m: location?.accuracy ?? null,
      });
      if (!result) throw new Error('Conexão indisponível.');
      if (result.error) throw new Error(portalError(result.error));
      notify.success(eventKind === 'check_out' ? 'Check-out enviado para confirmação da coordenação.' : 'Check-in registrado.', { withinDialog: true });
      setRevision(value => value + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível registrar a presença.');
    } finally {
      setAction(null);
    }
  }
  async function requestManual(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError('');
    setAction('manual');
    try {
      const result = await createClient()?.rpc('nv_request_attendance_exception', {
        target: shiftId, event_kind: hasIn ? 'check_out' : kind, explanation: new FormData(event.currentTarget).get('reason'),
      });
      if (!result) throw new Error('Conexão indisponível.');
      if (result.error) throw new Error(portalError(result.error));
      notify.success('Solicitação enviada à coordenação.', { withinDialog: true });
      setManual(false);
      setRevision(value => value + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível enviar a solicitação.');
    } finally {
      setAction(null);
    }
  }
  const hasIn = data?.events.some(item => item.kind === 'check_in');
  const hasOut = data?.events.some(item => item.kind === 'check_out');
  const checkoutPending = data?.requests.some(item => item.kind === 'check_out' && item.status === 'pending' && item.source === 'gps');
  const canRecord = doctor && data?.can_record && data.configured && !hasOut && !checkoutPending;
  const canManual = canRecord && data.allow_manual;
  return <section className="space-y-3 border-t border-border pt-4">
    <h3 className="flex items-center gap-2 text-sm font-semibold"><MapPin size={17} className="text-primary"/>Presença</h3>
    {data?.status && <p className="text-sm font-medium">{attendanceStatus[data.status]}</p>}
    {!data && !error && <p className="text-sm text-text-muted">Carregando presença…</p>}
    {data && !data.events.length && !data.requests.length && <p className="text-sm text-text-muted">Nenhum registro de presença.</p>}
    {data?.events.map(item => <p key={item.kind} className="text-sm">
      {presenceLabels[item.kind]} · {attendanceTime(item.at,data.time_zone)} · {attendanceOrigin[item.result]}
    </p>)}
    {data?.requests.map((item, index) => <p key={item.id ?? index} className="text-sm text-text-muted">
      {item.source === 'gps' ? 'Declaração de check-out' : `Solicitação manual de ${presenceLabels[item.kind].toLowerCase()}`} {requestLabels[item.status]}{item.review_note && ' · ' + item.review_note}
    </p>)}
    {doctor && data?.can_record && !data.configured && <p className="text-sm text-text-muted">A unidade ainda precisa configurar o registro de presença.</p>}
    {canRecord && data.geofence_required !== false && <p className="text-xs text-text-secondary">
      A localização é coletada quando você registra presença para validar o perímetro da unidade.
    </p>}
    {canRecord && <div className="flex flex-wrap gap-2">
      <AsyncButton disabled={busy} busy={action === 'record'} pendingLabel="Registrando…" className="nv-button" type="button" onClick={() => void record(hasIn ? 'check_out' : 'check_in')}>{hasIn ? 'Declarar check-out' : 'Declarar check-in'}</AsyncButton>
      {canManual && <button className="nv-button-secondary" type="button" onClick={() => setManual(value => !value)}>Solicitar registro manual</button>}
    </div>}
    {canManual && manual && <form onSubmit={requestManual} className="space-y-3">
      <label className="nv-label">Tipo de registro<SingleSelect className="nv-input" value={hasIn ? "check_out" : kind} onChange={event => setKind(event.target.value as AttendanceKind)}>
        {!hasIn && <option value="check_in">Check-in</option>}<option value="check_out">Check-out</option>
      </SingleSelect></label>
      <label className="nv-label">Justificativa<textarea className="nv-input" name="reason" required minLength={10} maxLength={1000} rows={3}/></label>
      <AsyncButton className="nv-button-secondary" disabled={busy} busy={action === 'manual'} pendingLabel="Enviando…">Enviar à coordenação</AsyncButton>
    </form>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </section>;
}
