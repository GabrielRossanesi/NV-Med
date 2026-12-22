export interface Organization {
  id: string;
  name: string;
  logo?: string;
  cnpj?: string;
  phone?: string;
  email?: string;
  address?: string;
  razaoSocial?: string;
  responsavelName?: string;
  responsavelRole?: string;
  city?: string;
  state?: string;
  plan?: 'bronze' | 'silver' | 'gold' | 'platinum';
  status?: 'active' | 'setup' | 'suspended' | 'cancelled';
  enabledModules?: string[];
  createdAt?: string;
  lastActive?: string;
  settings: {
    scheduleViewNames?: Record<'general' | EmploymentType, string>;
    specialties: string[];
    requiredDocuments: DocumentRequirement[];
    documentGovernance?: DocumentGovernanceSettings;
  };
}

export interface DocumentRequirement {
  type: string;
  name: string;
  required: boolean;
  blocking?: boolean;
  expiryRequired?: boolean;
  annualRenewal?: boolean;
  specialties?: string[];
  unitIds?: string[];
  states?: string[];
}

export interface DocumentGovernanceSettings {
  expiryAlertDays: number[];
  blockSchedulingOnCritical: boolean;
  internalNotifications: boolean;
}

export type DoctorStatus = 'active' | 'pending' | 'inactive';
export type DoctorContractModel = 'scp' | 'pj' | 'pf';

export interface Doctor {
  nameCapitalizationOverride?: boolean;
  id: string;
  name: string;
  crm: string;
  crmUf: string;
  rqe?: string;
  cpf: string;
  phone: string;
  email: string;
  specialty: string;
  address: string;
  status: DoctorStatus;
  contractModel?: DoctorContractModel;
  contractSigned?: boolean;
  linkedUnits: string[]; // Array of Unit IDs
  organizationId: string;
}

export type UnitType = 'hospital' | 'clinic' | 'er' | 'upa' | 'lab';
export type UnitStatus = 'active' | 'inactive';

export interface Unit {
  timeZone?: string;
  id: string;
  name: string;
  cnpj: string;
  address: string;
  city: string;
  state: string;
  type: UnitType;
  manager: string;
  phone: string;
  status: UnitStatus;
  specialties: string[]; // Specialties serviced at this unit
  organizationId: string;
}

export type SectorStatus = 'active' | 'inactive';
export type CoveragePeriodKind = 'day' | 'night';

export interface SectorCoveragePeriod {
  kind: CoveragePeriodKind;
  startTime: string;
  endTime: string;
  requiredDoctors: number;
}

export interface Sector {
  primarySpecialty?: string;
  id: string;
  organizationId: string;
  unitId: string;
  name: string;
  description?: string;
  specialties: string[];
  status: SectorStatus;
  defaultStartTime: string;
  defaultEndTime: string;
  requiredDoctors: number;
  coveragePeriods: SectorCoveragePeriod[];
}

// Each organization owns its document catalog. The stored value is a stable,
// machine-safe key generated when the requirement is created.
export type DocumentType = string;

export type DocumentStatus =
  | 'not_sent'
  | 'sent'
  | 'analyzing'
  | 'approved'
  | 'expired'
  | 'rejected';

export interface MedicalDocument {
  filePath?: string;
  id: string;
  doctorId: string;
  name: string; // Display name, e.g. "Diploma de Medicina"
  type: DocumentType;
  status: DocumentStatus;
  uploadDate?: string; // YYYY-MM-DD
  expiryDate?: string; // YYYY-MM-DD
  fileName?: string;
  organizationId: string;
  reviewNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  version?: number;
}

export type DocumentAuditAction = 'created' | 'file_uploaded' | 'file_replaced' | 'status_changed' | 'expiry_changed' | 'note_changed' | 'updated';

export interface DocumentAuditEntry {
  id: string;
  organizationId: string;
  doctorId: string;
  documentId: string;
  actorUserId?: string;
  actorName: string;
  action: DocumentAuditAction;
  fromStatus?: DocumentStatus;
  toStatus?: DocumentStatus;
  note?: string;
  changes: Record<string, unknown>;
  createdAt: string;
}

export type ShiftType = 'onsite' | 'oncall' | 'telemedicine';
export type ShiftStatus = 'open' | 'confirmed' | 'pending' | 'cancelled' | 'completed';
export type EmploymentType = 'clt' | 'concursado' | 'pj';
export type PaymentStatus = 'pending' | 'paid';
export type PaymentFrequency = 'on_delivery' | 'monthly';

export interface ShiftRateScope {
  unit_id: string | null;
  sector_id: string | null;
  specialty: string | null;
  duration_minutes: number | null;
  shift_type: ShiftType | null;
  turn: CoveragePeriodKind | null;
}

export interface ShiftRate extends ShiftRateScope {
  id: string;
  organization_id: string;
  amount_cents: number;
  hourly_cents: number;
  active: boolean;
}

