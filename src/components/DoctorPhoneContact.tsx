'use client';

import { useEffect, useState } from 'react';
import { Copy, MessageCircle } from 'lucide-react';
import { normalizeDoctorPhone, formatDoctorPhoneInput } from '@/lib/doctorPhone';
import { notify } from '@/lib/notifications';
import { createClient } from '@/lib/supabase/client';

export function DoctorPhoneContact({ phone }: { phone?: string | null }) {
  const value = normalizeDoctorPhone(phone);
  if (!value) return <p className="text-xs text-text-muted">Telefone de contato não cadastrado.</p>;
  const formatted = formatDoctorPhoneInput('+' + value);
  async function copy() {
    try {
      await navigator.clipboard.writeText(formatted);
      notify.success('Telefone copiado.', { withinDialog: true });
    } catch { notify.error('Não foi possível copiar o telefone.'); }
  }
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
    <span className="tabular-nums">{formatted}</span>
    <button type="button" aria-label="Copiar telefone" title="Copiar telefone" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded text-primary hover:bg-state-hover" onClick={() => void copy()}>
      <Copy size={15} aria-hidden="true"/>
    </button>
    <a href={`https://wa.me/${value}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary hover:underline">
      <MessageCircle size={15} aria-hidden="true"/>Enviar WhatsApp
    </a>
  </div>;
}

export function ShiftDoctorPhone({ organization, doctor }: { organization: string; doctor: string }) {
  const [result, setResult] = useState<{ doctor: string; organization: string; phone?: string | null }>();
  useEffect(() => {
    let active = true;
    const client = createClient();
    if (client) void client.rpc('nv_presence_doctor_phone', { org: organization, doctor }).then(({ data, error }) => {
      if (active && !error) setResult({ doctor, organization, phone: data });
    });
    return () => { active = false; };
  }, [organization, doctor]);
  return result?.doctor === doctor && result.organization === organization ? <DoctorPhoneContact phone={result.phone}/> : null;
}
