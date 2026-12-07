"use client";

import { useQuery } from "@tanstack/react-query";
import { completeHomeRows } from "@/lib/palmstead/home-reporting-period";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useSessionStore } from "@/webnext/auth/useSessionStore";
import { getDataSource } from "@/webnext/data/source";
import type { Banner } from "@/webnext/types/domain";

export type FootprintRow = Pick<Banner, "id" | "name" | "area" | "status" | "lat" | "lng">;

export function useHomeBannerFootprint() {
  const actor = useAuthStore((s) => s.profile);
  const demo = useSessionStore((s) => s.demoMode);

  return useQuery({
    queryKey: ["banners", "home-footprint", actor?.key, actor?.role, demo],
    enabled: Boolean(actor?.key),
    queryFn: async ({ signal }): Promise<FootprintRow[]> => {
      if (demo) {
        const rows = await getDataSource(true).banners.list();
        signal.throwIfAborted();
        return rows.map(({ id, name, area, status, lat, lng }) => ({ id, name, area, status, lat, lng }));
      }
      // Home displays no media or notes. Select only the visible fields under
      // the same Banner Tracker policies; reject an incomplete read.
      const result = await requireSupabase().from("banners")
        .select("id,name,area,status,lat,lng", { count: "exact" })
        .order("updated_at", { ascending: false }).order("id").abortSignal(signal);
      return completeHomeRows<FootprintRow>(result);
    },
  });
}
