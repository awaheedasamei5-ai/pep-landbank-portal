"use client";

import type { ComponentProps } from "react";
import { useLinkStatus } from "next/link";
import type Link from "next/link";
import PortalRouteLink from "@/app/(main)/dashboard/_components/portal-route-link";

function SiteVisitPendingHint() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-2 bottom-0.5 h-0.5 rounded-full bg-current opacity-65 motion-safe:animate-pulse"
    />
  );
}

export function SiteVisitRouteLink({ className, children, ...props }: ComponentProps<typeof Link>) {
  return (
    <PortalRouteLink {...props} className={`relative active:opacity-80 ${className ?? ""}`}>
      {children}
      <SiteVisitPendingHint />
    </PortalRouteLink>
  );
}
