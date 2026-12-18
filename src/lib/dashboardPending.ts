import { scheduleVacancy } from './scheduleCalendar.ts';
import { applicableRequirements } from './documentGovernance.ts';
import { coverageDate, coveragePlanInterval, coverageSpan } from './fractionalCoverage.ts';
import { validWorkspaceDay, workspaceDay } from './workspaceScope.ts';
import type { Doctor, DocumentRequirement, MedicalDocument, Shift } from '../types/index.ts';

export const urgentVacancyWindow = 24 * 60 * 60 * 1000;

type PendingShift = Pick<Shift, 'id' | 'unitId' | 'sectorId' | 'date'> & {
  start: number;
  end: number;
  timeZone: string;
};

function pendingShift(shift: Shift, unitTimeZone?: string): PendingShift | undefined {
  const timeZone = shift.coveragePost?.timeZone || shift.timeZone || unitTimeZone || 'America/Sao_Paulo';
  const startsAt = Date.parse(shift.approvalStartedAt || '');
  const endsAt = Date.parse(shift.approvalEndedAt || '');
  const interval = coverageSpan(shift) ?? (endsAt > startsAt ? { start: startsAt, end: endsAt }
    : coveragePlanInterval(shift, timeZone));
  if (!interval || !(interval.end > interval.start)) return;
  return { id: shift.id, unitId: shift.unitId, sectorId: shift.sectorId, date: coverageDate(shift), timeZone, ...interval };
}

export function vacanciesWithin24Hours(shifts: Shift[], available: ReadonlySet<string>, now: number, timeZones: ReadonlyMap<string, string | undefined>) {
  return shifts.flatMap(shift => {
    if (!available.has(shift.id)) return [];
    const timeZone = shift.timeZone || timeZones.get(shift.unitId) || 'America/Sao_Paulo';
    if (!scheduleVacancy({ ...shift, timeZone }, { availableVacancyIds: available, now }).available) return [];
    const vacancy = pendingShift(shift, timeZones.get(shift.unitId));
    return vacancy && vacancy.start > now && vacancy.start <= now + urgentVacancyWindow ? [vacancy] : [];
  });
}

type DocumentIssueStatus = Exclude<MedicalDocument['status'], 'approved'> | 'expires_before_end' | 'validity_missing';
export type ScheduledDocumentIssue = {
  doctorId: string;
  doctorName: string;
  documentId?: string;
  type: string;
  name: string;
  status: DocumentIssueStatus;
  critical: boolean;
  shifts: PendingShift[];
};

function documentIssue(file: MedicalDocument, requirement: DocumentRequirement, today: string, through: string): DocumentIssueStatus | undefined {
  if (file.status !== 'approved') return file.status;
  if (!file.filePath) return 'not_sent';
  if (!file.expiryDate && !requirement.expiryRequired && !requirement.annualRenewal) return;
  if (!file.expiryDate || !validWorkspaceDay(file.expiryDate)) return 'validity_missing';
  if (file.expiryDate < today) return 'expired';
  if (file.expiryDate < through) return 'expires_before_end';
}

export function documentsAffectingSchedule(doctors: Doctor[], documentsByDoctor: ReadonlyMap<string, MedicalDocument[]>, shifts: Shift[],
  requirements: DocumentRequirement[] | undefined, now: number) {
  if (!requirements?.some(requirement => requirement.required)) return [];
  const byDoctor = new Map(doctors.map(doctor => [doctor.id, doctor]));
  const issues = new Map<string, ScheduledDocumentIssue>();
  const today = workspaceDay(new Date(now));
  for (const shift of shifts) {
    if (!shift.doctorId || shift.coveragePost?.cancelled || (shift.status !== 'confirmed' && shift.status !== 'pending')) continue;
    const doctor = byDoctor.get(shift.doctorId);
    if (!doctor) continue;
    const assignment = pendingShift(shift);
    if (!assignment || assignment.end <= now) continue;
    const through = workspaceDay(new Date(assignment.end));
    const scoped = applicableRequirements({ ...doctor, specialty: shift.specialty || doctor.specialty, linkedUnits: [shift.unitId] }, requirements);
    const documents = documentsByDoctor.get(doctor.id) || [];
    for (const requirement of scoped) {
      const candidates = documents.filter(file => file.type === requirement.type)
        .map(file => ({ file, status: documentIssue(file, requirement, today, through) }));
      if (candidates.some(candidate => !candidate.status)) continue;
      const candidate = candidates.find(item => item.file.status === 'approved') || candidates[0];
      const status = candidate?.status || 'not_sent';
      const key = JSON.stringify([doctor.id, requirement.type, status, candidate?.file.id]);
      const saved = issues.get(key);
      if (saved) {
        saved.shifts.push(assignment);
        continue;
      }
      issues.set(key, { doctorId: doctor.id, doctorName: doctor.name, documentId: candidate?.file.id,
        type: requirement.type, name: requirement.name, status,
        critical: requirement.blocking !== false && status !== 'sent' && status !== 'analyzing',
        shifts: [assignment] });
    }
  }
  return [...issues.values()].map(issue => ({ ...issue, shifts: issue.shifts.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id)) }));
}

export function urgentDashboardItems(vacancies: PendingShift[], documents: ScheduledDocumentIssue[], now: number) {
  const items = [
    ...vacancies.map(shift => ({ kind: 'vacancy' as const, key: shift.id, shift, priority: 0 })),
    ...documents.flatMap(document => {
      const shifts = document.shifts.filter(shift => shift.end > now);
      return shifts.length ? [{ kind: 'document' as const, key: JSON.stringify([document.doctorId, document.type, document.status, document.documentId]),
        shift: shifts[0], document, relatedShifts: shifts.slice(1), priority: document.critical ? 1 : 2 }] : [];
    }),
  ];
  return items.sort((a, b) => Math.max(now, a.shift.start) - Math.max(now, b.shift.start)
    || a.priority - b.priority || a.shift.start - b.shift.start || a.key.localeCompare(b.key));
}
