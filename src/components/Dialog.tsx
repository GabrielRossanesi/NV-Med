'use client';
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { ArrowLeft, X, CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { registerNotificationDialog } from '@/lib/notifications';
import Notifications from './Notifications';

const widthClasses = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' } as const;
const contextIcons = { success: CircleCheck, danger: CircleAlert, warning: TriangleAlert, info: Info };

// Measure only on open and close. A clipped or detached calendar cell is
// no longer a useful visual destination (rotation, scroll, changed filters).
function dayTransition(dialog: HTMLDialogElement, origin: HTMLElement | null, exit: boolean) {
  if (!dialog.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const frame = dialog.getBoundingClientRect();
  const target = origin?.isConnected && origin.getClientRects().length ? origin.getBoundingClientRect() : null;
  const grid = origin?.closest('[role="region"]')?.getBoundingClientRect();
  const visible = target && target.right > Math.max(0, grid?.left ?? 0)
    && target.left < Math.min(innerWidth, grid?.right ?? innerWidth)
    && target.bottom > Math.max(0, grid?.top ?? 0)
    && target.top < Math.min(innerHeight, grid?.bottom ?? innerHeight);
  const dx = target ? target.left + target.width / 2 - frame.left - frame.width / 2 : 0;
  const dy = target ? target.top + target.height / 2 - frame.top - frame.height / 2 : 0;
  const collapsed = visible
    ? `translate(${dx}px, ${dy}px) scale(${target.width / frame.width}, ${target.height / frame.height})`
    : 'translateY(10px)';
  const small = { transform: collapsed, opacity: 0 };
  const full = { transform: 'none', opacity: 1 };
  return dialog.animate(exit ? [full, small] : [small, full], {
    duration: visible ? (exit ? 250 : 300) : 160,
    easing: exit ? 'ease-in' : 'cubic-bezier(.2,.75,.2,1)', fill: exit ? 'forwards' : 'backwards',
  });
}

type DialogProps = { flow?: boolean; dayOrigin?: HTMLButtonElement | null; title: string; children: React.ReactNode; onClose: () => void; hasUnsavedChanges?: () => boolean; size?: keyof typeof widthClasses; footer?: React.ReactNode; headerActions?: React.ReactNode; aside?: React.ReactNode; closeDisabled?: boolean; closing?: boolean; variant?: 'default' | 'confirmation'; icon?: React.ReactNode; confirmationTone?: keyof typeof contextIcons; stackHeaderOnMobile?: boolean };

// Only the shift workspace opts in. Each child page keeps its own form state
// while the native dialog, focus boundary and entry animation stay mounted.
const FlowHost = createContext<HTMLDivElement | null>(null);

export default function Dialog(props: DialogProps) {
  // The draft and confirmation providers live above the schedule route.
  // Resolve their destination only when the confirmation is opened.
  const [confirmationHost] = useState(() => props.variant === 'confirmation' && typeof document !== 'undefined'
    ? document.querySelector<HTMLDivElement>('dialog[open] > .nv-dialog-steps') : null);
  const host = useContext(FlowHost) ?? confirmationHost;
  return host ? createPortal(<DialogStep {...props}/>, host) : <NativeDialog {...props}/>;
}

function DialogStep(props: DialogProps) {
  const id = useId();
  const step = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const current = step.current!;
    const dialog = current.closest('dialog')!;
    const opener = document.activeElement;
    const label = dialog.getAttribute('aria-labelledby');
    dialog.setAttribute('aria-labelledby', id);
    current.focus({ preventScroll: true });
    return () => {
      queueMicrotask(() => {
        const visibleTitle = dialog.querySelector('.nv-dialog-step:last-child h2') ?? dialog.querySelector('.nv-dialog-root h2');
        if (visibleTitle?.id || label) dialog.setAttribute('aria-labelledby', visibleTitle?.id || label!);
        if (opener instanceof HTMLElement && opener.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true });
      });
    };
  }, [id]);
  return <div ref={step} tabIndex={-1} className="nv-dialog-step outline-none">
    <DialogPanel {...props} titleId={id} step dismiss={props.onClose} closeDisabled={props.closeDisabled || props.closing}/>
  </div>;
}

