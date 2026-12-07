'use client';

import { useLayoutEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useBeginClientOpen } from './useLead';

/** Return keyboard and screen-reader focus to the exact entry, even when
 *  a register has two clients with the same name. Filters stay mounted. */
export function useClientRegisterNavigation(basePath: '/dashboard/pipeline' | '/dashboard/company-leads', detailOpen: boolean, registerSearch = "") {
  const navigate = useNavigate();
  const beginRead = useBeginClientOpen(basePath === '/dashboard/company-leads' ? 'company' : 'pipeline');
  const previousDetail = useRef(detailOpen);
  const source = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    const returning = previousDetail.current && !detailOpen;
    previousDetail.current = detailOpen;
    if (!returning || !source.current) return;
    const button = source.current;
    source.current = null;

    // Wait for the mobile register to become visible and for Next's
    // navigation scroll. Restoration itself is immediate, not animated.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (!button.isConnected || !button.getClientRects().length) return;
        // Respect another deliberate focus movement while changing pages.
        const active = document.activeElement;
        if (active !== document.body && active !== button) return;
        button.focus({ preventScroll: true });
        if (!window.matchMedia('(min-width: 1024px)').matches) {
          button.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        }
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [detailOpen]);

  return (id: string, button: HTMLButtonElement) => {
    source.current = button;
    beginRead(id);
    navigate(`${basePath}/${id}${registerSearch}`);
  };
}
