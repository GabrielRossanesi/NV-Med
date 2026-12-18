'use client';

import { useEffect, useRef, useState } from 'react';
import { useWorkspaceOverview } from '@/components/WorkspaceOverviewProvider';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { attendanceStatus, type AttendanceReport } from '@/lib/shiftAttendance';

const metrics = ['awaiting_in','late','missing_in','on_duty','awaiting_out','awaiting_review','missing_out','early','manual'] as const;

export default function AttendanceIndicators({ organization, day, unit, specialty, employment }: {
  organization: string; day: string; unit: string; specialty: string; employment: string;
}) {
  const [result,setResult] = useState<{ key:string; counts?: AttendanceReport['counts'] }>();
  const query = new URLSearchParams({ org:organization, from_day:day, through_day:day, unit, specialty, employment, include_overlap:'true' });
  const key = query.toString();
  const { live } = useWorkspaceOverview();
  const requestKey = key + ':' + (live.attendance + live.schedule);
  const request = useRef<{ key:string; response:Promise<AttendanceReport['counts'] | undefined> }>(undefined);
  useEffect(() => {
    let active = true;
    if (request.current?.key !== requestKey) {
      const args = Object.fromEntries([...new URLSearchParams(key)].map(([name,value]) => [name,value || null]));
      const client = createClient();
      if (client && organization) request.current = { key: requestKey, response:Promise.resolve(
        client.rpc('nv_attendance_report',{ ...args, include_overlap:true, page_size:0 }),
      ).then(({ data,error }) => error ? undefined : data?.counts).catch(() => undefined) };
    }
    if (request.current?.key === requestKey) void request.current.response.then(counts => {
      if (active) setResult({ key, counts });
    });
    return () => { active = false; };
  },[key,organization,requestKey]);
  return <details className="mt-4 border-t border-border pt-3">
    <summary className="min-h-10 cursor-pointer font-semibold">Presença nos plantões de hoje</summary>
    {result?.key === key && result.counts ? <ul className="grid grid-cols-2 gap-2">
      {metrics.map(metric => <li key={metric}><Link className="flex min-h-11 items-center justify-between gap-2 rounded-lg px-2 text-xs hover:bg-state-hover"
        href={`/escala/presenca?${key}&presence=${metric}`}>
        {attendanceStatus[metric]} <strong key={result.counts?.[metric]} className="nv-metric tabular-nums">{result.counts?.[metric] ?? 0}</strong>
      </Link></li>)}
    </ul> : <p role="status" className="text-sm text-text-muted">{result?.key === key ? 'Indicadores de presença indisponíveis.' : 'Consultando presença…'}</p>}
  </details>;
}
