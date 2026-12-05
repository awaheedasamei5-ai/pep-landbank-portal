"use client";

import { useEffect, useRef } from "react";

import Image from "next/image";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { shellPrefetch } from "@/lib/palmstead/route-feedback";
import { usePathname } from "next/navigation";

import { cn } from "cn";

import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { filterNavigation, useNavigationAccess } from "@/lib/permissions/use-navigation-access";
import { type NavMainLinkItem, type NavSubItem, sidebarItems } from "@/navigation/sidebar/sidebar-items";
import { useAuthStore } from "@/stores/auth/auth-store";

import { MobileWorkspaceIcon } from "./mobile-workspace-icon";

const pins = [
  { id: "home", label: "Home", icon: "home" },
  { id: "master-pipeline", label: "Pipeline", icon: "pipeline" },
  { id: "site-visits", label: "Site Visits", icon: "site" },
] as const;

const landingPages = new Set(
  sidebarItems
    .flatMap((group) => group.items)
    .filter((item): item is NavMainLinkItem => "url" in item && pins.some(({ id }) => id === item.id))
    .map((item) => item.url),
);

function isAvailable(item: NavSubItem) {
  return !item.disabled && !item.url.includes("/coming-soon");
}

const iconTray = "grid h-7 w-11 place-items-center rounded-full";

const targetClass =
  "flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-center text-muted-foreground text-xs font-medium hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px]";

export function MobileDock() {
  const pathname = usePathname();
  const isMobile = useIsMobile();
  return isMobile && landingPages.has(pathname) ? <LandingDock pathname={pathname} /> : null;
}

function LandingDock({ pathname }: { pathname: string }) {
  const profile = useAuthStore((state) => state.profile);
  const isManager = profile?.role === "manager";
  const access = useNavigationAccess(profile?.key, isManager);
  const dockRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const shell = dockRef.current?.parentElement;
    const viewport = window.visualViewport;
    if (!shell || !viewport) return;
    const update = () => {
      if (viewport.scale === 1) {
        shell.style.setProperty("--mobile-pilot-visible-height", `${viewport.height}px`);
      } else {
        shell.style.removeProperty("--mobile-pilot-visible-height");
      }
    };
    update();
    viewport.addEventListener("resize", update);
    return () => {
      viewport.removeEventListener("resize", update);
      shell.style.removeProperty("--mobile-pilot-visible-height");
    };
  }, []);
  const groups = filterNavigation(sidebarItems, access.data, isManager).map((group) => ({
    label: group.label,
    id: group.id,
    items: group.items.flatMap((item): NavSubItem[] => item.subItems ?? [item]).filter(isAvailable),
  }));
  const items = groups.flatMap((group) => group.items);

  if (!profile) return null;

  return (
    <nav
      aria-label="Palmstead shortcuts"
      className="shrink-0 border-t bg-background px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] md:hidden"
      data-mobile-dock
      ref={dockRef}
    >
      <div className="grid auto-cols-fr grid-flow-col gap-1">
        {pins.map((pin) => {
          const item = items.find((candidate) => candidate.id === pin.id);
          if (!item) return null;
          const current = pathname === item.url;
          return (
            <Link
              aria-current={current ? "page" : undefined}
              className={cn(targetClass, current && "font-semibold text-primary")}
              href={item.url}
              key={item.id}
              prefetch={shellPrefetch(item.url, !item.newTab && !item.disabled)}
            >
              <span className={cn(iconTray, current && "bg-primary/12")}><MobileWorkspaceIcon name={pin.icon} /></span>
              <span className="truncate">
                {pin.label}
                {pin.id === "master-pipeline" && <span className="sr-only"> ({item.title})</span>}
              </span>
            </Link>
          );
        })}
        <Sheet>
          <SheetTrigger className={targetClass} type="button">
            <span className={iconTray}><MobileWorkspaceIcon name="more" /></span>
            <span>
              More<span className="sr-only"> apps</span>
            </span>
          </SheetTrigger>
          <SheetContent
            className="max-h-[min(82dvh,42rem)] min-h-0 gap-0 rounded-t-xl motion-reduce:animate-none [&>button]:top-2 [&>button]:right-2 [&>button]:size-11"
            side="bottom"
          >
            <SheetHeader className="shrink-0 border-b pr-16">
              <SheetTitle className="flex items-center gap-2">
                <Image alt="" height={21} src="/trulander-logo.png" unoptimized width={21} />
                All apps
              </SheetTitle>
              <SheetDescription>Open a Palmstead workspace.</SheetDescription>
            </SheetHeader>
            <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {groups.map(
                (group) =>
                  group.items.length > 0 && (
                    <section aria-labelledby={`phone-menu-${group.id}`} className="pb-3" key={group.id}>
                      <h2
                        className="px-2 pt-1 pb-1 font-semibold text-muted-foreground text-xs"
                        id={`phone-menu-${group.id}`}
                      >
                        {group.label ?? "Other"}
                      </h2>
                      <ul>
                        {group.items.map((item) => (
                          <li key={item.id}>
                            <SheetClose asChild>
                              <Link
                                aria-current={pathname === item.url ? "page" : undefined}
                                className="flex min-h-11 items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:font-semibold aria-[current=page]:text-primary"
                                href={item.url}
                                prefetch={shellPrefetch(item.url, !item.newTab && !item.disabled)}
                                rel={item.newTab ? "noreferrer" : undefined}
                                target={item.newTab ? "_blank" : undefined}
                              >
                                {item.icon && <item.icon aria-hidden="true" className="size-4 shrink-0" />}
                                {item.title}
                              </Link>
                            </SheetClose>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ),
              )}
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </nav>
  );
}
