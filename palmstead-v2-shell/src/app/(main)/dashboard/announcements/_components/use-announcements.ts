"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { NEWS_VIDEO_BUCKET } from "@/lib/company-news-video";
import { useAuthStore } from "@/stores/auth/auth-store";
import type { CompanyNewsImage } from "@/lib/company-news-image";
import { requireSupabase } from "@/lib/supabase.client";

// Real Announcements (OSS item 2, B.2). V1 logic is the primary spec here
// (the one module where it is, per the blueprint) -- preserved: per-user
// dismiss (now server-side via announcement_reads, replacing V1's
// localStorage-only pep_dismissed_announce, which never synced across
// devices), Management-only authoring, a bell/badge unread count. Added
// from the real OSS repo (lib/announcement-categories.ts, fetched and
// confirmed, not invented): a real category field and a real archive/
// browse view, since V1 only ever surfaced a dismiss-once bubble with no
// way to look back at past announcements.
export const ANNOUNCEMENT_CATEGORIES = [
  { value: "general", label: "General Notice" },
  { value: "ooo", label: "Out of Office" },
  { value: "event", label: "Event / Meeting" },
  { value: "closure", label: "Office Closure" },
  { value: "celebrate", label: "Celebration" },
  { value: "newjoiner", label: "New Joiner" },
  { value: "policy", label: "Policy Update" },
  { value: "urgent", label: "Urgent Notice" },
  { value: "meeting", label: "Going to Meeting" },
  { value: "it", label: "IT / Systems" },
] as const;

export type AnnouncementCategory = (typeof ANNOUNCEMENT_CATEGORIES)[number]["value"];
export type AnnouncementAudience = "staff" | "all" | "management";

export interface Announcement {
  id: string;
  title: string;
  body: string;
  category: string;
  imageB64: string | null;
  hasPrivateImage: boolean;
  hasVideo: boolean;
  active: boolean;
  createdBy: string;
  createdAt: string;
  publishAt: string;
  audience: AnnouncementAudience;
  expiresAt: string | null;
  isRead: boolean;
  readCount: number;
}

async function fetchAnnouncements(staffKey: string | undefined): Promise<Announcement[]> {
  const sb = requireSupabase();
  const [annRes, readsRes] = await Promise.all([
    sb.from("announcements").select("id,title,body,category,image_b64,company_news_image_attached,company_news_video_attached,active,created_by,created_at,publish_at,audience,expires_at").order("publish_at", { ascending: false }),
    sb.from("announcement_reads").select("announcement_id,staff_key"),
  ]);
  if (annRes.error) throw annRes.error;
  if (readsRes.error) throw readsRes.error;

  const reads = (readsRes.data ?? []) as { announcement_id: string; staff_key: string }[];
  const readCountByAnn = new Map<string, number>();
  const myReads = new Set<string>();
  for (const r of reads) {
    readCountByAnn.set(r.announcement_id, (readCountByAnn.get(r.announcement_id) ?? 0) + 1);
    if (r.staff_key === staffKey) myReads.add(r.announcement_id);
  }

  type Raw = {
    id: string;
    title: string;
    body: string;
    category: string;
    image_b64: string | null;
    company_news_image_attached: boolean;
    company_news_video_attached: boolean;
    active: boolean;
    created_by: string;
    created_at: string;
    publish_at: string;
    audience: AnnouncementAudience;
    expires_at: string | null;
  };
  return ((annRes.data ?? []) as Raw[]).map((a) => ({
      id: a.id,
      title: a.title,
      body: a.body,
      category: a.category,
      imageB64: a.image_b64,
      hasPrivateImage: a.company_news_image_attached===true,
      hasVideo: a.company_news_video_attached===true,
      active: a.active,
      createdBy: a.created_by,
      createdAt: a.created_at,
      publishAt: a.publish_at,
      audience: a.audience,
      expiresAt: a.expires_at,
      isRead: myReads.has(a.id),
      readCount: readCountByAnn.get(a.id) ?? 0,
    }));
}

export function useAnnouncements(staffKey: string | undefined) {
  return useQuery({ queryKey: ["announcements", staffKey], queryFn: () => fetchAnnouncements(staffKey), enabled: Boolean(staffKey) });
}

export function useMarkAnnouncementRead(staffKey: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (announcementId: string) => {
      if (!staffKey) return;
      const sb = requireSupabase();
      const { error } = await sb.from("announcement_reads").upsert({ announcement_id: announcementId, staff_key: staffKey }, { onConflict: "announcement_id,staff_key" });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["announcements", staffKey] }),
  });
}

export function useCreateAnnouncement(staffKey: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { requestId: string; title: string; body: string; category: AnnouncementCategory; audience: AnnouncementAudience; publishAt: string; expiresAt: string | null; featureOnHome: boolean; homeSummary: string | null; artwork?: CompanyNewsImage; video?: {file: File; objectId: string; transcript: string} }) => {
      const sb = requireSupabase();
      if(data.video){
        const profile=useAuthStore.getState().profile;
        const {data:auth,error:authError}=await sb.auth.getUser();
        if(authError||!profile?.active||profile.role!=="manager"||profile.key!==staffKey||useAuthStore.getState().profile?.key!==staffKey||!auth.user?.id)throw Error("Sign in again to publish video");
        const object=auth.user.id+"/"+data.video.objectId+".mp4";
        const upload=await sb.storage.from(NEWS_VIDEO_BUCKET).upload(object,data.video.file,{contentType:"video/mp4",upsert:false,cacheControl:"0"});
        const code=upload.error && "statusCode" in upload.error ? String(upload.error.statusCode) : "";
        if(upload.error&&code!=="409")throw upload.error;
        if(useAuthStore.getState().profile?.key!==staffKey)throw Error("Sign-in changed");
        const {error}=await sb.rpc("publish_company_news_video",{
          p_title:data.title,p_body:data.body,p_category:data.category,p_audience:data.audience,
          p_publish_at:data.publishAt,p_expires_at:data.expiresAt,p_feature:data.featureOnHome,
          p_summary:data.homeSummary,p_object:object,p_transcript:data.video.transcript,
          p_alt:data.artwork?.alt??null,p_full:data.artwork?.full??null,p_thumb:data.artwork?.thumbnail??null,
        });
        if(error)throw error;
        return;
      }
      const profile = useAuthStore.getState().profile;
      if (!profile?.active || profile.role !== "manager" || profile.key !== staffKey) throw Error("Sign-in changed");
      const { error } = await sb.rpc("publish_company_news", {
        p_request_id: data.requestId,
        p_title: data.title, p_body: data.body, p_category: data.category, p_audience: data.audience,
        p_publish_at: data.publishAt, p_expires_at: data.expiresAt, p_feature: data.featureOnHome,
        p_summary: data.homeSummary, p_alt: data.artwork?.alt ?? null,
        p_full: data.artwork?.full ?? null, p_thumb: data.artwork?.thumbnail ?? null,
      });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["announcements"] }),
  });
}

export function useRetractAnnouncement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const sb = requireSupabase();
      const { error } = await sb.from("announcements").update({ active: false }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["announcements"] }),
  });
}
