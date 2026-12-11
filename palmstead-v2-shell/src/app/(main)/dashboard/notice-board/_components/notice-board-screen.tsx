"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, ArrowUpRight, Flag, Link2, Newspaper, Plus, Search, Trash2, X } from "lucide-react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { SubmitButton } from "@/components/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAuthStore } from "@/stores/auth/auth-store";
import { filterNoticeFeed, formatNoticeDate, safeNoticeLink } from "./notice-board-feed";
import {
  NOTICE_COLOURS,
  type NoticeColour,
  type NoticePost,
  useCreateNoticePost,
  useDeleteNoticePost,
  useNoticeBoard,
  useNoticeModeration,
  useReportNoticePost,
} from "./use-notice-board";

const POST_TONES: Record<NoticeColour, string> = {
  amber: "bg-amber-500",
  emerald: "bg-emerald-500",
  sky: "bg-sky-500",
  rose: "bg-rose-500",
  violet: "bg-violet-500",
  slate: "bg-slate-500",
};

function postTone(value: string) {
  return NOTICE_COLOURS.includes(value as NoticeColour) ? POST_TONES[value as NoticeColour] : POST_TONES.slate;
}

function ReportDialog({ postId, reportedBy }: { postId: string; reportedBy: string }) {
  const reasonId = useId();
  const report = useReportNoticePost(reportedBy);
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (report.isPending) return;
    setError(false);
    try {
      await report.mutateAsync({ postId, reason: reason.trim() });
      setReason("");
      setOpen(false);
    } catch {
      setError(true);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => { setOpen(value); if (value) setError(false); }}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="size-11" type="button" aria-label="Report this post">
          <Flag className="size-4" aria-hidden="true" />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Report this post?</DialogTitle>
          <DialogDescription>Management will review the report. This does not remove the post.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={submit}>
          <label htmlFor={reasonId} className="text-sm font-medium">Reason (optional)</label>
          <Textarea id={reasonId} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
          {error && <p role="alert" className="text-sm text-destructive">The report wasn’t confirmed. Try again.</p>}
          <DialogFooter>
            <SubmitButton loading={report.isPending}>Send report</SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NoticeCard({
  post, myKey, isManager, latest, reportCount,
}: { post: NoticePost; myKey: string | undefined; isManager: boolean; latest: boolean; reportCount?: number }) {
  const deletePost = useDeleteNoticePost();
  const isMine = !!myKey && post.createdBy === myKey;
  const href = safeNoticeLink(post.linkUrl);
  const date = formatNoticeDate(post.createdAt);

  return (
    <article className="relative min-w-0 rounded-xl border bg-card px-4 py-3 text-card-foreground sm:px-5">
      <span aria-hidden="true" className={`pointer-events-none absolute inset-y-4 left-0 w-0.5 rounded-r ${postTone(post.colour)}`} />
      <header className="-mr-2 mb-1 flex min-h-11 items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {latest && <Badge variant="secondary">Latest</Badge>}
          {date && <time dateTime={post.createdAt}>{date}</time>}
          {isMine && <span>Your post</span>}
          {isManager && reportCount !== undefined && reportCount > 0 && (
            <Badge variant="destructive">
              <AlertTriangle aria-hidden="true" /> {reportCount} report{reportCount === 1 ? "" : "s"}
            </Badge>
          )}
        </div>
        {isMine || isManager ? (
          <ConfirmDialog
            trigger={
              <Button variant="ghost" size="icon-sm" className="size-11 shrink-0" type="button" aria-label="Delete this post">
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            }
            title="Delete this post?"
            description={isMine ? "This removes your own post." : "This removes the post for everyone."}
            confirmLabel="Delete"
            onConfirm={() => deletePost.mutateAsync(post.id)}
          />
        ) : myKey ? <ReportDialog postId={post.id} reportedBy={myKey} /> : null}
      </header>
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed [overflow-wrap:anywhere] sm:text-base">
        {post.content}
      </p>
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Link2 className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{post.linkLabel?.trim() || "Open attached link"}</span>
          <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : post.linkUrl && <p className="mt-2 text-xs text-muted-foreground">Attached link unavailable.</p>}
    </article>
  );
}

function ComposeForm({ createdBy, onDone }: { createdBy: string; onDone: () => void }) {
  const prefix = useId();
  const createPost = useCreateNoticePost(createdBy);
  const submitting = useRef(false);
  const [content, setContent] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkLabel, setLinkLabel] = useState("");
  const [colour, setColour] = useState<NoticeColour>("amber");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!content.trim() || submitting.current) return;
    const href = safeNoticeLink(linkUrl);
    if (linkUrl.trim() && !href) {
      setError("Enter a valid web link or a Palmstead path.");
      return;
    }
    submitting.current = true;
    setError("");
    try {
      await createPost.mutateAsync({ content: content.trim(), linkUrl: href, linkLabel: href ? linkLabel.trim() || null : null, colour });
      onDone();
    } catch {
      setError("The post wasn’t confirmed. Check the board before trying again.");
    } finally {
      submitting.current = false;
    }
  }

  return (
    <form onSubmit={submit} aria-label="Create a notice" className="grid gap-4 rounded-xl border bg-card p-4 sm:p-5">
      <div className="grid gap-2">
        <label htmlFor={`${prefix}-content`} className="text-sm font-semibold">Write a notice</label>
        <Textarea id={`${prefix}-content`} required value={content} onChange={(e) => setContent(e.target.value)} rows={4} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-2">
          <label htmlFor={`${prefix}-url`} className="text-sm font-medium">Link (optional)</label>
          <Input id={`${prefix}-url`} inputMode="url" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} />
        </div>
        <div className="grid gap-2">
          <label htmlFor={`${prefix}-label`} className="text-sm font-medium">Link label (optional)</label>
          <Input id={`${prefix}-label`} value={linkLabel} onChange={(e) => setLinkLabel(e.target.value)} />
        </div>
      </div>
      <fieldset>
        <legend className="text-xs font-medium text-muted-foreground">Accent</legend>
        <div className="flex flex-wrap gap-0.5 pt-1">
          {NOTICE_COLOURS.map((item) => (
            <label key={item} className="relative grid size-11 cursor-pointer place-items-center rounded-full">
              <input
                name={`${prefix}-tone`}
                type="radio"
                checked={colour === item}
                onChange={() => setColour(item)}
                className="peer sr-only"
                aria-label={item}
              />
              <span aria-hidden="true" className={`size-5 rounded-full ${POST_TONES[item]} peer-checked:ring-2 peer-checked:ring-ring peer-checked:ring-offset-2 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-ring`} />
            </label>
          ))}
        </div>
      </fieldset>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end">
        <SubmitButton loading={createPost.isPending} disabled={!content.trim()} className="min-h-11">Publish notice</SubmitButton>
      </div>
    </form>
  );
}

