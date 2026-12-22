import type { EmploymentType } from '@/types';

export const scheduleEmploymentNames = {
  clt: 'CLT', concursado: 'Prefeitura', pj: 'Terceirizados',
} satisfies Record<EmploymentType, string>;

export const defaultViewNames = { general: 'Geral', ...scheduleEmploymentNames };
export type ScheduleViewNames = typeof defaultViewNames;
export const viewKeys = Object.keys(defaultViewNames) as (keyof ScheduleViewNames)[];
export const maxViewNameLength = 32;

export function parseViewNames(input: unknown): ScheduleViewNames | null {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== viewKeys.length) return null;
  const result = { ...defaultViewNames };
  const used = new Set<string>();
  for (const key of viewKeys) {
    const value = (input as Record<string, unknown>)[key];
    if (typeof value !== 'string' || /[\p{Cc}\p{Cf}]/u.test(value)) return null;
    const name = value.normalize('NFC').trim().replace(/\s+/g, ' ');
    const normalized = name.toLocaleLowerCase('pt-BR');
    if (!name || name.length > maxViewNameLength || used.has(normalized)) return null;
    result[key] = name;
    used.add(normalized);
  }
  return result;
}

export type ScheduleLabel = {
  id: string;
  name: string;
  color: string;
  employment: EmploymentType | null;
  visible: boolean;
  active: boolean;
};

export type LabelData = {
  labels: ScheduleLabel[];
  choices: Record<string, boolean>;
  assignments: Record<string, string[]>;
};

export const initialLabels: LabelData = {
  labels: [
    { id: 'clt', name: 'CLT', color: '#8150C8', employment: 'clt', visible: true, active: true },
    { id: 'concursado', name: 'Prefeitura', color: '#D88908', employment: 'concursado', visible: true, active: true },
  ],
  choices: {}, assignments: {},
};

export function labelVisible(data: LabelData, label: ScheduleLabel) {
  return label.active && (data.choices[label.id] ?? label.visible);
}

export function allocationLabels(data: LabelData, shiftId: string, employment?: EmploymentType, personal = true) {
  const assigned = Object.hasOwn(data.assignments, shiftId) ? data.assignments[shiftId] : [];
  return data.labels.filter(label => label.active && (!personal || labelVisible(data, label))
    && (label.employment ? label.employment === employment : assigned.includes(label.id)));
}

// Blend from a single hue. Even a black or white source keeps dark text on a pale background.
export function labelStyle(color: string) {
  const channels = [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16));
  const mix = (base: number, weight: number) => 'rgb(' +
    channels.map(value => Math.round(value * weight + base * (1 - weight))).join(', ') + ')';
  return { backgroundColor: mix(255, 0.21), color: mix(12, 0.29) };
}
