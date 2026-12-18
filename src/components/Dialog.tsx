'use client';
import { useEffect, useId, useRef } from 'react';
import { flushSync } from 'react-dom';
import { X, CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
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

export default function Dialog({ dayOrigin, title, children, onClose, hasUnsavedChanges, size = 'md', footer, headerActions, aside, closeDisabled = false, closing = false, variant = 'default', icon, confirmationTone = 'info', stackHeaderOnMobile = false }: { dayOrigin?: HTMLButtonElement | null; title: string; children: React.ReactNode; onClose: () => void; hasUnsavedChanges?: () => boolean; size?: keyof typeof widthClasses; footer?: React.ReactNode; headerActions?: React.ReactNode; aside?: React.ReactNode; closeDisabled?: boolean; closing?: boolean; variant?: 'default' | 'confirmation'; icon?: React.ReactNode; confirmationTone?: keyof typeof contextIcons; stackHeaderOnMobile?: boolean }) {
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
  const ContextIcon = contextIcons[confirmationTone];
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
      <div className="flex max-h-[min(90dvh,calc(var(--nv-dialog-viewport,100dvh)_-_1rem))] flex-col">
        <header className={`flex shrink-0 items-center justify-between gap-3 border-b border-border bg-modal-bg py-2 pl-4 pr-2 sm:pl-6 sm:pr-3 ${stackHeaderOnMobile ? 'max-sm:relative max-sm:flex-col max-sm:items-stretch max-sm:gap-0' : ''}`}>
          <div className={`flex min-w-0 items-center gap-3 ${stackHeaderOnMobile ? 'max-sm:min-h-10 max-sm:pr-11' : ''}`}>{icon ?? (variant === 'confirmation' ? <span className={`nv-confirm-icon nv-confirm-${confirmationTone}`}><ContextIcon size={22} aria-hidden="true"/></span> : null)}<h2 id={titleId} className="nv-section-title">{title}</h2></div>
          <div className="flex shrink-0 items-center gap-1">
            {headerActions}
            <button type="button" aria-label={dayOrigin !== undefined ? 'Fechar detalhes' : 'Fechar'} onClick={dismiss} disabled={closeDisabled} className={`grid size-11 shrink-0 place-items-center rounded-lg text-text-muted hover:bg-state-hover hover:text-text-primary disabled:opacity-50 ${stackHeaderOnMobile ? 'max-sm:absolute max-sm:right-2 max-sm:top-2' : ''}`}>
              <X size={19} aria-hidden="true" />
            </button>
          </div>
        </header>
        <div className={`min-h-0 overflow-y-auto overscroll-contain ${aside ? 'lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:overflow-hidden' : ''}`}>
          <div className={`min-w-0 p-4 sm:p-6 ${aside ? 'lg:overflow-y-auto lg:overscroll-contain' : ''}`}>{children}</div>
          {aside && <div className="min-w-0 border-t border-border bg-surface-muted/30 p-4 sm:p-6 lg:overflow-y-auto lg:overscroll-contain lg:border-s lg:border-t-0">{aside}</div>}
        </div>
        {footer && <footer className="shrink-0 border-t border-border bg-modal-bg px-4 py-3 sm:px-6">{footer}</footer>}
      </div>
      <Notifications id={titleId} />
    </dialog>
  );
}
