"use client";

import type { ComponentProps } from "react";
import Link, { useLinkStatus } from "next/link";

function SiteVisitPendingHint() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <span
      role="status"
      className="pointer-events-none absolute inset-x-2 bottom-0.5 h-0.5 rounded-full bg-current opacity-65"
    >
      <span className="sr-only">Opening page…</span>
    </span>
  );
}

export function SiteVisitRouteLink({ className, children, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link {...props} className={`relative active:opacity-80 ${className ?? ""}`}>
      {children}
      <SiteVisitPendingHint />
    </Link>
  );
}
