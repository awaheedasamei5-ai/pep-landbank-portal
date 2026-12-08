"use client";

import { type FormEvent, useId, useRef, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { MessageCircle, MessagesSquare, Plus } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/page-header";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { SubmitButton } from "@/components/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { useAuthStore } from "@/stores/auth/auth-store";
import {
  FEEDBACK_CATEGORIES,
  type FeedbackCategory,
  type FeedbackItem,
  useCreateFeedback,
  useFeedbackComments,
  usePostFeedbackComment,
  useTeamFeedback,
} from "./use-team-feedback";

// Real Team Feedback (OSS item 2, B.6) -- staff-to-management feedback,
// distinct from both client feedback and the new HR Complaints (B.5).
// Real V1 port: FEEDBACK_CATEGORIES, the comment-thread pattern.
const CATEGORY_VARIANT: Record<string, "outline" | "default" | "destructive"> = {
  Bug: "destructive",
  Suggestion: "default",
  "Feature Request": "default",
  Other: "outline",
};

const AUDIENCE = "Visible to signed-in users. Do not post private or personal matters here.";

function CommentThread({ feedbackId, open, regionId }: { feedbackId: string; open: boolean; regionId: string }) {
  const profile = useAuthStore((s) => s.profile);
  const replies = useFeedbackComments(feedbackId, open);
  const postComment = usePostFeedbackComment(feedbackId);
  const [body, setBody] = useState("");
  const [failed, setFailed] = useState(false);
  const submitting = useRef(false);
  const audienceId = useId();
  const comments = replies.data?.comments;
  const total = replies.data?.total;
  const pending = postComment.isPending;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!open || !body.trim() || !profile?.active || !profile.key || submitting.current) return;
    submitting.current = true;
    setFailed(false);
    try {
      await postComment.mutateAsync({ body: body.trim(), authorKey: profile.key, authorName: profile.name });
      setBody("");
    } catch {
      setFailed(true);
    } finally {
      submitting.current = false;
    }
  }

  return (
    <section id={regionId} hidden={!open} aria-label="Replies">
      {open && <div className="mt-3 grid gap-2 border-t pt-3">
        {replies.isLoading && <><p className="sr-only" role="status">Loading replies…</p><Skeleton className="h-8 w-full" /></>}
        {replies.isError && (
          <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
            <span>{comments ? "Couldn’t refresh replies. Showing the last loaded replies." : "Couldn’t load replies."}</span>
            <Button type="button" size="sm" variant="outline" disabled={replies.isFetching} onClick={() => { void replies.refetch(); }}>Retry replies</Button>
          </div>
        )}
        {replies.isSuccess && total === 0 && <p className="text-sm text-muted-foreground">No replies yet.</p>}
        {replies.isSuccess && comments && total !== undefined && total > comments.length && (
          <p className="text-sm text-muted-foreground">Showing {comments.length} of {total} replies.</p>
        )}
        {comments?.map((c) => (
          <div key={c.id} className="min-w-0 break-words text-sm">
            <span className="font-medium">{c.authorName}</span>{" "}
            <span className="text-muted-foreground text-xs">{formatDistanceToNow(new Date(c.createdAt), { addSuffix: true })}</span>
            <p className="whitespace-pre-wrap text-muted-foreground">{c.body}</p>
          </div>
        ))}
        {profile?.active && <form onSubmit={submit} className="grid gap-2">
          <p id={audienceId} className="text-sm text-muted-foreground">{AUDIENCE}</p>
          <div className="flex flex-wrap gap-2">
            <Input aria-label="Your reply" aria-describedby={audienceId} placeholder="Write a reply…" value={body}
              onChange={(event) => setBody(event.target.value)} readOnly={pending} className="min-h-11 min-w-0 flex-1 basis-36" />
            <Button type="submit" variant="outline" disabled={pending || !body.trim()} className="min-h-11">Reply to team</Button>
          </div>
          {failed && <p role="alert" className="text-sm">Reply not confirmed. Your draft is still here. Check the thread before retrying.</p>}
        </form>}
      </div>}
    </section>
  );
}

