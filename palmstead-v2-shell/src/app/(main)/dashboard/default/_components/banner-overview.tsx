"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, MapPinned } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { useBanners } from "@/webnext/features/banners/hooks/useBanners";
import { BANNER_STATUS, ensureLeafletLoaded, validBannerCoordinates, type LeafletMapInstance } from "@/webnext/features/banners/lib/bannerLogic";
import type { Banner } from "@/webnext/types/domain";
import { useSessionStore } from "@/webnext/auth/useSessionStore";

import styles from "./home-banner-footprint.module.css";

type Filter = "all" | "attention" | "placed";

const previewEnabled = (process.env.NEXT_PUBLIC_PALMSTEAD_HOME_BANNER_FOOTPRINT ?? "1") === "1";
const desktopQuery = "(width >= 64rem)";

function subscribeToDesktop(notify: () => void) {
  if (!previewEnabled) return () => {};
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}

function desktopPreview() { return previewEnabled && window.matchMedia(desktopQuery).matches; }
function noServerPreview() { return false; }

function matchesFilter(banner: Banner, filter: Filter): boolean {
  if (filter === "attention") return banner.status === "needs_maintenance" || banner.status === "being_replaced";
  if (filter === "placed") return banner.status === "placed";
  return true;
}

function MiniMap({ banners, filter, enhanced }: { banners: Banner[]; filter: Filter; enhanced: boolean }) {
  const container = useRef<HTMLElement>(null);
  const map = useRef<LeafletMapInstance | null>(null);
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const plotted = useMemo(() => banners.filter((banner) => matchesFilter(banner, filter) && validBannerCoordinates(banner.lat, banner.lng)), [banners, filter]);

  useEffect(() => {
    let disposed = false;
    if (!plotted.length) return;
    ensureLeafletLoaded().then(() => {
      if (disposed || !container.current || !window.L) return;
      const leaflet = window.L;
      // This preview is re-created by status filters. Disable Leaflet's zoom
      // transition so its callback cannot run after React removes the map.
      const instance = leaflet.map(container.current, { zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false }).setView([plotted[0].lat!, plotted[0].lng!], 11);
      map.current = instance;
      leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap contributors",
        maxZoom: 19,
      }).addTo(instance);
      for (const banner of plotted) {
        leaflet.circleMarker([banner.lat!, banner.lng!], {
          radius: banner.status === "needs_maintenance" || banner.status === "being_replaced" ? 8 : 6,
          color: "#fff",
          weight: 2,
          fillColor: BANNER_STATUS[banner.status].color,
          fillOpacity: 0.95,
        }).addTo(instance).on("click", () => router.push(`/dashboard/banners/${banner.id}`));
      }
      if (plotted.length > 1) {
        instance.fitBounds(leaflet.latLngBounds(plotted.map((banner) => [banner.lat!, banner.lng!] as [number, number])), { padding: [28, 28], animate: false });
      }
    }).catch(() => { if (!disposed) setError("Map tiles are unavailable. Open Banner Tracker to view the records."); });
    return () => { disposed = true; map.current?.remove(); map.current = null; };
  }, [plotted, router]);

  if (!plotted.length) return <div className="flex h-56 items-center justify-center rounded-lg border border-dashed bg-muted/30 p-6 text-center text-sm text-muted-foreground sm:h-60">No mapped banners match this view.</div>;
  return <div className={`relative h-56 overflow-hidden rounded-lg border bg-muted/30 sm:h-60 ${enhanced ? styles.map : ""}`}>
    <section ref={container} className="absolute inset-0" aria-label={enhanced
      ? `Map of ${plotted.length} loaded banner locations. The banner location list has equivalent links.`
      : `Map of ${plotted.length} banner locations. Use the full tracker link for the accessible register.`} />
    {error && <p role="alert" className="absolute inset-x-3 top-3 rounded-md bg-card p-3 text-sm text-destructive shadow-sm">{enhanced ? "Map preview unavailable. Use the banner location list." : error}</p>}
  </div>;
}

