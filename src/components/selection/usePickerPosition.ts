import { useLayoutEffect, useRef } from 'react';

export function usePickerPosition(anchor: HTMLElement, present: boolean,
  close: (restore?: boolean) => void, minWidth: number, desiredHeight: number, maxHeight = 408, maxWidth = Infinity, minHeight = 240) {
  const panel = useRef<HTMLDivElement>(null);
  const reposition = useRef<() => void>(null);

  useLayoutEffect(() => {
    const box = panel.current;
    if (!box || !present) return;
    // A top-layer popover escapes overflow while remaining in its modal's focus scope.
    box.showPopover?.();
    const viewport = window.visualViewport;
    function position() {
      if (!box) return;
      const rect = anchor.getBoundingClientRect();
      const left = (viewport?.offsetLeft ?? 0) + 8;
      const top = (viewport?.offsetTop ?? 0) + 8;
      const width = (viewport?.width ?? window.innerWidth) - 16;
      const height = (viewport?.height ?? window.innerHeight) - 16;
      const below = top + height - rect.bottom - 6;
      const above = rect.top - top - 6;
      const size = Math.min(width, Math.max(Math.min(rect.width, maxWidth), minWidth));
      box.style.width = size + 'px';
      box.style.left = Math.max(left, Math.min(rect.left, left + width - size)) + 'px';
      const up = above > below && below < desiredHeight;
      const space = Math.min(height, Math.max(Math.min(minHeight, height), up ? above : below));
      box.style.maxHeight = Math.min(maxHeight, space) + 'px';
      const y = up ? rect.top - box.offsetHeight - 6 : rect.bottom + 6;
      box.style.top = Math.max(top, Math.min(y, top + height - box.offsetHeight)) + 'px';
    }
    function outside(event: Event) {
      if (event.target instanceof Node && !anchor.contains(event.target) && !box?.contains(event.target)) close(false);
    }
    reposition.current = position;
    position();
    box.querySelector<HTMLElement>('[data-initial-focus]')?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(box);
    observer.observe(anchor);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    return () => {
      reposition.current = null;
      observer.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
    };
  }, [anchor, close, desiredHeight, minWidth, maxWidth, maxHeight, minHeight, present]);

  useLayoutEffect(() => { reposition.current?.(); });
  return panel;
}
