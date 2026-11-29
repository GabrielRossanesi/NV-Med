import type { NextRequest } from 'next/server';
import { attendanceCsv, attendanceWorkbook } from '@/lib/attendanceReportExport';
import { createClient } from '@/lib/supabase/server';
import { getAuthorizedUser } from '@/lib/supabase/authorizedUser';
import type { AttendanceReport } from '@/lib/shiftAttendance';

const noCache = { 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff' };
const errorResponse = (error: string,status: number) => Response.json({ error },{ status, headers:noCache });
const filterNames = ['unit','sector','doctor','presence','specialty','employment'] as const;
export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const org = query.get('org');
  const fromDay = query.get('from_day');
  const throughDay = query.get('through_day');
  const format = query.get('format');
  const filters = Object.fromEntries(filterNames.map(key => [key,query.get(key) || null]));
  if (!org || org.length>150 || !fromDay || !throughDay || !/^\d{4}-\d{2}-\d{2}$/.test(fromDay) || !/^\d{4}-\d{2}-\d{2}$/.test(throughDay)
    || (format !== 'csv' && format !== 'xlsx') || Object.values(filters).some(value => value && value.length>150)) {
    return errorResponse('Confira a empresa, o período e o formato.',400);
  }
  const client = await createClient();
  if (!client) return errorResponse('Exportação indisponível.',503);
  if (!await getAuthorizedUser(client)) return errorResponse('Entre novamente para exportar.',401);
  const report = await client.rpc('nv_attendance_report',{ org, from_day:fromDay, through_day:throughDay, page_size:2_000,
    include_overlap:query.get('include_overlap')==='true', ...filters });
  if (report.error) return errorResponse(report.error.code === '42501' ? 'Seu perfil não pode consultar este relatório.'
    : 'Confira os filtros e selecione um período de até 93 dias.',report.error.code === '42501' ? 403 : 400);
  const { rows, total } = report.data as AttendanceReport;
  if (total>rows.length) return errorResponse('Refine os filtros para exportar até 2.000 plantões.',422);
  try {
    const body = format === 'csv' ? attendanceCsv(rows) : new Uint8Array(await attendanceWorkbook(rows));
    if ((typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength)>4_000_000) return errorResponse('Refine os filtros para gerar um arquivo de até 4 MB.',413);
    return new Response(body,{ headers:{ ...noCache, 'Content-Disposition':`attachment; filename="nvmed-presenca-${fromDay}-${throughDay}.${format}"`,
      'Content-Type':format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
  } catch { return errorResponse('Não foi possível preparar o arquivo.',502); }
}
