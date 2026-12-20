'use client';

import { DatePicker } from '@/components/selection/DatePicker';
import { SingleSelect } from '@/components/selection/Select';
import AsyncButton from '@/components/AsyncButton';
import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useWorkspaceOverview } from '@/components/WorkspaceOverviewProvider';
import { portalError } from '@/lib/doctorPortal';
import { notify } from '@/lib/notifications';
import { attendanceDuration, attendanceOrigin, attendanceStatus, attendanceTime, type AttendanceKind, type AttendanceSummary } from '@/lib/shiftAttendance';

const AttendanceMap = dynamic(() => import('./AttendanceMap'), { ssr: false });
const kinds = { check_in: 'Check-in', check_out: 'Check-out' } as const;
type Segment = { id: string; doctor_id: string | null; doctor: string | null; details: AttendanceSummary };

function Regularize({ segment, onSaved }: { segment: Segment; onSaved(): void }) {
  const [kind, setKind] = useState<AttendanceKind>('check_in');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const previous = segment.details.events.find(item => item.kind === kind);
    setBusy(true); setError('');
    const finish = notify.saving();
    try {
      const result = await createClient()?.rpc('nv_regularize_attendance', {
        target: segment.id, doctor: segment.doctor_id, event_kind: kind, expected_at: previous?.version ?? null,
        effective_local: fields.get('time'), note: fields.get('note'),
      });
      if (!result || result.error) throw new Error(result?.error?.code === '40001'
        ? 'A presença mudou. Reabra a ficha e revise os dados.'
        : result?.error ? portalError(result.error) : 'Conexão indisponível.');
      notify.success('Presença regularizada.', { withinDialog: true });
      onSaved();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Não foi possível regularizar a presença.'); }
    finally { finish(); setBusy(false); }
  }
  return <details className="border-t border-border pt-3">
    <summary className="min-h-10 cursor-pointer text-sm font-semibold text-primary">Regularizar presença</summary>
    <form className="space-y-3" onSubmit={event => void save(event)}>
      <p className="text-xs text-text-secondary">{segment.doctor} · {segment.details.time_zone}</p>
      <label className="nv-label">Registro<SingleSelect className="nv-input" value={kind} onChange={event => setKind(event.target.value as AttendanceKind)}>
        <option value="check_in">Check-in</option><option value="check_out">Check-out</option>
      </SingleSelect></label>
      <DatePicker label="Data e horário efetivos" timeZone={segment.details.time_zone} name="time" type="datetime-local" required/>
      <label className="nv-label">Justificativa<textarea className="nv-input" name="note" rows={3} required minLength={10} maxLength={1000}/></label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {segment.details.events.some(item => item.kind === kind) && <p className="text-xs text-text-secondary">O registro anterior ficará no histórico.</p>}
      <AsyncButton busy={busy} pendingLabel="Registrando…" className="nv-button">Salvar regularização</AsyncButton>
    </form>
  </details>;
}

function SegmentDetails({ segment, onSaved }: { segment: Segment; onSaved(): void }) {
  const info = segment.details;
  const checkout = info.requests.find(item => item.kind === 'check_out' && item.source === 'gps' && item.status === 'pending');
  const locations = [...info.events, ...(checkout ? [checkout] : [])];
  const centers = [...new Map(locations.flatMap(item => {
    const policy = item.policy;
    if (policy?.latitude == null || policy.longitude == null || policy.radius_m == null || !policy.geofence_required) return [];
    return [[JSON.stringify([policy.latitude,policy.longitude,policy.radius_m]),
      { latitude: policy.latitude, longitude: policy.longitude, radius: policy.radius_m }] as const];
  })).values()];
  const pins = locations.flatMap(item => {
    if (item.latitude == null || item.longitude == null) return [];
    return [{ latitude: item.latitude, longitude: item.longitude, kind: item.kind === 'check_in' ? 'in' as const : 'out' as const,
      label: kinds[item.kind], detail: [attendanceTime(item.at, info.time_zone), item.distance_m != null && `${item.distance_m} m da unidade`,
        item.accuracy_m != null && `precisão de ${item.accuracy_m} m`].filter(Boolean).join(' · ') }];
  });
  return <div className="space-y-4">
    <div><p className="font-semibold">{segment.doctor || 'Sem médico atribuído'}</p>
      <p className="text-sm text-text-secondary">{attendanceStatus[info.status]}</p>
    </div>
    <dl className="grid grid-cols-2 gap-3 border-y border-border py-3 text-sm">
      {[
        ['Início previsto', attendanceTime(info.starts_at,info.time_zone)], ['Fim previsto', attendanceTime(info.ends_at,info.time_zone)],
        ['Horas previstas', attendanceDuration(info.planned_min)], ['Horas registradas', attendanceDuration(info.recorded_min)],
      ].map(([label,value]) => <div key={label}><dt className="text-xs text-text-muted">{label}</dt><dd className="tabular-nums">{value}</dd></div>)}
    </dl>
    {!info.events.length && !checkout && <p className="text-sm text-text-muted">Nenhum registro de presença para este trecho.</p>}
    <div className="space-y-3">
      {info.events.map(item => <div key={item.kind}>
        <p className="text-sm font-semibold">{kinds[item.kind]} · {attendanceTime(item.at,info.time_zone)}</p>
        <p className="text-xs text-text-secondary">{attendanceOrigin[item.result]}</p>
        {item.delta_min != null && item.delta_min !== 0 && <p className="text-xs text-text-secondary">
          {attendanceDuration(Math.abs(item.delta_min))} {item.delta_min < 0 ? 'antes' : 'depois'} do horário previsto
        </p>}
        {(item.distance_m != null || item.accuracy_m != null) && <p className="text-xs text-text-secondary">
          {item.distance_m != null && `${item.distance_m} m da unidade`}{item.accuracy_m != null && ` · Precisão ${item.accuracy_m} m`}
        </p>}
        {item.justification && <p className="mt-1 whitespace-pre-wrap text-xs text-text-secondary">{item.justification}</p>}
        {item.captured_at && item.result === 'manual_approved' && <p className="text-xs text-text-secondary">Regularizado em {attendanceTime(item.captured_at,info.time_zone)}{item.actor && ` por ${item.actor}`}</p>}
        {Boolean(item.corrections?.length) && <details className="mt-1 text-xs text-text-secondary">
          <summary className="cursor-pointer font-medium">Registros anteriores</summary>
          <ul className="space-y-1">{item.corrections?.map((previous,index) => <li key={index}>
            {attendanceTime(previous.recorded_at,info.time_zone)} · {attendanceOrigin[previous.result]}{previous.justification && ` · ${previous.justification}`}
          </li>)}</ul>
        </details>}
      </div>)}
      {checkout && <p className="text-sm">Check-out em revisão · {attendanceTime(checkout.at,info.time_zone)}</p>}
    </div>
    {centers.length > 0 && <AttendanceMap centers={centers} pins={pins}/>}
    {info.can_regularize && <Regularize key={info.events.map(item => item.version).join(',')} segment={segment} onSaved={onSaved}/>}
  </div>;
}

