'use client';

import { useRef, useState, type FormEvent } from 'react';
import AsyncButton from '@/components/AsyncButton';
import Dialog from '@/components/Dialog';
import { financeState, financeStateLabels, paymentBalance, saoPauloDate } from '@/lib/financeState';
import { paymentFrequencyLabels } from '@/lib/scheduling';
import { canPerformAction } from '@/lib/permissions';
import { notify } from '@/lib/notifications';
import { createClient } from '@/lib/supabase/client';
import { readCashPayment, settleShifts } from '@/lib/shiftCashPayment';
import { useStore } from '@/store/useStore';
import type { Shift } from '@/types';
import ShiftCashPaymentFields from './ShiftCashPaymentFields';
import ShiftPaymentMovements from './ShiftPaymentMovements';

const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const tones = {
  paid: 'text-success', overdue: 'text-danger', partial: 'text-blue-700 dark:text-blue-300',
  scheduled: 'text-warning', pending: 'text-text-secondary', cancelled: 'text-text-muted', unassigned: 'text-text-muted',
};

export function PaymentLabel({ shift }: { shift: Shift }) {
  const state = financeState(shift, saoPauloDate());
  return <span className="text-xs font-medium">
    {shift.paymentFrequency ? paymentFrequencyLabels[shift.paymentFrequency] : 'Sem modalidade'} ·{' '}
    <span className={tones[state]}>{shift.settlement?.review ? 'Revisar histórico' : financeStateLabels[state]}</span>
    {shift.settlement?.advance && ' · Antecipação autorizada'}
    {state === 'partial' && shift.settlement?.late && <span className="text-danger"> · Em atraso</span>}
  </span>;
}

type Action = 'confirm' | 'advance' | 'history' | 'reverse';

