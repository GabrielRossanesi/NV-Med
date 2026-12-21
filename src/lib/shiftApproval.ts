import type { Shift, ShiftApproval } from '@/types';

export const shiftApprovalLabels: Record<ShiftApproval, string> = {
  pending: 'Aguardando confirmação',
  doctor: 'Confirmado pelo médico',
  administrative: 'Aprovado pelo administrativo',
  automatic: 'Aprovado automaticamente',
  legacy: 'Aprovação legada sem origem registrada',
};

export const automaticShiftApprovalMessage = 'Plantão aprovado automaticamente por expiração do prazo de confirmação.';

// The portal also allows a later explicit acknowledgement of an approved shift.
// Only pending assignments belong in the action list.
export function portalApprovalAction(shift: {
  assigned_to_me: boolean; status: string; approval_source?: ShiftApproval; approval_revision?: number;
}) {
  if (!shift.assigned_to_me || !Number.isInteger(shift.approval_revision)
    || !['pending', 'confirmed', 'exchange', 'completed'].includes(shift.status)
    || !shift.approval_source || shift.approval_source === 'doctor') return null;
  return shift.approval_source === 'pending' ? 'pending' : 'optional';
}

export function shiftEditRestriction(shift: Shift | undefined, ended: boolean, canEditPast: boolean) {
  if (!shift || !ended) return '';
  if (shift.approvalSource === 'doctor' || shift.approvalSource === 'legacy') {
    return 'Os dados operacionais deste plantão encerrado estão protegidos pela confirmação.';
  }
  if (!canEditPast) return 'Seu acesso não permite editar plantões encerrados.';
  if (shift.paymentStatus === 'paid' || shift.paidAt || shift.paidAmount != null) {
    return 'Use o fluxo de ajuste financeiro para alterar este plantão com pagamento registrado.';
  }
  return '';
}