function FeedbackCard({ item }: { item: FeedbackItem }) {
  const [showComments, setShowComments] = useState(false);
  const [openedBefore, setOpenedBefore] = useState(false);
  const threadId = useId();

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={CATEGORY_VARIANT[item.category] ?? "outline"}>{item.category}</Badge>
          <CardDescription>
            {item.authorName} · {formatDistanceToNow(new Date(item.createdAt), { addSuffix: true })}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <p className="whitespace-pre-wrap break-words text-sm">{item.body}</p>
        <Button type="button" variant="ghost" aria-expanded={showComments} aria-controls={threadId}
          className="mt-1 min-h-11" onClick={() => { setOpenedBefore(true); setShowComments(!showComments); }}>
          <MessageCircle aria-hidden="true" className="size-4" />
          {showComments ? "Hide replies" : "View replies"}
        </Button>
        {openedBefore ? <CommentThread feedbackId={item.id} open={showComments} regionId={threadId} />
          : <section id={threadId} hidden />}
      </CardContent>
    </Card>
  );
}

function ComposeForm({ onDone }: { onDone: () => void }) {
  const profile = useAuthStore((s) => s.profile);
  const createFeedback = useCreateFeedback(profile?.key, profile?.name);
  const [body, setBody] = useState("");
  const [category, setCategory] = useState<FeedbackCategory>("Suggestion");

  const [failed, setFailed] = useState(false);
  const submitting = useRef(false);
  const audienceId = useId();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!body.trim() || !profile?.active || !profile.key || submitting.current) return;
    submitting.current = true;
    setFailed(false);
    try {
      await createFeedback.mutateAsync({ body: body.trim(), category });
      setBody("");
      setCategory("Suggestion");
      onDone();
    } catch {
      setFailed(true);
    } finally {
      submitting.current = false;
    }
  }

  return (
    <Card className="mb-4">
      <CardContent className="pt-6">
        <form onSubmit={submit} className="grid gap-3">
          <p id={audienceId} className="text-sm text-muted-foreground">{AUDIENCE}</p>
          <Textarea aria-label="Your discussion topic" aria-describedby={audienceId}
            placeholder="Share a suggestion or question with the team…" value={body}
            onChange={(event) => setBody(event.target.value)} readOnly={createFeedback.isPending} rows={4} />
          <div className="flex flex-wrap items-center gap-2">
            <Select disabled={createFeedback.isPending} value={category} onValueChange={(v) => setCategory(v as FeedbackCategory)}>
              <SelectTrigger aria-label="Topic category" className="min-h-11 w-44 max-w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FEEDBACK_CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <SubmitButton type="submit" loading={createFeedback.isPending} disabled={!body.trim()} className="ml-auto min-h-11">
              Post to team
            </SubmitButton>
          </div>
          {failed && <p role="alert" className="text-sm">Post not confirmed. Your draft is still here. Check the topics before retrying.</p>}
        </form>
      </CardContent>
    </Card>
  );
}

export function TeamFeedbackScreen() {
  const topics = useTeamFeedback();
  const { data, isLoading } = topics;
  const active = useAuthStore((s) => s.profile?.active === true);
  const composerId = useId();
  const [showForm, setShowForm] = useState(false);

  return (
    <div>
      <PageHeader
        title="Team Feedback"
        description="Shared ideas and questions. Topics and replies are visible to signed-in users."
        action={active && (
          <Button type="button" aria-expanded={showForm} aria-controls={composerId} onClick={() => setShowForm((v) => !v)}>
            <Plus />
            {showForm ? "Hide editor" : "Start a discussion"}
          </Button>
        )}
      />

      <div id={composerId} hidden={!showForm || !active}>
        {active && <ComposeForm onDone={() => setShowForm(false)} />}
      </div>

      {topics.isError && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm" role="alert">
          <span>{data?.length ? "Couldn’t refresh topics. Showing the last loaded topics." : "Couldn’t load topics."}</span>
          <Button type="button" variant="outline" disabled={topics.isFetching} onClick={() => { void topics.refetch(); }}>Retry topics</Button>
        </div>
      )}

      {isLoading && (
        <div className="grid gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      )}

      {topics.isSuccess && data?.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
            <MessagesSquare className="size-8" />
            <p>No topics yet.</p>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-3">
        {data?.map((item) => (
          <FeedbackCard key={item.id} item={item} />
        ))}
      </div>
    </div>
  );
}