function DialogPanel({ title, headerActions, footer, children, aside, icon, dayOrigin, closeDisabled, stackHeaderOnMobile,
  variant, confirmationTone = 'info', titleId, dismiss, step }: DialogProps & { titleId: string; dismiss(): void; step?: boolean }) {
  const ContextIcon = contextIcons[confirmationTone];
  return (
      <div className="flex max-h-[min(90dvh,calc(var(--nv-dialog-viewport,100dvh)_-_1rem))] flex-col">
        <header className={`flex shrink-0 items-center justify-between gap-3 border-b border-border bg-modal-bg py-2 pl-4 pr-2 sm:pl-6 sm:pr-3 ${stackHeaderOnMobile ? 'max-sm:relative max-sm:flex-col max-sm:items-stretch max-sm:gap-0' : ''}`}>
          <div className={`flex min-w-0 items-center gap-3 ${stackHeaderOnMobile ? 'max-sm:min-h-10 max-sm:pr-11' : ''}`}>{icon ?? (variant === 'confirmation' ? <span className={`nv-confirm-icon nv-confirm-${confirmationTone}`}><ContextIcon size={22} aria-hidden="true"/></span> : null)}<h2 id={titleId} className="nv-section-title">{title}</h2></div>
          <div className="flex shrink-0 items-center gap-1">
            {headerActions}
            <button data-dialog-dismiss type="button" aria-label={step ? 'Voltar' : dayOrigin !== undefined ? 'Fechar detalhes' : 'Fechar'} onClick={dismiss} disabled={closeDisabled} className={`${step ? 'flex h-11 min-w-11 items-center justify-center gap-1 px-2' : 'grid size-11 place-items-center'} shrink-0 rounded-lg text-text-muted hover:bg-state-hover hover:text-text-primary disabled:opacity-50 ${stackHeaderOnMobile ? 'max-sm:absolute max-sm:right-2 max-sm:top-2' : ''}`}>
              {step ? <><ArrowLeft size={17} aria-hidden="true"/><span className="hidden text-sm font-semibold sm:inline">Voltar</span></> : <X size={19} aria-hidden="true" />}
            </button>
          </div>
        </header>
        <div className={`min-h-0 overflow-y-auto overscroll-contain ${aside ? 'lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:overflow-hidden' : ''}`}>
          <div className={`min-w-0 p-4 sm:p-6 ${aside ? 'lg:overflow-y-auto lg:overscroll-contain' : ''}`}>{children}</div>
          {aside && <div className="min-w-0 border-t border-border bg-surface-muted/30 p-4 sm:p-6 lg:overflow-y-auto lg:overscroll-contain lg:border-s lg:border-t-0">{aside}</div>}
        </div>
        {footer && <footer className="shrink-0 border-t border-border bg-modal-bg px-4 py-3 sm:px-6">{footer}</footer>}
      </div>
  );
}