export default function ShiftAttendancePanel({ target, selectedId, active, onClose }: {
  target: string; selectedId?: string; active: boolean; onClose(): void;
}) {
  const [rows, setRows] = useState<Segment[]>();
  const { live } = useWorkspaceOverview();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [view, setView] = useState<{ key?: string; id: string }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const request = useRef<{ key: string; response: Promise<{ data: Segment[] | null; error: unknown }> }>(undefined);
  const selected = rows?.find(item => item.id === (view?.key === selectedId && view ? view.id : selectedId));
  useEffect(() => {
    if (active && window.matchMedia('(max-width: 767px)').matches) heading.current?.focus();
  }, [active]);
  useEffect(() => {
    let active = true;
    const key = target + ':' + (revision + live.attendance + live.schedule);
    if (request.current?.key !== key) {
      const client = createClient();
      if (client) request.current = { key, response: Promise.resolve(client.rpc('nv_attendance_post', { target })) };
    }
    if (request.current?.key === key) void request.current.response.then(({ data, error }) => {
      if (!active) return;
      setError(Boolean(error));
      if (!error) setRows(data || []);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [target, revision, live.attendance, live.schedule]);
  const showConsolidated = rows?.length && (view?.key === selectedId && view?.id === '' || rows.length > 1);
  return <section id="shift-attendance-panel" aria-label="Check-in / Check-out" className="min-w-0 space-y-4">
    <div className="flex items-center justify-between gap-2">
      <h3 ref={heading} tabIndex={-1} className="font-semibold">Check-in / Check-out</h3>
      <button className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-state-hover" type="button" onClick={onClose}
        aria-label="Fechar painel de presença"><X size={16} aria-hidden="true"/></button>
    </div>
    {error ? <p role="alert" className="text-sm text-danger">Não foi possível consultar os registros de presença.</p>
      : !rows && <p role="status" className="text-sm text-text-muted">Consultando presença…</p>}
    {selected ? <SegmentDetails key={selected.id} segment={selected} onSaved={() => setRevision(value => value + 1)}/>
      : rows && <p className="text-sm text-text-muted">Nenhum registro de presença para este trecho.</p>}
    {Boolean(showConsolidated) && <details className="border-t border-border pt-3">
      <summary className="min-h-10 cursor-pointer text-sm font-semibold">Presença no posto</summary>
      <ul className="divide-y divide-border">
        {rows?.filter(item => item.doctor_id).map(item => <li key={item.id}>
          <button type="button" className="min-h-11 w-full rounded px-2 text-left text-sm hover:bg-state-hover"
            aria-pressed={item.id === selected?.id} onClick={() => setView({ key: selectedId, id: item.id })}>
            <span className="block font-medium">{item.doctor}</span>
            <span className="text-xs text-text-secondary">{attendanceTime(item.details.starts_at,item.details.time_zone)} · {attendanceStatus[item.details.status]}</span>
          </button>
        </li>)}
      </ul>
    </details>}
  </section>;
}