export function BannerOverview() {
  const banners = useBanners();
  const isActiveStaff = useSessionStore((state) => state.profile?.active === true && (state.profile.role === "agent" || state.profile.role === "manager"));
  const enhanced = useSyncExternalStore(subscribeToDesktop, desktopPreview, noServerPreview);
  const [filter, setFilter] = useState<Filter>("all");
  const all = banners.data ?? [];
  const attention = all.filter((banner) => matchesFilter(banner, "attention")).length;
  const withLocation = all.filter((banner) => validBannerCoordinates(banner.lat, banner.lng)).length;
  const dataReady = isActiveStaff && banners.isSuccess;
  const results = enhanced && dataReady ? all.filter((banner) => matchesFilter(banner, filter)) : [];

  return <Card className={`h-full min-w-0 ${enhanced ? styles.footprint : ""}`}>
    <CardHeader>
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          {enhanced ? <h2 className={styles.title}><MapPinned size={16} strokeWidth={1.75} aria-hidden="true" /> Banner Footprint</h2>
            : <CardTitle className="flex items-center gap-2"><MapPinned className="size-4 text-primary" aria-hidden="true" /> Banner footprint</CardTitle>}
          <CardDescription>{enhanced ? "Find banner locations and review their condition." : "Live locations and condition across the network"}</CardDescription>
        </div>
        <Button asChild size="sm" variant="ghost"><Link href="/dashboard/banners?tab=map" aria-label="Open the full banner map"><ArrowUpRight aria-hidden="true" /></Link></Button>
      </div>
    </CardHeader>
    <CardContent className="grid gap-3">
      {enhanced ? dataReady && <dl aria-label="Summary of loaded records" className={styles.summary}>
        <div><dt>Loaded</dt><dd>{all.length}</dd></div>
        <div><dt>With coordinates</dt><dd>{withLocation}</dd></div>
        <div><dt>Need attention</dt><dd>{attention}</dd></div>
      </dl> : <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-muted/50 p-2"><p className="text-lg font-semibold tabular-nums">{banners.isLoading ? "…" : all.length}</p><p className="text-xs text-muted-foreground">Tracked</p></div>
        <div className="rounded-lg bg-muted/50 p-2"><p className="text-lg font-semibold tabular-nums">{banners.isLoading ? "…" : withLocation}</p><p className="text-xs text-muted-foreground">On map</p></div>
        <div className="rounded-lg bg-muted/50 p-2"><p className="text-lg font-semibold tabular-nums">{banners.isLoading ? "…" : attention}</p><p className="text-xs text-muted-foreground">Attention</p></div>
      </div>}
      <fieldset className={`flex min-w-0 flex-wrap gap-1 border-0 p-0 ${enhanced ? styles.filters : ""}`}><legend className="sr-only">{enhanced ? "Filter banner locations" : "Filter banner map"}</legend>
        {([ ["all", "All"], ["attention", "Attention"], ["placed", "Placed"] ] as const).map(([value, label]) => <Button key={value} type="button" size="sm" variant={filter === value ? "secondary" : "ghost"} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</Button>)}
      </fieldset>
      {(banners.isLoading || (enhanced && !isActiveStaff && !banners.isError)) &&
        <div className="flex h-56 items-center justify-center rounded-lg bg-muted/30 text-sm text-muted-foreground sm:h-60">Loading map…</div>}
      {banners.isError && <p role="alert" className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive">Banner locations could not load.</p>}
      <div className={enhanced && dataReady ? styles.preview : "contents"}>
        {(enhanced ? dataReady : banners.data) && <MiniMap banners={all} filter={filter} enhanced={enhanced} />}
        {enhanced && dataReady && <section aria-label="Banner location list" className={styles.register}>
          <h3>Banner locations</h3>
          {results.length ? <ul role="list">
            {results.map((banner) => <li key={banner.id}>
              <Link href={`/dashboard/banners/${encodeURIComponent(banner.id)}`} prefetch={false}>
                <span className={styles.recordName}>{banner.name}</span>
                <span>{banner.area || "Area not recorded"} · {BANNER_STATUS[banner.status]?.label ?? "Status not recorded"}</span>
                {!validBannerCoordinates(banner.lat, banner.lng) && <span>No map coordinates</span>}
                <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </Link>
            </li>)}
          </ul> : <p role="status">{all.length ? "No loaded banners match this filter." : "No banner records were returned."}</p>}
        </section>}
      </div>
    </CardContent>
    <CardFooter className="mt-auto"><Link href="/dashboard/banners?tab=map" className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline">Plan a route or inspect a banner <ArrowUpRight className="size-4" aria-hidden="true" /></Link></CardFooter>
  </Card>;
}
