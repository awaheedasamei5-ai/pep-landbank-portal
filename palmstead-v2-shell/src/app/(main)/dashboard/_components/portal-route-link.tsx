"use client";

import type { ComponentProps } from "react";
import NextLink from "next/link";
import { announceDashboardNavigation } from "@/lib/palmstead/route-feedback";

/** Report only a navigation accepted by Next; native new tabs and downloads are unchanged. */
export default function PortalRouteLink({ href, onNavigate, ...props }: ComponentProps<typeof NextLink>) {
  return (
    <NextLink
      {...props}
      href={href}
      onNavigate={(event) => {
        let cancelled = false;
        onNavigate?.({
          preventDefault() {
            cancelled = true;
            event.preventDefault();
          },
        });
        if (!cancelled && typeof href === "string") announceDashboardNavigation(href);
      }}
    />
  );
}
