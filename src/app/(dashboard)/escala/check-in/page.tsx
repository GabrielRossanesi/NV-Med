'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import AccessGuard from '@/components/AccessGuard';
import Dialog from '@/components/Dialog';
import { LoadingRows } from '@/components/LoadingState';
import { DatePicker } from '@/components/selection/DatePicker';
import { SingleSelect } from '@/components/selection/Select';
import { AttendanceSegmentView } from '@/components/schedule/ShiftAttendancePanel';
import AttendanceQueue, { type ReviewRequest } from '@/components/schedule/AttendanceQueue';
import { useWorkspaceOverview } from '@/components/WorkspaceOverviewProvider';
import { attendanceGroup, attendanceGroups, attendanceFlags, attendanceFilters, latestMovements, matchesAttendance, type DayRow } from '@/lib/attendanceDay';
import { attendanceTime, attendanceStatus } from '@/lib/shiftAttendance';
import { createClient } from '@/lib/supabase/client';
import { useStore } from '@/store/useStore';

type Scope = { org: string; date: string; unit: string; sector: string };
type Daily = { at: string; day?: string; rows: (DayRow & { doctor_id?: string; reviews?: ReviewRequest[] })[] };

function useDay({ org, date, unit, sector }: Scope, revision: number, target?: string) {
  const { live } = useWorkspaceOverview();
  const key = JSON.stringify([org, date, unit, sector, target]);
  const [snapshot, setSnapshot] = useState<{ key: string; data?: Daily }>();
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await createClient()?.rpc('nv_attendance_day', {
          org, day_filter: date || null, unit_filter: unit || null, sector_filter: sector || null, target: target || null,
        }).abortSignal(controller.signal);
        if (!result || result.error || !Array.isArray(result.data?.rows)) throw new Error();
        if (!controller.signal.aborted) setSnapshot({ key, data: result.data });
      } catch {
        if (!controller.signal.aborted) setSnapshot({ key });
      }
    }
    void load();
    return () => controller.abort();
  }, [org, date, unit, sector, target, key, revision, live.schedule, live.directory, live.attendance]);
  return snapshot?.key === key ? snapshot : undefined;
}

function LoadError({ retry }: { retry(): void }) {
  return <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">
    Não foi possível consultar a presença.
    <button className="nv-button-secondary" onClick={retry}>Tentar novamente</button>
  </div>;
}

function Detail({ scope, target, review, revision, refresh, close }: {
  scope: Scope; target: string; review?: string; revision: number; refresh(): void; close(): void;
}) {
  const snapshot = useDay(scope, revision, target);
  const row = snapshot?.data?.rows.find(item => item.id === target);
  const requests = row?.reviews?.filter(item => !review || item.id === review) || [];
  return <Dialog title="Check-in / Check-out" size="xl" onClose={close}>
    {!snapshot ? <LoadingRows label="Consultando presença…"/> : !snapshot.data ? <LoadError retry={refresh}/> :
      !row ? <p role="status">Registro indisponível nesta empresa e data.</p> :
      <div className="space-y-4">
        <p className="text-sm text-text-secondary">{row.unit_name} · {row.sector_name || 'Sem setor'} · {row.info.time_zone}</p>
        <AttendanceSegmentView segment={{ id: row.id, doctor_id: row.doctor_id || null, doctor: row.doctor_name, details: row.info }} onSaved={refresh}/>
        {!!requests.length && <AttendanceQueue organization={scope.org} requests={requests} onSaved={refresh}/>}
        {review && !requests.length && <p role="status">Esta solicitação não está mais disponível para revisão.</p>}
      </div>}
  </Dialog>;
}

function Assignment({ row, select }: { row: DayRow; select(): void }) {
  const flags = attendanceFlags(row.info);
  return <button type="button" className="w-full space-y-1 rounded-lg p-3 text-left text-sm wrap-anywhere hover:bg-state-hover" onClick={select}>
    <span className="block font-semibold">{row.doctor_name}</span>
    <span className="block text-xs text-text-secondary">{row.unit_name} · {row.sector_name || 'Sem setor'}</span>
    <span className="block tabular-nums">{row.date.slice(5).split('-').reverse().join('/')} · {row.start_time}–{row.end_time}</span>
    <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium">
      {flags.review && <span className="text-warning">Em revisão</span>}
      {flags.late && <span className="text-danger">{row.info.status === 'late' ? 'Entrada em atraso' : 'Entrada com atraso'}</span>}
      {flags.early && <span className="text-warning">Saída antecipada</span>}
      {flags.manual && <span className="text-text-secondary">Registro manual</span>}
      {(flags.missing || row.info.status === 'awaiting_out') && <span className="text-warning">{attendanceStatus[row.info.status]}</span>}
    </span>
  </button>;
}

