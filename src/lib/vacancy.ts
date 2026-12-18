export const vacancyLabels = {
  open: 'Vaga aberta',
  uncovered: 'Posto sem médico',
  unavailable: 'Indisponível para captação',
};

// A shift stops accepting applications at the start of the actual segment.
// An unknown start must never be treated as an opportunity.
export function vacancyState(start: number, now: number, eligible: boolean) {
  if (!Number.isFinite(start)) return 'unavailable';
  if (start <= now) return 'uncovered';
  return eligible ? 'open' : 'unavailable';
}

type PortalSlot = {
  status: keyof typeof vacancyLabels | 'exchange' | 'confirmed' | 'cancelled' | 'completed' | 'pending';
  upcoming: boolean;
  starts_at?: string;
};

// Never reopen a slot already closed by the server. Older payloads provide
// only the server's upcoming flag, without a time zone or absolute start.
export function portalSlot<T extends PortalSlot>(slot: T, now: number): Omit<T, 'status' | 'upcoming'> & PortalSlot {
  const start = slot.starts_at ? Date.parse(slot.starts_at) : undefined;
  const upcoming = slot.upcoming && (start === undefined || start > now);
  if (slot.status !== 'open' && slot.status !== 'unavailable') return { ...slot, upcoming };
  const status = !slot.upcoming ? 'uncovered' : start === undefined ? slot.status
    : vacancyState(start, now, slot.status === 'open');
  return { ...slot, upcoming, status };
}
