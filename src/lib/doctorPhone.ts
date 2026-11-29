export function normalizeDoctorPhone(value?: string | null) {
  if (typeof value !== 'string') return undefined;
  const input = value.trim();
  if (!/^(?:\+|00)?[\d() .-]+$/.test(input)) return undefined;
  const digits = input.replace(/\D/g, '');
  if (input.startsWith('+') || input.startsWith('00')) {
    const international = input.startsWith('+') ? digits : digits.slice(2);
    if (international.startsWith('55')) return /^55[1-9]\d{9,10}$/.test(international) ? international : undefined;
    return /^[1-9]\d{7,14}$/.test(international) ? international : undefined;
  }
  if (/^[1-9]\d{9,10}$/.test(digits)) return '55' + digits;
  if (/^55[1-9]\d{9,10}$/.test(digits)) return digits;
}

export function formatDoctorPhoneInput(input: string) {
  const international = input.trim().startsWith('+') || input.trim().startsWith('00');
  const digits = input.replace(/\D/g, '');
  const clean = international && input.trim().startsWith('00') ? digits.slice(2) : digits;
  if (international && !/^55\d/.test(clean)) return '+' + clean;
  const brazilianDdi = international || clean.length >= 12 && clean.startsWith('55');
  const local = brazilianDdi ? clean.slice(2) : clean;
  const prefix = brazilianDdi ? '+55 ' : '';
  if (local.length < 3) return local ? prefix + '(' + local : prefix;
  const split = local.length === 11 ? 7 : 6;
  return prefix + '(' + local.slice(0, 2) + ') ' + local.slice(2, split) + (local.length > split ? '-' + local.slice(split) : '');
}