function SettlementDialog({ shifts, doctor, action, close }: {
  shifts: Shift[]; doctor: string; action: Action; close: () => void;
}) {
  // Freeze both the reviewed balances and request IDs through retries and realtime updates.
  const [items] = useState(() => shifts.map(shift => ({ shift, id: crypto.randomUUID() })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const first = items[0].shift;
  const batch = items.length > 1;
  const total = items.reduce((sum, { shift }) => sum + Math.round(paymentBalance(shift) * 100), 0) / 100;
  const advance = action === 'advance';
  const title = advance ? 'Autorizar pagamento antecipado' : batch ? 'Confirmar lote mensal' : 'Confirmar pagamento';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const finish = notify.saving();
    const fields = new FormData(event.currentTarget);
    try {
      if (advance) {
        const client = createClient();
        if (!client) throw new Error('Conexão indisponível.');
        const { error } = await client.rpc('nv_authorize_shift_advance', {
          target: first.id, expected: first.settlement?.version, reason: fields.get('reason'),
        });
        if (error) throw new Error('Não foi possível autorizar. Confira o acesso, o horário e a justificativa.');
      } else {
        const payment = await readCashPayment(fields, first.organizationId, items[0].id);
        await settleShifts(items.map(({ shift, id }) => ({
          ...payment, id, target: shift.id, version: shift.settlement!.version,
          amount: batch ? paymentBalance(shift) : payment.amount,
        })));
      }
      await refreshSettlement();
      close();
      notify.success(advance ? 'Antecipação autorizada.' : 'Baixa registrada.', { withinDialog: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível salvar. Confira o histórico.');
    } finally {
      finish();
      setBusy(false);
      lock.current = false;
    }
  }

  return <Dialog title={title} onClose={() => { if (!busy) close(); }} closeDisabled={busy}>
    <form className="space-y-4" onSubmit={submit}>
      <div className="text-sm">
        <strong>{doctor}</strong>
        <ul className="max-h-44 overflow-y-auto divide-y divide-border">
          {items.map(({ shift }) => <li key={shift.id} className="flex flex-wrap justify-between gap-1 py-2 tabular-nums">
            <span>{shift.sector} · {shift.date.split('-').reverse().join('/')} · {shift.startTime}–{shift.endTime}</span>
            <span>Previsto {currency.format(shift.paymentAmount || 0)}</span>
            {batch && <span>Saldo {currency.format(paymentBalance(shift))}</span>}
          </li>)}
        </ul>
        <p className="font-semibold">Saldo pendente {currency.format(total)}</p>
      </div>
      {advance ? <>
        <p className="text-sm">O financeiro ainda precisará confirmar a baixa.</p>
        <label className="nv-label">Justificativa<textarea className="nv-input" name="reason" required minLength={3} maxLength={1000}/></label>
      </> : <>
        <ShiftCashPaymentFields amount={total} batch={batch}/>
        <p className="text-xs text-text-secondary">A baixa registra um pagamento já realizado. Nenhum valor será transferido.</p>
      </>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="nv-button-secondary" disabled={busy} onClick={close}>Cancelar</button>
        <AsyncButton type="submit" busy={busy} className="nv-button" disabled={busy}>{title}</AsyncButton>
      </div>
    </form>
  </Dialog>;
}

export async function refreshSettlement() {
  try { await useStore.getState().refreshWorkspace(); }
  catch { notify.warning('Atualize a página para consultar o pagamento.', { withinDialog: true }); }
}

export default function ShiftSettlement({ shifts, doctor, history = false, batch = false, record = false }: {
  shifts: Shift[]; doctor: string; history?: boolean; batch?: boolean; record?: boolean;
}) {
  const user = useStore(state => state.currentUser);
  const [action, setAction] = useState<Action>();
  const shift = shifts[0];
  if (!shift || !canPerformAction(user, 'financeiro', 'view')) return null;
  const info = shift.settlement;
  const edit = canPerformAction(user, 'financeiro', 'edit');
  const reverse = edit && canPerformAction(user, 'configuracoes', 'edit') && canPerformAction(user, 'financeiro', 'shift_reverse');
  const confirm = edit && canPerformAction(user, 'financeiro', 'shift_confirm');
  const close = () => setAction(undefined);
  const advance = canPerformAction(user, 'financeiro', 'shift_advance') && ['Diretor','Coordenador de Escalas'].includes(user.role);
  const undo = record && reverse && Boolean(info && info.paid > 0);
  const canConfirm = confirm && (!batch || canPerformAction(user, 'financeiro', 'shift_batch'));
  return <>
    {!batch && info && <p className="text-xs tabular-nums text-text-secondary empty:hidden">
      {!record && info.paid > 0 && <>Pago {currency.format(info.paid)} · </>}
      {!record && shift.paymentAmount != null && <>Saldo {currency.format(paymentBalance(shift))} </>}
      {record ? [info.advance && 'Antecipação autorizada', info.released ? 'Liberado para pagamento' : info.reason].filter(Boolean).join(' · ')
        : info.released ? '· Liberado para pagamento' : info.reason}
    </p>}
    <div className="flex flex-wrap gap-2 empty:hidden">
      {info?.released && canConfirm &&
        <button type="button" className="nv-button" onClick={() => setAction('confirm')}>
          {batch ? 'Pagar em lote (' + shifts.length + ')' : record ? 'Marcar como pago' : 'Confirmar pagamento'}
        </button>}
      {!batch && info?.canAdvance && advance &&
        <button type="button" className="nv-button-secondary" onClick={() => setAction('advance')}>Autorizar pagamento antecipado</button>}
      {undo && <button type="button" className="nv-button-secondary" onClick={() => setAction('reverse')}>Marcar como pendente</button>}
      {history && <button type="button" className="nv-button-secondary" onClick={() => setAction('history')}>
        {!record && info?.receipt ? 'Consultar comprovante' : 'Movimentações'}
      </button>}
    </div>
    {(action === 'history' || (action === 'reverse' && undo)) && <Dialog title={action === 'reverse' ? 'Marcar como pendente' : 'Movimentações'} onClose={close}>
      {record && <p className="mb-3 text-sm font-medium">{doctor} · {shift.startTime}–{shift.endTime}</p>}
      {action === 'reverse' && <p className="mb-3 text-sm text-text-secondary">Escolha o pagamento a estornar. O saldo volta a ficar pendente pelo valor do estorno. Outros pagamentos permanecem no histórico.</p>}
      <ShiftPaymentMovements key={info?.version} shiftId={shift.id} canReverse={reverse} onChanged={async () => {
        await refreshSettlement();
        if (action === 'reverse') close();
      }}/>
    </Dialog>}
    {((action === 'advance' && advance) || (action === 'confirm' && canConfirm)) && <SettlementDialog shifts={shifts} doctor={doctor} action={action} close={close}/>}
  </>;
}
