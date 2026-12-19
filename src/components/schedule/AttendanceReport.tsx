'use client';

import { SingleSelect } from '@/components/selection/Select';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useWorkspaceOverview } from '@/components/WorkspaceOverviewProvider';
import { useStore } from '@/store/useStore';
import { attendanceDuration, attendanceOrigin, attendanceStatus, attendanceTime, type AttendanceReport as Report, type AttendanceReportRow } from '@/lib/shiftAttendance';
import { localDate } from '@/lib/scheduling';
import { downloadBlob } from '@/lib/csv';

function Row({ row }: { row: AttendanceReportRow }) {
  const info = row.info;
  const events = ['check_in','check_out'].map(kind => info.events.find(event => event.kind === kind));
  return <tr className="border-t border-border align-top">
    <td className="p-3"><span className="block font-medium">{row.doctor_name}</span><span className="text-xs text-text-muted">{row.unit_name}{row.sector_name && ` · ${row.sector_name}`}</span></td>
    <td className="p-3 tabular-nums">{attendanceTime(info.starts_at,info.time_zone)}<span className="block text-xs text-text-muted">Fim {attendanceTime(info.ends_at,info.time_zone)}</span></td>
    {events.map((event,index) => <td className="p-3 tabular-nums" key={index}>
      {attendanceTime(event?.at,info.time_zone)}
      {event && <p className="text-xs text-text-muted">{attendanceOrigin[event.result]}</p>}
      {event?.delta_min != null && event.delta_min !== 0 && <p className="text-xs">{attendanceDuration(Math.abs(event.delta_min))} {event.delta_min < 0 ? 'antes' : 'depois'}</p>}
      {event?.justification && <p className="max-w-xs wrap-anywhere text-xs text-text-secondary">{event.justification}</p>}
    </td>)}
    <td className="p-3 tabular-nums">
      {attendanceDuration(info.recorded_min)} <span className="text-text-muted">/ {attendanceDuration(info.planned_min)}</span>
      {info.recorded_min != null && info.recorded_min !== info.planned_min && <p className="text-xs text-warning">Diferença de {attendanceDuration(info.recorded_min-info.planned_min)} · conferir</p>}
    </td>
    <td className="p-3">{attendanceStatus[info.status]}{info.late && info.status !== 'late' && <span className="block text-xs text-warning">Check-in com atraso</span>}
      {info.early && info.status !== 'early' && <span className="block text-xs text-warning">Saída antecipada</span>}</td>
  </tr>;
}

