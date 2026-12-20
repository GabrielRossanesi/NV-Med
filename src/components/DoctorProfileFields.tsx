'use client';

import { DatePicker } from '@/components/selection/DatePicker';
import { SingleSelect } from '@/components/selection/Select';
import type { ReactNode } from 'react';
import type { Doctor } from '@/types';
import { doctorContractModelLabels } from '@/lib/doctorProfile';
import { crmStates } from '@/lib/documentRequirements';
import DoctorAddressFields from './DoctorAddressFields';
import DoctorNameField from './DoctorNameField';
import { doctorNameFromForm } from '@/lib/doctorName';
import { formatDoctorPhoneInput, normalizeDoctorPhone } from '@/lib/doctorPhone';

export function doctorProfileFromForm(form: FormData, originalName?: string) {
  const value = (key: string) => String(form.get(key) ?? '').trim();
  return {
    name: doctorNameFromForm(form, originalName), crm: value('crm'), crmUf: value('crmUf'), rqe: value('rqe'), cpf: value('cpf'),
    phone: value('phone'), email: value('email').toLowerCase(), specialty: value('specialty'), address: value('address'),
    status: value('status') as Doctor['status'], contractModel: value('contractModel') as Doctor['contractModel'],
    contractSigned: form.has('contractSigned'), linkedUnits: [] as string[],
  };
}

function ProfileGroup({ title, children }: { title: string; children: ReactNode }) {
  return <div className="min-w-0">
    <fieldset className="min-w-0">
      <legend className="mb-3 text-sm font-semibold">{title}</legend>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 sm:gap-4">{children}</div>
    </fieldset>
  </div>;
}

export default function DoctorProfileFields({ initial = {}, specialties, editing = false, own = false, personal = true, birthDate, professionalDetails, canPreserveCapitalization = false }: {
  initial?: Partial<Doctor>; specialties: string[]; editing?: boolean; own?: boolean;
  personal?: boolean; birthDate?: string; professionalDetails?: ReactNode; canPreserveCapitalization?: boolean;
}) {
  const options = Array.from(new Set([initial.specialty, ...specialties].filter((s): s is string => Boolean(s))));
  return <div className="space-y-5 [&>div+div]:border-t [&>div+div]:border-border [&>div+div]:pt-4">
    <ProfileGroup title="Identificação pessoal">
      <DoctorNameField initial={initial.name} preserve={initial.nameCapitalizationOverride} allowOverride={canPreserveCapitalization} wide/>
      {personal && <label className="nv-label">CPF<input name="cpf" className="nv-input" defaultValue={initial.cpf} readOnly={own} required={!editing} maxLength={14} inputMode="numeric"/></label>}
      {birthDate !== undefined && <DatePicker label="Nascimento" name="birth" defaultValue={birthDate}/>}
    </ProfileGroup>
    <ProfileGroup title="Identificação profissional">
      <label className="nv-label">CRM<input name="crm" className="nv-input" defaultValue={initial.crm} readOnly={own} required={!editing} maxLength={12} inputMode="numeric"/></label>
      <label className="nv-label">UF do CRM<SingleSelect name="crmUf" className="nv-input" defaultValue={initial.crmUf || 'SP'} disabled={own}>{crmStates.map(uf => <option key={uf}>{uf}</option>)}</SingleSelect></label>
      <label className="nv-label">RQE<input name="rqe" className="nv-input" defaultValue={initial.rqe} readOnly={own} maxLength={20} inputMode="numeric"/></label>
      <label className="nv-label">Especialidade principal<SingleSelect name="specialty" className="nv-input" defaultValue={initial.specialty || options[0]} disabled={own} required={!editing}>{options.map(s => <option key={s}>{s}</option>)}</SingleSelect></label>
      {professionalDetails}
    </ProfileGroup>
    {personal && <ProfileGroup title="Contatos">
      <label className="nv-label">Telefone celular<input name="phone" className="nv-input" type="tel" defaultValue={initial.phone} required={!editing} maxLength={40} autoComplete="tel"
        onChange={event => {
          const input = event.currentTarget;
          const value = input.value.trim();
          if (!event.nativeEvent || (event.nativeEvent as InputEvent).inputType !== 'deleteContentBackward') input.value = formatDoctorPhoneInput(input.value);
          input.setCustomValidity(value && !normalizeDoctorPhone(input.value) ? 'Informe o DDD e o número, ou o DDI começando com +.' : '');
        }}/></label>
      <label className="nv-label">E-mail<input name="email" className="nv-input" type="email" defaultValue={initial.email} required={!editing} readOnly={editing} maxLength={254} autoComplete="email"/>
        {editing && <span className="text-xs font-normal text-text-muted">{own ? 'Alterações de acesso dependem da administração.' : 'Altere na seção Acesso ao Portal Médico.'}</span>}</label>
    </ProfileGroup>}
    {personal && <ProfileGroup title="Endereço">
      <DoctorAddressFields initialAddress={initial.address} required={!editing}/>
    </ProfileGroup>}
    {!own && <ProfileGroup title="Contratação">
      <label className="nv-label">Modelo de contratação<SingleSelect name="contractModel" className="nv-input" defaultValue={initial.contractModel || 'pf'}>{Object.entries(doctorContractModelLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</SingleSelect></label>
      <label className="nv-label">Status do cadastro<SingleSelect name="status" className="nv-input" defaultValue={initial.status || 'active'}><option value="active">Ativo</option><option value="pending">Pendente</option><option value="inactive">Inativo</option></SingleSelect></label>
      <label className="flex min-h-11 items-center gap-3 text-sm sm:col-span-2"><input name="contractSigned" type="checkbox" defaultChecked={initial.contractSigned}/>Contrato já assinado</label>
    </ProfileGroup>}
  </div>;
}
