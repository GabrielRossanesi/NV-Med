export type FieldKind = 'date' | 'month' | 'datetime-local' | 'time';
export const placeholders = { date: 'DD/MM/AAAA', month: 'MM/AAAA', 'datetime-local': 'DD/MM/AAAA HH:mm', time: 'HH:mm' };
export const two = (n: number) => String(n).padStart(2, '0');
export const months = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

// Civil-date arithmetic only. UTC getters avoid DST and never convert an entered clock to an instant.
function civil(day: string) {
  return new Date(day + 'T00:00:00Z');
}

export function offsetDay(day: string, days: number) {
  const date = civil(day);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function shiftMonth(day: string, amount: number) {
  const date = civil(day.slice(0, 7) + '-01');
  date.setUTCMonth(date.getUTCMonth() + amount + 1, 0);
  date.setUTCDate(Math.min(Number(day.slice(-2)), date.getUTCDate()));
  return date.toISOString().slice(0, 10);
}

export function calendarDays(day: string) {
  const first = day.slice(0, 7) + '-01';
  const weekday = civil(first).getUTCDay();
  return Array.from({ length: 42 }, (_, index) => offsetDay(first, index - weekday));
}

export function formatField(value: string, kind: FieldKind) {
  if (!value) return '';
  if (kind === 'time') return value.slice(0, 5);
  const [date, time] = value.split('T');
  return date.split('-').reverse().join('/') + (time ? ' ' + time.slice(0, 5) : '');
}

export function maskField(raw: string, kind: FieldKind) {
  if (kind !== 'time' && /^\d{4}-\d{2}(-\d{2}(T\d\d:\d\d)?)?$/.test(raw)) raw = formatField(raw, kind);
  const digits = raw.replace(/\D/g, '');
  let index = 0;
  return Array.from(placeholders[kind], ch => index >= digits.length ? '' : /[A-Za-z]/.test(ch) ? digits[index++] : ch).join('');
}

export function parseField(text: string, kind: FieldKind): string | null {
  if (!text) return '';
  if (text.length !== placeholders[kind].length) return null;
  const [date, time] = text.split(' ');
  const validClock = (clock: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(clock);
  if (kind === 'time') return validClock(text) ? text : null;
  const iso = date.split('/').reverse().join('-');
  const day = kind === 'month' ? iso + '-01' : iso;
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || day.startsWith('0000') || !Number.isFinite(civil(day).getTime()) || offsetDay(day, 0) !== day) return null;
  if (kind === 'datetime-local') return validClock(time) ? iso + 'T' + time : null;
  return iso;
}

export function allowed(value: string, min?: string, max?: string) {
  return (!min || value >= min) && (!max || value <= max);
}

export function periods(today: string): [string, string, string][] {
  const first = today.slice(0, 7) + '-01';
  const yesterday = offsetDay(today, -1);
  return [
    ['Hoje', today, today], ['Ontem', yesterday, yesterday],
    ['Últimos 7 dias', offsetDay(today, -6), today], ['Últimos 30 dias', offsetDay(today, -29), today],
    ['Este mês', first, offsetDay(shiftMonth(first, 1), -1)],
    ['Mês anterior', shiftMonth(first, -1), offsetDay(first, -1)],
  ];
}