function Monitor({ org, initialDate, target, review }: { org: string; initialDate: string; target: string; review: string }) {
  const router = useRouter();
  const units = useStore(state => state.units).filter(item => item.organizationId === org);
  const [unit, setUnit] = useState('');
  const sectors = useStore(state => state.sectors).filter(item => item.organizationId === org && (!unit || item.unitId === unit));
  const [sector, setSector] = useState('');
  const [date, setDate] = useState(initialDate);
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState(target);
  const [revision, setRevision] = useState(0);
  const scope = { org, date, unit, sector };
  const snapshot = useDay(scope, revision);
  const data = snapshot?.data;
  const rows = data?.rows.filter(row => matchesAttendance(row, filter)) || [];
  const events = latestMovements(rows);
  const refresh = () => setRevision(value => value + 1);
  // A tolerance can expire without any database write.
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 60_000);
    return () => clearInterval(timer);
  }, []);
  return <div className="min-w-0 space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="nv-page-title">Check-in / Check-out</h1>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Link href="/escala/presenca" className="font-semibold text-primary underline">Relatório e revisões</Link>
        <button className="nv-button-secondary" onClick={refresh} aria-label="Atualizar presença"><RefreshCw size={16}/>
          {data ? 'Atualizado às ' + new Date(data.at).toLocaleTimeString('pt-BR') : 'Atualizar'}
        </button>
      </div>
    </header>
    <div className="nv-panel grid min-w-0 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
      <label className="nv-label min-w-0">Unidade<SingleSelect className="nv-input" value={unit} onChange={event => { setUnit(event.target.value); setSector(''); }}>
        <option value="">Todas as unidades</option>
        {units.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </SingleSelect></label>
      <label className="nv-label min-w-0">Setor<SingleSelect className="nv-input" value={sector} onChange={event => setSector(event.target.value)}>
        <option value="">Todos os setores</option>
        {sectors.map(item => <option key={item.id} value={item.id}>{item.name}{!unit && ' · ' + (units.find(u => u.id === item.unitId)?.name || '')}</option>)}
      </SingleSelect></label>
      <DatePicker label={date ? 'Data' : 'Data (hoje na unidade)'} value={date || data?.day || ''} onValueChange={setDate}
        timeZone={units.find(item => item.id === unit)?.timeZone} clearable/>
      <label className="nv-label min-w-0">Situação<SingleSelect className="nv-input" value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="">Todas as situações</option>
        {Object.entries(attendanceFilters).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
      </SingleSelect></label>
    </div>
    {!snapshot ? <LoadingRows label="Consultando presença…"/> : !data ? <LoadError retry={refresh}/> :
      !rows.length ? <p className="nv-empty">Nenhum plantão com controle de presença para esta data e estes filtros.</p> : <>
        <div className="grid items-start gap-4 lg:grid-cols-3">
          {Object.entries(attendanceGroups).map(([key, label]) => {
            const group = rows.filter(row => attendanceGroup(row) === key);
            return <section key={key} className="nv-panel min-w-0 p-2">
              <h2 className="flex items-center justify-between gap-2 border-b border-border p-3 font-semibold">{label}
                <span className={group.length ? 'text-primary' : 'text-text-muted'}>{group.length}</span></h2>
              <ul className="max-h-96 divide-y divide-border overflow-y-auto">{group.map(row =>
                <li key={row.id}><Assignment row={row} select={() => setSelected(row.id)}/></li>)}</ul>
            </section>;
          })}
        </div>
        <section className="nv-panel min-w-0 p-4 sm:p-5">
          <h2 className="nv-section-title mb-2">Últimas movimentações</h2>
          {!events.length && <p className="text-sm text-text-muted">Nenhuma entrada ou saída registrada.</p>}
          <ul className="divide-y divide-border">{events.map(({ row, event }) =>
            <li key={row.id + event.kind}><button onClick={() => setSelected(row.id)}
              className="grid w-full grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg py-3 text-left text-sm wrap-anywhere hover:bg-state-hover md:grid-cols-[10rem_5rem_1fr_1fr]">
              <time className="tabular-nums" dateTime={event.at}>{attendanceTime(event.at,row.info.time_zone)}</time>
              <span className={event.kind === 'check_in' ? 'font-medium text-primary' : 'text-text-secondary'}>{event.kind === 'check_in' ? 'Entrada' : 'Saída'}</span>
              <span className="font-semibold max-md:col-span-2">{row.doctor_name}</span>
              <span className="text-text-secondary max-md:col-span-2">{row.unit_name} · {row.sector_name || 'Sem setor'}</span>
            </button></li>)}</ul>
        </section>
      </>}
    {selected && <Detail scope={scope} target={selected} review={target === selected ? review : undefined} revision={revision} refresh={refresh}
      close={() => { setSelected(''); if (target) router.replace('/escala/check-in'); }}/>}
  </div>;
}

function CompanyMonitor() {
  const params = useSearchParams();
  const org = useStore(state => state.activeOrganizationId);
  if (!org || (params.get('org') && params.get('org') !== org)) return <p role="status">Selecione a empresa do registro ou <Link className="underline" href="/escala/check-in">abra a empresa atual</Link>.</p>;
  const date = params.get('date') || '';
  return <Monitor key={org + params.toString()} org={org} initialDate={/^\d{4}-\d{2}-\d{2}$/.test(date) ? date : ''}
    target={params.get('shift') || ''} review={params.get('review') || ''}/>;
}

export default function CheckInPage() {
  return <AccessGuard requiredPermission="escala" action="approve">
    <Suspense fallback={<LoadingRows label="Carregando presença…"/>}><CompanyMonitor/></Suspense>
  </AccessGuard>;
}
