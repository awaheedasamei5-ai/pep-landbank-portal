"use client";

import {
  type ComponentProps,
  createContext,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { announceDashboardNavigation } from "@/lib/palmstead/route-feedback";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  applyPortalReturn,
  emptyPortalTrail,
  type PortalRole,
  type PortalTrail,
  portalHrefWithReturnTo,
  portalTitle,
  recordPortalVisit,
  resolvePortalReturn,
  safePortalHref,
} from "@/lib/palmstead/portal-navigation";
import { useAuthStore } from "@/stores/auth/auth-store";

type Navigation = {
  trail: PortalTrail;
  role: PortalRole;
  observe: (href: string) => void;
  back: (current: string, fallback?: string) => void;
};
const NavigationContext = createContext<Navigation | null>(null);

function RouteObserver() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const navigation = useContext(NavigationContext);
  const href = search ? `${pathname}?${search}` : pathname;
  const observe = navigation?.observe;
  useEffect(() => {
    // App Router's popstate listener can commit the new route before the
    // portal's own listener runs. Observe after both listeners, otherwise
    // browser Back looks like a new visit and the mobile scroll is lost.
    const queued = window.setTimeout(() => observe?.(href), 0);
    return () => window.clearTimeout(queued);
  }, [href, observe]);
  return null;
}

// The phone pilot puts its dock in a separate layout row. Use its scroll
// region only when actually scrollable; desktop and editor routes retain
// document scrolling and existing native history behavior.
function getMobileScrollRegion() {
  const region = document.querySelector<HTMLElement>("[data-mobile-portal-scroll]");
  return region && getComputedStyle(region).getPropertyValue("--mobile-portal-scroll-active").trim() === "on" ? region : null;
}

function NavigationSession({ children, role }: { children: ReactNode; role: PortalRole }) {
  const router = useRouter();
  const [trail, setTrail] = useState(emptyPortalTrail);
  const popped = useRef<string | null>(null);
  const current = useRef<string | null>(null);
  const positions = useRef(new Map<string, number>());
  const restore = useRef<{ href: string; top: number } | null>(null);
  const cancelRestore = useRef<(() => void) | null>(null);
  const currentPath = useRef<string | null>(null);

  useEffect(() => {
    const pop = () => {
      popped.current = safePortalHref(`${window.location.pathname}${window.location.search}`, role);
    };
    const region = document.querySelector<HTMLElement>("[data-mobile-portal-scroll]");
    const savePosition = (top: number) => {
      const href = current.current;
      // Layout changes may emit a scroll event before the URL observer
      // sees the next route. Never store that new offset for the old page.
      if (href && window.location.pathname === currentPath.current) positions.current.set(href, top);
    };
    const scrollWindow = () => {
      if (!getMobileScrollRegion()) savePosition(window.scrollY);
    };
    const scrollRegion = () => {
      if (region && getMobileScrollRegion() === region) savePosition(region.scrollTop);
    };
    window.addEventListener("popstate", pop);
    window.addEventListener("scroll", scrollWindow, { passive: true });
    region?.addEventListener("scroll", scrollRegion, { passive: true });
    return () => {
      window.removeEventListener("popstate", pop);
      window.removeEventListener("scroll", scrollWindow);
      region?.removeEventListener("scroll", scrollRegion);
      cancelRestore.current?.();
    };
  }, [role]);

  const observe = useCallback(
    (raw: string) => {
      const href = safePortalHref(raw, role);
      if (!href) return;
      const kind = popped.current === href ? "pop" : "visit";
      popped.current = null;
      current.current = href;
      setTrail((previous) => recordPortalVisit(previous, raw, kind, role));
      while (positions.current.size > 80) {
        const first = positions.current.keys().next().value;
        if (first !== undefined) positions.current.delete(first);
      }
      cancelRestore.current?.();
      const region = getMobileScrollRegion();
      const path = href.split("?")[0];
      const routeChanged = currentPath.current !== path;
      currentPath.current = path;
      const target = restore.current ?? (region && kind === "pop" ? { href, top: positions.current.get(href) ?? 0 } : null);
      restore.current = null;
      if (target?.href !== href) {
        if (routeChanged) region?.scrollTo({ top: 0, behavior: "instant" });
        return;
      }
      let timer: ReturnType<typeof setTimeout>;
      let attempts = 0;
      const cancel = () => {
        clearTimeout(timer);
        window.removeEventListener("wheel", cancel);
        window.removeEventListener("touchstart", cancel);
        window.removeEventListener("keydown", cancel);
      };
      const attempt = () => {
        const scroller = getMobileScrollRegion();
        const available = scroller
          ? scroller.scrollHeight - scroller.clientHeight
          : document.documentElement.scrollHeight - window.innerHeight;
        if (available >= target.top || ++attempts >= 20) {
          (scroller ?? window).scrollTo({ top: target.top, behavior: "instant" });
          cancel();
        } else timer = setTimeout(attempt, 100);
      };
      window.addEventListener("wheel", cancel, { passive: true });
      window.addEventListener("touchstart", cancel, { passive: true });
      window.addEventListener("keydown", cancel);
      cancelRestore.current = cancel;
      timer = setTimeout(attempt, 0);
    },
    [role],
  );

  const back = useCallback(
    (raw: string, fallback?: string) => {
      const target = resolvePortalReturn(raw, trail, fallback, role);
      setTrail((previous) => applyPortalReturn(previous, target));
      restore.current = { href: target.href, top: positions.current.get(target.href) ?? 0 };
      announceDashboardNavigation(target.href);
      router.push(target.href, { scroll: false });
    },
    [role, router, trail],
  );
  const value = useMemo(() => ({ trail, role, observe, back }), [trail, role, observe, back]);
  return (
    <NavigationContext.Provider value={value}>
      <Suspense fallback={null}>
        <RouteObserver />
      </Suspense>
      {children}
    </NavigationContext.Provider>
  );
}

