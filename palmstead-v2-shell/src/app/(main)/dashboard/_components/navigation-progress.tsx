"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { dashboardNavigationEvent } from "@/lib/palmstead/route-feedback";
import styles from "./page-transition.module.css";

export function NavigationProgress() {
  const marker = useRef<HTMLDivElement>(null);
  const route = usePathname() + "?" + useSearchParams().toString();
  useEffect(() => {
    const bar = marker.current;
    if (!bar) return;
    let expiration: ReturnType<typeof setTimeout> | undefined;
    const clear = () => {
      clearTimeout(expiration);
      bar.hidden = true;
    };
    const open = () => {
      clearTimeout(expiration);
      bar.hidden = false;
      // Next does not expose a cancelled router.push event. Never leave a stale progress indicator.
      expiration = setTimeout(clear, 8000);
    };
    window.addEventListener(dashboardNavigationEvent, open);
    window.addEventListener("popstate", clear);
    return () => {
      window.removeEventListener(dashboardNavigationEvent, open);
      window.removeEventListener("popstate", clear);
      clear();
    };
  }, [route]);

  return <div ref={marker} hidden aria-hidden="true" data-palmstead-route-progress className={styles.progress} />;
}