function NativeDialog(props: DialogProps) {
  const { flow, dayOrigin, onClose, hasUnsavedChanges, size = 'md', aside, closeDisabled, closing, variant = 'default', confirmationTone = 'info' } = props;
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const animation = useRef<Animation | undefined>(undefined);
  function cycleDayFocus(event: React.KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== 'Tab' || event.altKey || event.metaKey || event.ctrlKey) return;
    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'button:enabled, a[href], input:enabled, select:enabled, textarea:enabled, summary, [tabindex="0"]',
    )).filter(element => element.tabIndex >= 0 && element.getClientRects().length && !element.closest('[inert]'));
    const first = controls[0], last = controls.at(-1);
    if (!first || !last) return;
    if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }
  function dismiss() {
    const dialog = ref.current;
    if (closeDisabled || !dialog || dialog.dataset.exiting || dialog.dataset.dismissing || closing) return;
    if (host?.lastElementChild) {
      host.lastElementChild.querySelector<HTMLButtonElement>('[data-dialog-dismiss]')?.click();
      return;
    }
    if (dayOrigin !== undefined) {
      animation.current?.cancel();
      dialog.dataset.exiting = 'true';
      const exit = dayTransition(dialog, dayOrigin, true);
      if (exit) {
        animation.current = exit;
        exit.onfinish = () => { if (dialog.open) onClose(); };
        return;
      }
    } else if (variant === 'default' && !hasUnsavedChanges?.() && dialog.animate &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const { opacity, translate } = getComputedStyle(dialog);
      dialog.dataset.dismissing = 'true';
      const exit = dialog.animate([{ opacity, translate }, { opacity: 0, translate: '0 3px' }], {
        duration: 120, easing: 'ease-in', fill: 'forwards',
      });
      animation.current = exit;
      exit.onfinish = () => {
        // Hold the last frame through React's commit. Restore only an editor
        // that stayed mounted (e.g. a draft guard asked for confirmation).
        if (dialog.open && !dialog.dataset.locked) flushSync(onClose);
        if (dialog.isConnected && dialog.open) {
          delete dialog.dataset.dismissing;
          exit.cancel();
        }
      };
      return;
    }
    onClose();
  }
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = dayOrigin ?? document.activeElement;
    const viewport = window.visualViewport;
    function fitViewport() {
      if (!dialog || !viewport || viewport.scale !== 1) return;
      dialog.style.setProperty('--nv-dialog-viewport', `${viewport.height}px`);
      dialog.style.top = `${viewport.offsetTop}px`;
      const hiddenBottom = `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`;
      dialog.style.bottom = hiddenBottom;
      dialog.style.setProperty('--nv-toast-keyboard-offset', hiddenBottom);
    }
    dialog.showModal();
    const unregisterNotifications = registerNotificationDialog(titleId);
    fitViewport();
    if (dayOrigin !== undefined) animation.current = dayTransition(dialog, dayOrigin, false);
    viewport?.addEventListener('resize', fitViewport);
    viewport?.addEventListener('scroll', fitViewport);
    return () => {
      viewport?.removeEventListener('resize', fitViewport);
      viewport?.removeEventListener('scroll', fitViewport);
      unregisterNotifications();
      dialog.close();
      animation.current?.cancel();
      if (opener instanceof HTMLElement && opener.isConnected && (document.activeElement === document.body || dayOrigin && !document.activeElement?.closest('dialog[open]'))) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [titleId, dayOrigin]);
  return (
    <dialog ref={ref} onKeyDown={dayOrigin !== undefined ? cycleDayFocus : undefined}
      data-locked={closeDisabled || undefined} data-day={dayOrigin !== undefined || undefined} data-closing={closing || undefined} data-confirm-tone={variant === 'confirmation' ? confirmationTone : undefined} onCancel={event => { event.preventDefault(); dismiss(); }} aria-labelledby={titleId} className={`nv-dialog ${variant === 'confirmation' ? 'nv-confirmation' : ''} m-auto max-h-[calc(var(--nv-dialog-viewport,100dvh)_-_1rem)] w-[calc(100%_-_1rem)] ${aside ? 'max-w-xl lg:max-w-5xl' : widthClasses[size]} overflow-hidden rounded-2xl border border-border p-0 sm:w-[calc(100%_-_2rem)]`}>
      {flow ? <>
        <div className="nv-dialog-root">
          <FlowHost.Provider value={host}><DialogPanel {...props} titleId={titleId} dismiss={dismiss}/></FlowHost.Provider>
        </div>
        <div ref={setHost} className="nv-dialog-steps"/>
      </> : <DialogPanel {...props} titleId={titleId} dismiss={dismiss}/>}
      <Notifications id={titleId} />
    </dialog>
  );
}
