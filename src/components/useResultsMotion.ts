'use client';

import { useEffect, useRef } from 'react';

// Animate one results region without remounting its controls or tracking rows.
export function useResultsMotion(data: unknown, view: string) {
  const region = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = region.current;
    if (!node?.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const duration = parseFloat(getComputedStyle(node).getPropertyValue('--nv-control'));
    const effect = node.animate([{ opacity: .75 }, { opacity: 1 }], {
      duration: Number.isFinite(duration) ? duration : 160, easing: 'ease-out',
    });
    return () => effect.cancel();
  }, [data, view]);
  return region;
}
