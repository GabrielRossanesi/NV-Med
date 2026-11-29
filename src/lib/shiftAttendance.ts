export function requestShiftLocation(geolocation: Pick<Geolocation, 'getCurrentPosition'> | undefined, secure: boolean): Promise<GeolocationCoordinates> {
  return new Promise((resolve, reject) => {
    if (!secure || !geolocation) {
      reject(new Error('A localização exige HTTPS e um navegador compatível.'));
      return;
    }
    geolocation.getCurrentPosition(
      position => resolve(position.coords),
      failure => reject(new Error(failure.code === 1
        ? 'A localização foi recusada. Permita o acesso nas configurações do navegador para tentar novamente.'
        : failure.code === 3 ? 'A localização demorou para responder. Tente novamente.'
          : 'A localização está indisponível. Verifique o GPS do dispositivo.')),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 12_000 },
    );
  });
}

export type AttendanceKind = 'check_in' | 'check_out';
export type AttendancePolicy = { latitude: number | null; longitude: number | null; radius_m: number | null;
  geofence_required?: boolean; starts_at?: string; ends_at?: string; time_zone?: string };
type RecordedLocation = { latitude?: number | null; longitude?: number | null; accuracy_m?: number | null;
  distance_m?: number | null; policy?: AttendancePolicy | null };
export type AttendanceEvent = RecordedLocation & {
  kind: AttendanceKind; at: string; result: 'inside_perimeter' | 'manual_approved' | 'gps_confirmed' | 'without_location';
  version: string; captured_at?: string; actor?: string; justification?: string; delta_min?: number | null;
  corrections?: { recorded_at: string; captured_at?: string; actor_id?: string; justification?: string; result: AttendanceEvent['result'] }[];
};
export type AttendanceRequest = RecordedLocation & {
  id: string; kind: AttendanceKind; source?: 'manual' | 'gps'; status: 'pending' | 'approved' | 'rejected' | 'superseded';
  at: string; geofence_required?: boolean | null; review_note?: string;
};
export type AttendanceSummary = {
  configured: boolean; allow_manual: boolean; can_record: boolean; geofence_required?: boolean; can_regularize?: boolean;
  starts_at: string; ends_at: string; time_zone: string; planned_min: number; recorded_min: number | null;
  status: keyof typeof attendanceStatus; late: boolean; early: boolean; manual: boolean;
  events: AttendanceEvent[]; requests: AttendanceRequest[];
};
export const attendanceStatus = {
  awaiting_in: 'Aguardando check-in', checked_in: 'Check-in realizado', late: 'Médico atrasado',
  missing_in: 'Check-in não realizado', on_duty: 'Em plantão', awaiting_out: 'Aguardando check-out',
  awaiting_review: 'Check-out em revisão', checked_out: 'Check-out realizado', early: 'Saída antecipada',
  missing_out: 'Check-out não realizado', manual: 'Presença regularizada manualmente', complete: 'Presença completa',
  not_applicable: 'Presença não aplicável',
} as const;
export const attendanceOrigin: Record<AttendanceEvent['result'], string> = {
  inside_perimeter: 'GPS no perímetro', manual_approved: 'Regularização manual',
  gps_confirmed: 'Declaração confirmada pela coordenação', without_location: 'Declaração sem validação geográfica',
};

export type AttendanceReportRow = {
  id: string; date: string; start_time: string; end_time: string;
  doctor_name: string; unit_name: string; sector_name?: string; info: AttendanceSummary;
};
export type AttendanceReport = { total: number; counts: Partial<Record<keyof typeof attendanceStatus, number>>; rows: AttendanceReportRow[] };

const attendanceClocks = new Map<string, Intl.DateTimeFormat>();

export function attendanceTime(value?: string | null, zone = 'America/Sao_Paulo') {
  if (!value) return '—';
  let formatter = attendanceClocks.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('pt-BR', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' });
    attendanceClocks.set(zone, formatter);
  }
  return formatter.format(new Date(value));
}

export function attendanceDuration(minutes?: number | null) {
  if (minutes == null) return '—';
  const rounded = Math.round(Math.abs(minutes));
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return (minutes < 0 ? '−' : '') + (hours ? `${hours}h${rest ? ` ${rest}min` : ''}` : `${rest} min`);
}
