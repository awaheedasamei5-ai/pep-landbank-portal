"use client";


import { useShallow } from "zustand/react/shallow";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { APP_CONFIG } from "@/config/app-config";
import { filterNavigation, useNavigationAccess } from "@/lib/permissions/use-navigation-access";
import { sidebarItems } from "@/navigation/sidebar/sidebar-items";
import { useAuthStore } from "@/stores/auth/auth-store";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

import { NavMain } from "./nav-main";
import { NavUser } from "./nav-user";
import { SidebarRouteLink } from "./sidebar-route-link";

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const { sidebarVariant, sidebarCollapsible, isSynced } = usePreferencesStore(
    useShallow((s) => ({
      sidebarVariant: s.values.sidebar_variant,
      sidebarCollapsible: s.values.sidebar_collapsible,
      isSynced: s.isSynced,
    })),
  );
  // Real user ask (2026-09-11): "the staff version of the pipeline is my
  // pipeline and not master pipeline, master pipeline is only for
  // management." Same route for both (see PipelineListScreen's own
  // comment on the real bug this closes) -- only the sidebar LABEL
  // itself needs to differ by role, not a second nav item or route.
  const profile = useAuthStore((s) => s.profile);
  const isManager = profile?.role === "manager";
  const navigationAccess = useNavigationAccess(profile?.key, isManager);
  const items = filterNavigation(sidebarItems, navigationAccess.data, isManager);

  const variant = isSynced ? sidebarVariant : props.variant;
  const collapsible = isSynced ? sidebarCollapsible : props.collapsible;

  return (
    <Sidebar {...props} variant={variant} collapsible={collapsible}>
      <SidebarHeader>
        {/* Real user ask (2026-09-12): "revert it to the first logo with
            text (circular orange palm logo with the palmstead text).
            change only that one" -- the sign-in screen's white wordmark
            and the favicon/app-icon stay as redesigned; only this
            sidebar mark goes back to the original trulander-logo.png +
            app-name text. */}
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild>
              <SidebarRouteLink href="/dashboard/default">
                {/* eslint-disable-next-line @next/next/no-img-element -- small fixed-size sidebar mark, next/image's optimizer is overkill here */}
                <img src="/trulander-logo.png" alt="" width={20} height={20} className="rounded-sm object-contain" />
                <span className="font-semibold text-base">{APP_CONFIG.name}</span>
              </SidebarRouteLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent id="palmstead-dashboard-navigation">
        <NavMain items={items} sidebarCollapsible={collapsible} />
      </SidebarContent>
      <SidebarFooter>
        <NavUser />
      </SidebarFooter>
    </Sidebar>
  );
}


