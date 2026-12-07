import brand from './brand.json' with { type: 'json' };
import writeExcelFile from 'write-excel-file/node';
import { toCsv } from './csv.ts';
import { attendanceOrigin, attendanceStatus, attendanceTime, type AttendanceReportRow } from './shiftAttendance.ts';

const columns = ['Médico','Unidade','Setor','Data','Início previsto','Fim previsto','Check-in','Check-out','Horas previstas',
  'Horas registradas','Diferença (h)','Atraso (min)','Saída antecipada (min)','Origem do check-in','Origem do check-out',
  'Status','Justificativas'];

function cells({ doctor_name, unit_name, sector_name, date, info }: AttendanceReportRow) {
  const checkIn = info.events.find(event => event.kind === 'check_in');
  const checkOut = info.events.find(event => event.kind === 'check_out');
  const hours = (minutes: number) => Math.round(minutes / 60 * 100) / 100;
  return [doctor_name,unit_name,sector_name || '',date,attendanceTime(info.starts_at,info.time_zone),attendanceTime(info.ends_at,info.time_zone),
    attendanceTime(checkIn?.at,info.time_zone),attendanceTime(checkOut?.at,info.time_zone),hours(info.planned_min),
    info.recorded_min == null ? null : hours(info.recorded_min),info.recorded_min == null ? null : hours(info.recorded_min-info.planned_min),
    checkIn?.delta_min == null ? null : Math.max(0,checkIn.delta_min),checkOut?.delta_min == null ? null : Math.max(0,-checkOut.delta_min),
    checkIn ? attendanceOrigin[checkIn.result] : '',checkOut ? attendanceOrigin[checkOut.result] : '',attendanceStatus[info.status],
    [checkIn?.justification,checkOut?.justification].filter(Boolean).join(' | ')];
}

export function attendanceCsv(rows: AttendanceReportRow[]) {
  return toCsv(columns,rows.map(cells));
}

export async function attendanceWorkbook(rows: AttendanceReportRow[]) {
  return writeExcelFile([
    columns.map(value => ({ value, type: String, backgroundColor: brand.navy, textColor: brand.white, fontWeight: 'bold' })),
    ...rows.map(row => cells(row).map(value => value == null ? null : typeof value === 'number'
      ? { value, type: Number } : { value, type: String })),
  ], { sheet:'Presença', stickyRowsCount:1, columns:columns.map(() => ({ width:23 })) }).toBuffer();
}
