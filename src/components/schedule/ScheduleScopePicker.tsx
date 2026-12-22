'use client';
import { MultiSelect, SingleSelect } from '@/components/selection/Select';
import { useId } from 'react';
import { CalendarDays } from 'lucide-react';
import { scheduleSectors, type SectorSelection } from '@/lib/scheduleScope';
import type { Sector, Unit } from '@/types';

export default function ScheduleScopePicker({ units, sectors, unitId, sectorId, selection, onSelectUnit, onSelectSector, onSelectSectors, compact = false }: {
  units: Unit[]; sectors: Sector[]; unitId: string; sectorId?: string; selection?: SectorSelection;
  onSelectUnit: (id: string) => void; onSelectSector?: (id: string) => void; onSelectSectors?: (value: SectorSelection) => void;
  compact?: boolean;
}) {
  const id = useId();
  const value = selection ?? (sectorId ? [sectorId] : []);
  const activeUnits = units.filter(item => item.status === 'active');
  const unit = activeUnits.find(item => item.id === unitId);
  const available = scheduleSectors(unitId, 'all', units, sectors);
  const selected = scheduleSectors(unitId, value, units, sectors);

  function change(next: SectorSelection) { onSelectSectors?.(next); if (onSelectSector) onSelectSector(next === 'all' ? '' : next[0] || ''); }
  return <section aria-label="Seleção da escala" className={compact ? 'w-full min-w-0 sm:max-w-2xl sm:flex-[1_1_23rem]' : 'space-y-5'}>
    <div className={compact ? 'grid items-start gap-2 min-[520px]:grid-cols-2' : 'grid items-start gap-3 rounded-xl border border-border bg-card-bg p-4 sm:grid-cols-2'}>
      <div className={compact ? 'min-w-0 space-y-1' : 'min-w-0 space-y-2'}>
        <label htmlFor={`${id}-unit`} className="nv-label">Unidade</label>
        <SingleSelect id={`${id}-unit`} required className="nv-input" value={unit ? unitId : ''} onChange={event => onSelectUnit(event.target.value)}>
          <option value="">Selecione a unidade</option>
          {activeUnits.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </SingleSelect>
      </div>
      <div className={compact ? 'min-w-0 space-y-1' : 'min-w-0 space-y-2'}>
        <span className="nv-label">Setores</span>
        <MultiSelect key={unitId} quickSelect label="Setores" placeholder="Selecione os setores" allLabel="Todos os setores"
          singular="setor selecionado" plural="setores selecionados" disabled={!unit}
          options={available.map(item => ({ value: item.id, label: item.name }))}
          empty="Nenhum setor ativo nesta unidade." value={selected.map(item => item.id)}
          onChange={change} onAll={() => change('all')}
          allNote={unit && value === 'all' ? 'Inclui novos setores autorizados desta unidade.' : undefined}/>
      </div>
    </div>
    {!selected.length && <div role="status" className="flex min-h-56 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border px-5 py-10 text-center"><CalendarDays size={24} className="text-text-muted" aria-hidden="true"/><p className="text-sm text-text-secondary">Selecione a unidade e pelo menos um setor para visualizar a escala.</p></div>}
  </section>;
}
