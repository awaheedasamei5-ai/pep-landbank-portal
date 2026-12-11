"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { isoDateOnly } from "@/lib/palmstead/format";
import { requireSupabase } from "@/lib/supabase.client";

// Real Notice Board (OSS item 2, B.3). Schema field-for-field from the
// real source repo's own migration 023. Moderation deliberately deviates
// from the repo's open-delete-by-anyone model: the user decided
// (2026-10-09) that removing someone else's post files a report to
// Management instead of deleting it outright -- see
// docs/plans/02-general-staff-portal-plan.md.
export const NOTICE_COLOURS = ["amber", "emerald", "sky", "rose", "violet", "slate"] as const;
export type NoticeColour = (typeof NOTICE_COLOURS)[number];

export interface NoticePost {
  id: string;
  content: string;
  linkUrl: string | null;
  linkLabel: string | null;
  colour: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string | null;
}

async function fetchPosts(): Promise<NoticePost[]> {
  const sb = requireSupabase();
  const todayIso = isoDateOnly(new Date());
  const postsRes = await sb.from("notice_board_posts")
    .select("id,content,link_url,link_label,colour,created_by,created_at,expires_at")
    .order("created_at", { ascending: false });
  if (postsRes.error) throw postsRes.error;
  if (!Array.isArray(postsRes.data)) throw new Error("Could not verify the news feed.");

  type Raw = { id: string; content: string; link_url: string | null; link_label: string | null; colour: string; created_by: string; created_at: string; expires_at: string | null };
  return ((postsRes.data ?? []) as Raw[])
    .filter((p) => !p.expires_at || p.expires_at.slice(0, 10) >= todayIso)
    .map((p) => ({
      id: p.id,
      content: p.content,
      linkUrl: p.link_url,
      linkLabel: p.link_label,
      colour: p.colour,
      createdBy: p.created_by,
      createdAt: p.created_at,
      expiresAt: p.expires_at,
    }));
}

export function useNoticeBoard() {
  return useQuery({ queryKey: ["noticeBoard"], queryFn: fetchPosts });
}

export function useNoticeModeration(managerKey: string | undefined) {
  return useQuery({
    queryKey: ["noticeBoardModeration", managerKey],
    enabled: !!managerKey,
    queryFn: async () => {
      if (!managerKey) throw new Error("Management access required.");
      const sb = requireSupabase();
      const { data: identity, error: identityError } = await sb.auth.getUser();
      if (identityError || !identity.user) throw new Error("Management access required.");
      const { data: staff, error: staffError } = await sb.from("profiles").select("agent_key,role,active")
        .eq("id", identity.user.id).maybeSingle();
      if (staffError || staff?.active !== true || staff.role !== "manager" || staff.agent_key !== managerKey) {
        throw new Error("Management access required.");
      }
      const result = await sb.from("notice_board_reports").select("post_id", { count: "exact" });
      if (result.error) throw result.error;
      if (!Array.isArray(result.data) || result.count !== result.data.length) throw new Error("Incomplete moderation summary.");

      const counts = new Map<string, number>();
      for (const row of result.data) {
        if (typeof row.post_id !== "string" || !row.post_id) throw new Error("Invalid moderation summary.");
        counts.set(row.post_id, (counts.get(row.post_id) ?? 0) + 1);
      }
      return counts;
    },
  });
}

export function useCreateNoticePost(createdBy: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { content: string; linkUrl: string | null; linkLabel: string | null; colour: NoticeColour }) => {
      const sb = requireSupabase();
      const { error } = await sb.from("notice_board_posts").insert({
        content: data.content,
        link_url: data.linkUrl,
        link_label: data.linkLabel,
        colour: data.colour,
        created_by: createdBy,
      });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["noticeBoard"] }),
  });
}

export function useDeleteNoticePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const sb = requireSupabase();
      const { error } = await sb.from("notice_board_posts").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ["noticeBoard"] }),
      qc.invalidateQueries({ queryKey: ["noticeBoardModeration"] }),
    ]),
  });
}

export function useReportNoticePost(reportedBy: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ postId, reason }: { postId: string; reason: string }) => {
      const sb = requireSupabase();
      const { error } = await sb.from("notice_board_reports").insert({ post_id: postId, reported_by: reportedBy, reason: reason || null });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["noticeBoardModeration"] }),
  });
}
