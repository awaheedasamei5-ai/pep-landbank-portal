import { type ReactNode, Suspense } from "react";

import { cookies } from "next/headers";

import { cn } from "cn";

import { AppSidebar } from "@/app/(main)/dashboard/_components/sidebar/app-sidebar";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AuthGate } from "@/lib/palmstead/auth-gate";
import { getPreference } from "@/server/server-actions";

import headerShell from "./_components/header/header-shell.module.css";
import { AccountSwitcher } from "./_components/header/account-switcher";
import { AnnouncementsBell } from "./_components/header/announcements-bell";
import { LayoutControls } from "./_components/header/layout-controls";
import { SearchDialog } from "./_components/header/search-dialog";
import { ThemeSwitcher } from "./_components/header/theme-switcher";
import { CallProvider } from "./_components/call-provider";
import { MobileDock } from "./_components/mobile-dock";
import mobileShell from "./_components/mobile-shell.module.css";
import { NavigationProgress } from "./_components/navigation-progress";
import { OperationsReminderCue } from "./_components/operations-reminder-cue";
import { PageTransition } from "./_components/page-transition";
import { PortalNavigationProvider } from "./_components/portal-navigation";
import { RealtimeBridge } from "./_components/realtime-bridge";

export default async function Layout({ children }: Readonly<{ children: ReactNode }>) {
  const cookieStore = await cookies();
  const defaultOpen = cookieStore.get("sidebar_state")?.value !== "false";
  const [variant, collapsible] = await Promise.all([
    getPreference("sidebar_variant"),
    getPreference("sidebar_collapsible"),
  ]);

  return (
    <AuthGate>
      <RealtimeBridge />
      <CallProvider>
      <SidebarProvider
        defaultOpen={defaultOpen}
        style={
          {
            "--sidebar-width": "calc(var(--spacing) * 68)",
          } as React.CSSProperties
        }
      >
        <AppSidebar variant={variant} collapsible={collapsible} />
        <SidebarInset
          className={cn(
            "[html[data-content-layout=centered]_&>*]:mx-auto",
            "[html[data-content-layout=centered]_&>*]:w-full",
            "[html[data-content-layout=centered]_&>*]:max-w-screen-2xl",
            "peer-data-[variant=inset]:border",
            "[--dashboard-header-height:--spacing(12)]",
            "min-w-0 overflow-x-clip",
            mobileShell.shell,
          )}
        >
          <Suspense fallback={null}><NavigationProgress /></Suspense>
          <header data-dashboard-shell-header
            className={cn(
              "flex h-12 shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12",
              // Handle sticky navbar style with conditional classes so blur, background, z-index, and rounded corners remain consistent across all SidebarVariant layouts.
              "[html[data-navbar-style=sticky]_&]:sticky [html[data-navbar-style=sticky]_&]:top-0 [html[data-navbar-style=sticky]_&]:z-50 [html[data-navbar-style=sticky]_&]:overflow-hidden [html[data-navbar-style=sticky]_&]:rounded-t-[inherit] [html[data-navbar-style=sticky]_&]:bg-background/50 [html[data-navbar-style=sticky]_&]:backdrop-blur-md",
              headerShell.header,
            )}
          >
            <div className={cn("flex w-full min-w-0 items-center justify-between px-3 sm:px-4 lg:px-6", headerShell.row)}>
              <div className={cn("flex items-center gap-1 lg:gap-2", headerShell.leading)}>
                <SidebarTrigger className="-ml-1" />
                <Separator
                  orientation="vertical"
                  className={cn(
                    "mx-2 hidden data-[orientation=vertical]:h-4 data-[orientation=vertical]:self-center sm:block",
                    headerShell.separator,
                  )}
                />
                <SearchDialog />
              </div>
              <div className={cn("flex shrink-0 items-center gap-1 sm:gap-2", headerShell.trailing)}>
                <AnnouncementsBell />
                <LayoutControls />
                <ThemeSwitcher />
                <AccountSwitcher />
              </div>
            </div>
          </header>
          <OperationsReminderCue />
          {/* Pages can set data-content-padding="false" to render full-bleed app layouts. */}
          <div
            className="min-h-0 min-w-0 flex-1 overflow-x-hidden p-4 has-data-[content-padding=false]:p-0 md:p-6 md:has-data-[content-padding=false]:p-0"
            data-mobile-portal-scroll
          >
            {/* Real web-next Sales-desk screens (src/webnext/) render their
                own CSS Modules against the real Palmstead Design Language
                tokens -- scoped here (not globally) so this shell's own
                Home dashboard/sidebar chrome keeps its existing Tailwind
                look. See app/layout.tsx's tokens.css import. */}
            <div className="webnext-theme dashboard-workspace">
              <PortalNavigationProvider>
                <PageTransition>{children}</PageTransition>
              </PortalNavigationProvider>
            </div>
          </div>
          <MobileDock />
        </SidebarInset>
      </SidebarProvider>
      </CallProvider>
    </AuthGate>
  );
}