export function NoticeBoardScreen() {
  const profile = useAuthStore((s) => s.profile);
  const staffKey = profile?.active ? profile.key : undefined;
  const isManager = !!staffKey && profile?.role === "manager";
  const noticeQuery = useNoticeBoard();
  const moderation = useNoticeModeration(isManager ? staffKey : undefined);
  const [showForm, setShowForm] = useState(false);
  const [reportedOnly, setReportedOnly] = useState(false);
  const [query, setQuery] = useState("");
  const posts = noticeQuery.data ?? [];
  const reportCounts = isManager && moderation.isSuccess ? moderation.data : undefined;
  const reported = !!reportCounts && reportedOnly;
  const reportCount = reportCounts && posts.filter(post => reportCounts.has(post.id)).length;
  const visible = filterNoticeFeed(posts, query, reported ? new Set(reportCounts?.keys()) : undefined);
  const activeComposer = showForm && !!staffKey;

  return (
    <section aria-label="Notice Board" className="max-w-4xl min-w-0 space-y-4 pb-6">
      <header className="flex flex-wrap items-start justify-between gap-3 rounded-xl border bg-card px-4 py-4 sm:px-5">
        <div className="flex min-w-0 gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <Newspaper className="size-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-tight">Notice Board</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">Workplace news and notices shared by staff.</p>
          </div>
        </div>
        {staffKey && (
          <Button type="button" variant={activeComposer ? "outline" : "default"} aria-expanded={activeComposer}
            onClick={() => setShowForm((value) => !value)} className="min-h-11">
            {activeComposer ? <X aria-hidden="true" /> : <Plus aria-hidden="true" />}
            {activeComposer ? "Close composer" : "Write a notice"}
          </Button>
        )}
      </header>

      {activeComposer && <ComposeForm createdBy={staffKey} onDone={() => setShowForm(false)} />}

      {(posts.length > 0 || !!query) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative min-w-0 flex-1 basis-48 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-muted-foreground" aria-hidden="true" />
            <Input type="search" aria-label="Search current notices" value={query}
              onChange={(event) => setQuery(event.target.value)} placeholder="Search current notices" className="min-h-11 pl-9" />
          </div>
          {isManager && (
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Notice view">
              <Button type="button" variant={!reported ? "secondary" : "ghost"} aria-pressed={!reported}
                onClick={() => setReportedOnly(false)} className="min-h-11">All notices</Button>
              <Button type="button" variant={reported ? "secondary" : "ghost"} aria-pressed={reported}
                disabled={!reportCounts} onClick={() => setReportedOnly(true)} className="min-h-11">Reported{reportCount !== undefined && reportCount > 0 && ` (${reportCount})`}</Button>
            </div>
          )}
        </div>
      )}

      {isManager && moderation.isError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-4 text-sm">
          <span>Report counts are unavailable. The news feed is separate.</span>
          <Button type="button" variant="outline" disabled={moderation.isFetching}
            onClick={() => { void moderation.refetch(); }} className="min-h-11">Retry reports</Button>
        </div>
      )}

      {noticeQuery.isLoading && (
        <div className="grid gap-3" aria-busy="true">
          <p className="sr-only" role="status">Loading notices…</p>
          {Array.from({ length: 3 }, (_, index) => <Skeleton key={index} className="h-24 w-full" />)}
        </div>
      )}

      {noticeQuery.isError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-4 text-sm">
          <span>{posts.length ? "Couldn’t refresh notices. Showing the last loaded feed." : "Couldn’t load notices."}</span>
          <Button type="button" variant="outline" onClick={() => { void noticeQuery.refetch(); }} className="min-h-11">Retry</Button>
        </div>
      )}

      {!noticeQuery.isLoading && !noticeQuery.isError && visible.length === 0 && (
        <div className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground" role="status">
          {query.trim() ? "No notices match your search." : reported ? "Nothing has been reported." : "No notices have been published yet."}
        </div>
      )}

      {visible.length > 0 && (
        <ul aria-label={reported ? "Reported notices" : "Latest notices"} className="grid gap-3">
          {visible.map((post, index) => (
            <li key={post.id} className="min-w-0">
              <NoticeCard post={post} myKey={staffKey} isManager={isManager} reportCount={reportCounts?.get(post.id)} latest={index === 0 && !reported && !query.trim()} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
