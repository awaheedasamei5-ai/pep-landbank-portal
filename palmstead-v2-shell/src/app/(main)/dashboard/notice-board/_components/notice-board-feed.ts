import type { NoticePost } from "./use-notice-board";

/** Notice links never trigger a remote request until the reader opens them. */
export function safeNoticeLink(value: string | null): string | null {
  const href = value?.trim();
  if (!href || /[\\\u0000-\u0020]/.test(href)) return null;

  try {
    if (href.startsWith("/") && !href.startsWith("//")) {
      const base = "https://palmstead.invalid";
      return new URL(href, base).origin === base ? href : null;
    }
    if (!/^https?:\/\//i.test(href)) return null;
    const url = new URL(href);
    return !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function filterNoticeFeed(posts: readonly NoticePost[], query: string, reportedPostIds?: ReadonlySet<string>): NoticePost[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return posts.filter((post) => {
    if (reportedPostIds && !reportedPostIds.has(post.id)) return false;
    const text = `${post.content} ${post.linkLabel ?? ""}`.toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

const NOTICE_DATE = new Intl.DateTimeFormat("en-GH", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Accra",
});

export function formatNoticeDate(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? NOTICE_DATE.format(date) : "";
}
