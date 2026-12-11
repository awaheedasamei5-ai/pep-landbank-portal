"use client";

import type { ComponentProps } from "react";

import PortalRouteLink from "@/app/(main)/dashboard/_components/portal-route-link";
import { useSidebar } from "@/components/ui/sidebar";

export function SidebarRouteLink(props: Omit<ComponentProps<typeof PortalRouteLink>, "onNavigate">) {
  const { isMobile, setOpenMobile } = useSidebar();

  return <PortalRouteLink {...props} onNavigate={isMobile ? () => setOpenMobile(false) : undefined} />;
}