export type ShiftRateRow = Omit<ShiftRate, 'amount_cents' | 'hourly_cents'> & {
  amount_cents: number | null;
  hourly_cents: number | null;
  post_default?: boolean;
  payment_frequency?: PaymentFrequency | null;
  financial_notes?: string | null;
};

export type SectorFinanceDefaults = {
  pricing?: 'hourly';
  amount_cents: number | null;
  day_cents: number | null;
  night_cents: number | null;
  frequency: PaymentFrequency | null;
  notes: string;
};

export interface ShiftPaymentAgreement {
  hourly_rate_cents?: number | null;
  duration_minutes?: number | null;
  standard_amount_cents?: number | null;
  override_amount_cents?: number | null;
  final_amount_cents?: number | null;
  origin?: 'hourly_rule' | 'manual' | 'recorded' | 'unconfigured' | 'master' | 'negotiated_hourly' | null;
  mode: 'default' | 'manual' | 'override' | 'unconfigured';
  rate: (ShiftRateScope & Pick<ShiftRate, 'id' | 'amount_cents'> & { hourly_cents?: number | null }) | null;
  override_reason: string | null;
  reason: string | null;
  actor: string;
  changed_at: string;
  kind: 'agreement' | 'paid_adjustment';
}

export interface ShiftAgreementSelection {
  mode: ShiftPaymentAgreement['mode'] | 'keep' | 'recorded';
  frequency: PaymentFrequency;
  amount_cents?: number;
  rate_id: string | null;
  rate_cents: number | null;
  rate_hourly_cents?: number | null;
  use_current_rate?: boolean;
  zero_confirmed?: boolean;
  reason: string;
  override_reason: string;
  expected_amount_cents?: number;
  expected_frequency?: PaymentFrequency;
  expected_changed_at?: string;
}

export type ShiftApproval = 'pending' | 'doctor' | 'administrative' | 'automatic' | 'legacy';

export interface CoveragePlan {
  date: string;
  startTime: string;
  endTime: string;
  capacity: number;
}

export interface ShiftCoveragePost extends CoveragePlan {
  id: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  revision: number;
  segmentStartsAt: string;
  segmentEndsAt: string;
  segmentDate: string;
  segmentStartTime: string;
  segmentEndTime: string;
  published: boolean;
  cancelled?: boolean;
}

export interface Shift {
  coveragePost?: ShiftCoveragePost;
  timeZone?: string;
  approvalSource?: ShiftApproval;
  approvalStartedAt?: string;
  vacancyEligible?: boolean;
  approvalRevision?: number;
  approvalEndedAt?: string;
  exchangeRequested?: boolean;
  coverageMode?: 'regular' | 'adhoc';
  coverageReason?: string;
  sectorId?: string;
  sector?: string;
  specialty?: string;
  employmentType?: EmploymentType;
  employerName?: string;
  paymentAmount?: number;
  settlement?: {
    version: string; state: 'pending' | 'scheduled' | 'partial' | 'paid' | 'overdue' | 'cancelled';
    balance: number; paid: number; released: boolean; advance: boolean; canAdvance: boolean;
    reason?: string; review: boolean; receipt: boolean; late: boolean;
  };
  paymentStatus?: PaymentStatus;
  paymentFrequency?: PaymentFrequency;
  paidAt?: string;
  paymentDueDate?: string;
  paidAmount?: number;
  paymentNote?: string;
  paymentAgreement?: ShiftPaymentAgreement;
  id: string;
  doctorId?: string; // Empty while this staffing position is open
  unitId: string; // Linked Unit ID
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  type: ShiftType;
  status: ShiftStatus;
  notes?: string;
  organizationId: string;
}

export type ShiftWrite = Shift & { coveragePlan?: CoveragePlan; coverageHourlyRateCents?: number;
  employmentReview?: { revision: number; employment_type?: EmploymentType; employer_name?: string;
    close_agreement: boolean; agreement_at?: string };
  agreement?: ShiftAgreementSelection; retroReason?: string; cashPayment?: import('../lib/shiftCashPayment').ShiftCashPayment };

export type AdditionalPermissions = Record<string, 'view' | 'edit' | 'allow' | 'deny'>;

export interface UserAccount {
  authUserId?: string;
  id: string;
  name: string;
  email: string;
  phone?: string;
  type: 'saas_admin' | 'tenant_user';
  organizationId: string | null; // null if saas_admin
  role: string; // e.g. CEO, Gerente, Diretor, Escalista, etc.
  status: 'active' | 'pending' | 'inactive';
  createdAt: string;
  lastActive?: string;
  avatar?: string;
  additionalPermissions?: AdditionalPermissions;
  permissionLocks?: string[];
  delegatedPermissions?: string[];
  updatedAt?: string;
}
