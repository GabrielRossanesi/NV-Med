'use client';

import { Check, LoaderCircle } from 'lucide-react';
import { useEffect, useState, type ComponentPropsWithoutRef } from 'react';

type Props = ComponentPropsWithoutRef<'button'> & {
  busy: boolean;
  pendingLabel?: string;
  completed?: boolean;
  spinner?: boolean;
};

// Call confirm only in the successful response branch of a persistent form.
// Dialogs that unmount on success keep their existing notification instead.
export function useActionSuccess() {
  const [receipt, setReceipt] = useState(0);
  useEffect(() => {
    if (!receipt) return;
    const timer = window.setTimeout(() => setReceipt(0), 1600);
    return () => window.clearTimeout(timer);
  }, [receipt]);
  return {
    completed: receipt > 0,
    clear: () => setReceipt(0),
    confirm: () => setReceipt(previous => previous + 1),
  };
}

export default function AsyncButton({
  busy, pendingLabel = 'Salvando…', completed = false, spinner, children, disabled, className, ...props
}: Props) {
  const state = busy ? 'pending' : completed ? 'done' : undefined;
  return <button {...props} disabled={disabled || busy} aria-busy={busy} data-action={state}
    className={`nv-action ${className ?? ''}`}>
    <span className="nv-action-label" aria-hidden={state ? true : undefined}>{children}</span>
    <span role="status" aria-atomic="true" className="nv-action-feedback">
      {busy ? <>{spinner && <LoaderCircle size={15} className="motion-safe:animate-spin" aria-hidden="true"/>}
        <span>{pendingLabel}</span></> : completed && <><Check size={16} aria-hidden="true"/>Concluído!</>}
    </span>
  </button>;
}
