import type { AttendanceReportRow, AttendanceSummary } from './shiftAttendance.ts';

export const attendanceGroups = {
  waiting: 'Aguardando entrada', working: 'Em plantão', closed: 'Encerrados',
};
export const attendanceFilters = {
  ...attendanceGroups, review: 'Em revisão', late: 'Atraso', early: 'Saída antecipada',
  manual: 'Registro manual', missing: 'Registro ausente',
};

export type DayRow = AttendanceReportRow & { ended: boolean; unit_id: string; sector_id?: string };

export function attendanceGroup(row: DayRow): keyof typeof attendanceGroups {
  if (row.info.events.some(event => event.kind === 'check_out') || row.ended) return 'closed';
  return row.info.events.some(event => event.kind === 'check_in') ? 'working' : 'waiting';
}

export function attendanceFlags(info: AttendanceSummary) {
  return {
    review: info.requests.some(request => request.status === 'pending'),
    late: info.late || info.status === 'late',
    early: info.early || info.status === 'early',
    manual: info.manual,
    missing: info.status === 'missing_in' || info.status === 'missing_out',
  };
}

export function matchesAttendance(row: DayRow, filter: string) {
  return !filter || attendanceGroup(row) === filter ||
    Object.entries(attendanceFlags(row.info)).some(([key, active]) => active && key === filter);
}

export function latestMovements(rows: DayRow[]) {
  return rows.flatMap(row => row.info.events.map(event => ({ row, event })))
    .sort((a,b) => Date.parse(b.event.at) - Date.parse(a.event.at)).slice(0, 12);
}