function ReportPanel({ org, params }: { org: string; params: URLSearchParams }) {
  const { live } = useWorkspaceOverview();
  const units = useStore(state => state.units);
  const sectors = useStore(state => state.sectors);
  const doctors = useStore(state => state.doctors);
  const today = localDate();
  const [filters,setFilters] = useState({
    from_day:params.get('from_day') || today, through_day:params.get('through_day') || today,
    unit:params.get('unit') || '', sector:params.get('sector') || '', doctor:params.get('doctor') || '', presence:params.get('presence') || '',
    specialty:params.get('specialty') || '', employment:params.get('employment') || '', include_overlap:params.get('include_overlap') || '',
  });
  const [report,setReport] = useState<Report>();
  const [error,setError] = useState('');
  const [exportError,setExportError] = useState('');
  const [busy,setBusy] = useState(false);
  const [offset,setOffset] = useState(0);
  const [loaded,setLoaded] = useState('');
  const filterKey = JSON.stringify(filters);
  const requestKey = `${org}:${offset}:${filterKey}`;
  const page = loaded === requestKey ? report : undefined;
  useEffect(() => {
    let active = true;
    const values: typeof filters = JSON.parse(filterKey);
    const client = createClient();
    if (!client) return;
    void client.rpc('nv_attendance_report',{ org, ...Object.fromEntries(Object.entries(values).map(([key,value]) => [key,value || null])),
      include_overlap:values.include_overlap==='true',page_offset:offset }).then(({ data,error }) => {
      if (!active) return;
      setReport(error ? undefined : data);
      setError(error ? error.code === '22023' ? 'Escolha um período de até 93 dias.' : 'Não foi possível consultar a presença.' : '');
      setLoaded(requestKey);
    });
    return () => { active = false; };
  },[org,offset,filterKey,requestKey,live.attendance,live.schedule]);
  const update = (key: keyof typeof filters,value: string) => {
    setOffset(0); setExportError('');
    setFilters(current => ({ ...current,[key]:value,...key === 'unit' ? { sector:'' } : {} }));
  };
  async function exportRows(format: 'xlsx' | 'csv') {
    setBusy(true); setExportError('');
    const search = new URLSearchParams({ org, ...filters, format });
    try {
      const response = await fetch('/api/reports/attendance?' + search);
      if (!response.ok) { const body=await response.json(); throw new Error(body.error || 'Não foi possível exportar.'); }
      downloadBlob(`nvmed-presenca-${filters.from_day}-${filters.through_day}.${format}`,await response.blob());
    } catch (failure) { setExportError(failure instanceof Error ? failure.message : 'Não foi possível exportar.'); }
    finally { setBusy(false); }
  }
  return <section className="nv-panel min-w-0 space-y-4 p-4 sm:p-5" aria-labelledby="attendance-report">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="attendance-report" className="font-semibold">Relatório de presença</h2>
      <div className="flex flex-wrap gap-2">
        <button className="nv-button-secondary" type="button" disabled={busy || !page?.total} onClick={() => void exportRows('csv')}>Baixar CSV</button>
        <button className="nv-button-secondary" type="button" disabled={busy || !page?.total} onClick={() => void exportRows('xlsx')}>Baixar XLSX</button>
      </div>
    </div>
    <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <label className="nv-label">Início<input className="nv-input" type="date" value={filters.from_day} onChange={e => update('from_day',e.target.value)}/></label>
      <label className="nv-label">Fim<input className="nv-input" type="date" value={filters.through_day} onChange={e => update('through_day',e.target.value)}/></label>
      <label className="nv-label">Unidade<SingleSelect aria-label="Unidade" className="nv-input" value={filters.unit} onChange={e => update('unit',e.target.value)}>
        <option value="">Todas</option>{units.filter(u => u.organizationId === org).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
      </SingleSelect></label>
      <label className="nv-label">Setor<SingleSelect className="nv-input" value={filters.sector} onChange={e => update('sector',e.target.value)}>
        <option value="">Todos</option>{sectors.filter(s => s.organizationId === org && (!filters.unit || s.unitId === filters.unit)).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </SingleSelect></label>
      <label className="nv-label">Médico<SingleSelect className="nv-input" value={filters.doctor} onChange={e => update('doctor',e.target.value)}>
        <option value="">Todos</option>{doctors.filter(d => d.organizationId === org).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
      </SingleSelect></label>
      <label className="nv-label">Status<SingleSelect className="nv-input" value={filters.presence} onChange={e => update('presence',e.target.value)}>
        <option value="">Todos</option>{Object.entries(attendanceStatus).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </SingleSelect></label>
    </div>
    {(filters.specialty || filters.employment) && <p className="text-sm text-text-secondary">
      Filtros da escala ativos <button type="button" className="ml-2 text-primary underline" onClick={() => { setOffset(0); setFilters({ ...filters,specialty:'',employment:'' }); }}>Limpar</button>
    </p>}
    {exportError && <p role="alert" className="text-sm text-danger">{exportError}</p>}
    {!page && <p role={loaded === requestKey && error ? 'alert' : 'status'} className="text-sm text-text-secondary">
      {loaded === requestKey ? error : 'Consultando presença…'}
    </p>}
    {page?.total === 0 && <p className="text-sm text-text-muted">Nenhum plantão neste recorte.</p>}
    {page && page.total > 0 && <>
      <div className="max-w-full overflow-x-auto rounded-lg border border-border" role="region" aria-label="Resultados de presença" tabIndex={0}>
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-surface"><tr>{['Médico','Horário previsto','Check-in','Check-out','Horas registradas / previstas','Status'].map(label =>
            <th key={label} scope="col" className="p-3">{label}</th>)}</tr></thead>
          <tbody>{page.rows.map(row => <Row key={row.id} row={row}/>)}</tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>{offset+1}–{offset+page.rows.length} de {page.total} plantões</span>
        {page.total>100 && <div className="flex gap-2">
          <button className="nv-button-secondary" type="button" disabled={offset===0} onClick={() => setOffset(offset-100)}>Anterior</button>
          <button className="nv-button-secondary" type="button" disabled={offset+100>=page.total} onClick={() => setOffset(offset+100)}>Próxima</button>
        </div>}
      </div>
    </>}
  </section>;
}

export default function AttendanceReport({ organization }: { organization: string }) {
  const query = useSearchParams().toString();
  const params = new URLSearchParams(query);
  return params.get('org') && params.get('org') !== organization
    ? <p role="status" className="text-sm text-text-secondary">Selecione a empresa do relatório no menu. <Link className="text-primary underline" href="/escala/presenca">Abrir empresa atual</Link></p>
    : organization && <ReportPanel key={organization + '/' + query} org={organization} params={params}/>;
}
