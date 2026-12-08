"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { requireSupabase } from "@/lib/supabase.client";

// Real Team Feedback (OSS item 2, B.6 gap-check): confirmed before
// building anything that feedback/feedback_comments already existed as
// a real dormant schema replica of V1's own table (identical shape),
// unwired to any frontend -- same pattern as B.2 Announcements. Ports
// V1's real logic (apiInsertFeedback, FEEDBACK_CATEGORIES, the real
// feedback_comments thread), not the source repo's separate `feedback`
// table (migration 001), per the blueprint's own "don't build a
// duplicate feedback mechanism" instruction.
export const FEEDBACK_CATEGORIES = ["Bug", "Suggestion", "Feature Request", "Other"] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export interface FeedbackItem {
  id: string;
  authorKey: string;
  authorName: string;
  body: string;
  category: string;
  createdAt: string;
}

export interface FeedbackComment {
  id: string;
  authorKey: string;
  authorName: string;
  body: string;
  createdAt: string;
}

async function fetchFeedback(): Promise<FeedbackItem[]> {
  const sb = requireSupabase();
  const { data, error } = await sb.from("feedback")
    .select("id,author_key,author_name,body,category,created_at")
    .order("created_at", { ascending: false });
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("Could not verify the topics.");

  return data.map((f) => ({
    id: f.id,
    authorKey: f.author_key,
    authorName: f.author_name,
    body: f.body,
    category: f.category,
    createdAt: f.created_at,
  }));
}

export function useTeamFeedback() {
  return useQuery({ queryKey: ["teamFeedback"], queryFn: fetchFeedback });
}

export function useCreateFeedback(authorKey: string | undefined, authorName: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { body: string; category: FeedbackCategory }) => {
      const sb = requireSupabase();
      const { error } = await sb.from("feedback").insert({ body: data.body, category: data.category, author_key: authorKey, author_name: authorName });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["teamFeedback"] }),
  });
}

async function fetchComments(feedbackId: string): Promise<{ comments: FeedbackComment[]; total: number }> {
  const sb = requireSupabase();
  const { data, error, count } = await sb.from("feedback_comments")
    .select("id,author_key,author_name,body,created_at", { count: "exact" })
    .eq("feedback_id", feedbackId).order("created_at").order("id");
  if (error) throw error;
  if (!Array.isArray(data) || count === null || !Number.isSafeInteger(count)
    || count < data.length || (count > 0 && data.length === 0)) {
    throw new Error("Could not verify the replies.");
  }
  return {
    total: count,
    comments: data.map((c) => ({ id: c.id, authorKey: c.author_key, authorName: c.author_name, body: c.body, createdAt: c.created_at })),
  };
}

export function useFeedbackComments(feedbackId: string, open: boolean) {
  return useQuery({ queryKey: ["feedbackComments", feedbackId], queryFn: () => fetchComments(feedbackId), enabled: open });
}

export function usePostFeedbackComment(feedbackId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ body, authorKey, authorName }: { body: string; authorKey: string; authorName: string }) => {
      const sb = requireSupabase();
      const { error } = await sb.from("feedback_comments").insert({ feedback_id: feedbackId, author_key: authorKey, author_name: authorName, body });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["feedbackComments", feedbackId] });
    },
  });
}
