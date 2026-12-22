import { ChevronRight, Moon, Sun } from 'lucide-react';
import type { ScheduleAllocation } from '@/lib/scheduleCalendar';
import { coveragePeriodLabel } from '@/lib/scheduling';
import { AllocationLabels } from './ScheduleLabels';

export default function ScheduleAllocationList({ entries, mode, showEmployment, onOpen }: {
  entries: ScheduleAllocation[];
  showEmployment: boolean;
  mode: 'day' | 'week' | 'month';
  onOpen: (entry: ScheduleAllocation, origin: HTMLButtonElement) => void;
}) {
  if (!entries.length) return null;
  const wide = mode === 'day';

  return <ul className={wide ? 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,21rem),1fr))] gap-2' : 'grid gap-1.5'}>
    {entries.map(entry => {
      const Icon = entry.kind === 'day' ? Sun : Moon;
      const time = `${entry.startTime}–${entry.endTime}`;
      const period = coveragePeriodLabel(entry.kind);
      const description = [entry.name, entry.sectorName, period, time, entry.duration].filter(Boolean).join(' · ');
      return <li key={entry.id} className="min-w-0">
        <button type="button" title={description} aria-haspopup="dialog"
          data-schedule-tone={entry.vacant ? entry.vacancyState : entry.kind}
          onClick={event => onOpen(entry, event.currentTarget)}
          className={`nv-schedule-entry nv-grid-shift flex h-full w-full text-left ${wide ? 'items-center gap-3 p-3' : 'items-start px-2 py-1.5'} ${mode === 'week' ? 'min-h-16' : 'min-h-11'}`}>
          {wide && <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-current/10"><Icon size={18} aria-hidden="true"/></span>}
          <span className="min-w-0 flex-1">
            <span className={`flex flex-wrap items-center gap-x-1.5 font-medium tabular-nums ${wide ? 'text-xs' : 'text-[11px] leading-4'}`}>
              {!wide && <Icon size={13} aria-hidden="true"/>}
              <span className={wide ? '' : 'sr-only'}>{period}</span>
              <span>{time}</span>
              {entry.duration && <span>· {entry.duration}</span>}
            </span>
            <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <span className={`min-w-0 wrap-anywhere font-semibold ${wide ? 'text-sm' : 'text-[13px] leading-4'} ${mode === 'month' && !entry.vacant ? 'line-clamp-2' : ''}`}>{entry.name}</span>
              {showEmployment && entry.shiftId && <AllocationLabels shift={{ id: entry.shiftId, employmentType: entry.employmentType }} vacant={entry.vacant}/>}
            </span>
            {entry.sectorName && <span className="mt-0.5 block wrap-anywhere text-xs">{entry.sectorName}</span>}
          </span>
          {wide && <ChevronRight size={16} className="shrink-0" aria-hidden="true"/>}
        </button>
      </li>;
    })}
  </ul>;
}
