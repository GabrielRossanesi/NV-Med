'use client';

import AsyncButton, { useActionSuccess } from '@/components/AsyncButton';
import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { portalError } from '@/lib/doctorPortal';
import { notify } from '@/lib/notifications';
import DoctorAddressFields from '@/components/DoctorAddressFields';
import type { GeoPoint } from './AttendanceMap';

const AttendanceMap = dynamic(() => import('./AttendanceMap'), { ssr: false });
type Settings = {
  latitude: number | null; longitude: number | null; radius_m: number; max_accuracy_m: number; site_address?: string | null;
  checkin_early_min: number; late_min: number; checkout_before_min: number; checkout_after_min: number; early_departure_min: number;
  allow_manual: boolean; geofence_required: boolean; location_confirmed: boolean;
};
const intervals = [
  ['checkin_early_min','Antecedência para check-in',30], ['late_min','Tolerância de atraso',10],
  ['checkout_before_min','Abertura do check-out antes do fim',30], ['checkout_after_min','Limite do check-out após o fim',30],
  ['early_departure_min','Tolerância para saída antecipada',5],
] as const;

function SettingsForm({ unitId, address, initial }: { unitId: string; address: string; initial: Settings | null }) {
  const form = useRef<HTMLFormElement>(null);
  const [coordinates, setCoordinates] = useState({ latitude: initial?.latitude?.toString() ?? '', longitude: initial?.longitude?.toString() ?? '' });
  const [radius, setRadius] = useState(initial?.radius_m ?? 150);
  const [required, setRequired] = useState(initial?.geofence_required ?? false);
  const [confirmed, setConfirmed] = useState(initial?.location_confirmed ? initial.site_address ?? address : undefined);
  const [error, setError] = useState('');
  const [lookup, setLookup] = useState(false);
  const [notice, setNotice] = useState('');
  const feedback = useActionSuccess();
  const [saving, setSaving] = useState(false);
  const lat = Number(coordinates.latitude);
  const lon = Number(coordinates.longitude);
  const point = coordinates.latitude.trim() && coordinates.longitude.trim()
    && Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lon) && Math.abs(lon) <= 180 ? { latitude: lat, longitude: lon } : null;
  const changePoint = (next: GeoPoint) => {
    setCoordinates({ latitude: next.latitude.toFixed(6), longitude: next.longitude.toFixed(6) });
    setConfirmed(undefined);
  };
  const siteAddress = () => form.current ? String(new FormData(form.current).get('address') || '') : '';

  async function geocode() {
    const address = siteAddress();
    setLookup(true); setError(''); setNotice('');
    try {
      const result = await fetch('/api/units/geocode', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unit: unitId, address }) });
      const body = await result.json();
      if (siteAddress() !== address) return;
      if (!result.ok) { setError(body.error || 'Busca de endereço indisponível.'); return; }
      changePoint(body);
      setNotice(body.numberMatches ? 'Confira o marcador antes de confirmar.' : 'Localização aproximada. Ajuste o marcador para a entrada da unidade.');
    } catch { setError('Busca de endereço indisponível. Você pode ajustar as coordenadas.'); }
    finally { setLookup(false); }
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || lookup) return;
    const fields = new FormData(event.currentTarget);
    const address = String(fields.get('address') || '');
    if ((coordinates.latitude || coordinates.longitude) && !point) { setError('Informe latitude e longitude válidas.'); return; }
    const locationConfirmed = Boolean(point && confirmed === address);
    if (required && !locationConfirmed) { setError('Confirme a localização para exigir a validação geográfica.'); return; }
    feedback.clear();
    setSaving(true); setError(''); setNotice('');
    const finish = notify.saving();
    try {
      const result = await createClient()?.rpc('nv_save_presence_settings', {
        unit: unitId, settings: {
          latitude: point?.latitude ?? null, longitude: point?.longitude ?? null,
          radius_m: radius, max_accuracy_m: Number(fields.get('accuracy')), site_address: address,
          geofence_required: required, location_confirmed: locationConfirmed, allow_manual: fields.has('manual'),
          ...Object.fromEntries(intervals.map(([key]) => [key, Number(fields.get(key))])),
        },
      });
      if (!result || result.error) throw new Error(result?.error ? portalError(result.error) : 'Conexão indisponível.');
      feedback.confirm();
      notify.success('Configuração de presença salva.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível salvar a configuração.'); }
    finally { finish(); setSaving(false); }
  }

  return <form ref={form} onSubmit={save} className="mt-4 space-y-4">
    <fieldset disabled={saving} className="min-w-0 space-y-4">
      <DoctorAddressFields initialAddress={initial?.site_address || address} required={false} structuredOnly/>
      <AsyncButton busy={lookup} pendingLabel="Localizando endereço…" type="button" className="nv-button-secondary" onClick={() => void geocode()}>Localizar endereço no mapa</AsyncButton>
      <div className="grid gap-3 sm:grid-cols-2">
        {(['latitude','longitude'] as const).map(axis => <label className="nv-label" key={axis}>{axis === 'latitude' ? 'Latitude' : 'Longitude'}
          <input className="nv-input" type="number" step="any" min={axis === 'latitude' ? -90 : -180} max={axis === 'latitude' ? 90 : 180}
            value={coordinates[axis]} onChange={event => {
              setCoordinates({ ...coordinates, [axis]: event.target.value }); setConfirmed(undefined);
            }}/>
        </label>)}
        <label className="nv-label">Raio permitido (m)
          <input className="nv-input" type="number" min={25} max={5000} value={radius} onChange={event => setRadius(event.target.valueAsNumber || 0)} required/>
        </label>
        <label className="nv-label">Precisão máxima do GPS (m)<input className="nv-input" name="accuracy" type="number" min={5} max={200} defaultValue={initial?.max_accuracy_m ?? 50} required/></label>
      </div>
      {point && <>
        <div className="max-w-xl"><AttendanceMap centers={[{ ...point, radius }]} onMove={changePoint} streetMap/></div>
        <button type="button" className="nv-button-secondary" onClick={() => {
          setConfirmed(siteAddress()); setNotice('Localização confirmada no formulário.'); setError('');
        }}>Confirmar localização</button>
      </>}
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={required}
        onChange={event => setRequired(event.target.checked)}/>Exigir validação geográfica</label>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="manual" defaultChecked={initial?.allow_manual}/>Aceitar solicitações de registro manual</label>
      <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2">
        <legend className="mb-3 text-sm font-semibold">Janelas e tolerâncias de registro</legend>
        {intervals.map(([key,label,value]) => <label key={key} className="nv-label">{label} (min)
          <input className="nv-input" name={key} type="number" min={0} max={180} defaultValue={initial?.[key] ?? value} required/>
        </label>)}
      </fieldset>
    </fieldset>
    {notice && <p role="status" className="text-sm text-text-secondary">{notice}</p>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <AsyncButton completed={feedback.completed} busy={saving} className="nv-button" disabled={saving || lookup}>Salvar configuração de presença</AsyncButton>
  </form>;
}

export default function UnitAttendanceSettings({ unitId, address }: { unitId: string; address: string }) {
  const [opened, setOpened] = useState(false);
  const [settings, setSettings] = useState<Settings | null | undefined>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!opened) return;
    let active = true;
    const client = createClient();
    if (client) void client.rpc('nv_unit_attendance', { unit: unitId }).then(result => {
      if (!active) return;
      if (result.error) setError(true);
      else setSettings(result.data);
    });
    return () => { active = false; };
  }, [opened, unitId]);
  return <details className="rounded-xl border border-border bg-card-bg p-4" onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
    <summary className="cursor-pointer font-semibold">Controle de presença</summary>
    {opened && settings === undefined && <p role={error ? 'alert' : 'status'} className="mt-3 text-sm text-text-muted">
      {error ? 'Não foi possível consultar a configuração de presença.' : 'Carregando configuração…'}
    </p>}
    {settings !== undefined && <SettingsForm unitId={unitId} address={address} initial={settings}/>}
  </details>;
}