/** Outside PageTransition; remount on identity/role changes so no other staff trail survives. */
export function PortalNavigationProvider({ children }: { children: ReactNode }) {
  const profile = useAuthStore((state) => state.profile);
  return (
    <NavigationSession
      key={`${profile?.key ?? "signed-out"}:${profile?.role ?? "agent"}`}
      role={profile?.role === "manager" ? "manager" : "agent"}
    >
      {children}
    </NavigationSession>
  );
}

export function usePortalNavigation() {
  return useContext(NavigationContext);
}

/** Drill-through links retain a validated source view even after reload/new-tab. */
export function PortalForwardLink({ href, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const navigation = usePortalNavigation();
  const from = search ? `${pathname}?${search}` : pathname;
  return <Link {...props} href={portalHrefWithReturnTo(href, from, navigation?.role)} />;
}

export function PortalBackLink({ fallback, className, skipSamePath = false }: { fallback?: string; className?: string; skipSamePath?: boolean }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const navigation = usePortalNavigation();
  const href = search ? `${pathname}?${search}` : pathname;
  const target = resolvePortalReturn(href, navigation?.trail ?? emptyPortalTrail(), fallback, navigation?.role);
  const samePath = skipSamePath && target.href.split("?")[0] === pathname;
  const targetHref = samePath ? (safePortalHref(fallback ?? "/dashboard/default", navigation?.role) ?? "/dashboard/default") : target.href;
  return (
    <Button variant="ghost" size="sm" className={className} asChild>
      <Link
        href={targetHref}
        onNavigate={(event) => {
          if (!navigation || samePath) return;
          event.preventDefault();
          navigation.back(href, fallback);
        }}
      >
        <ArrowLeft aria-hidden="true" data-icon="inline-start" />
        Back to {portalTitle(targetHref)}
      </Link>
    </Button>
  );
}

/** Validated meaningful tabs use push; other filter values remain on the current URL. */
export function usePortalTab<const T extends readonly string[]>(key: "tab" | "view", values: T, initial: T[number]) {
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const selected = params.get(key);
  const value = selected && values.includes(selected) ? (selected as T[number]) : initial;
  const select = (next: string) => {
    if (!values.includes(next) || next === value) return;
    const query = new URLSearchParams(params.toString());
    query.delete("returnTo");
    query.set(key, next);
    const href = `${pathname}?${query.toString()}`;
    announceDashboardNavigation(href);
    router.push(href, { scroll: false });
  };
  return [value, select] as const;
}

