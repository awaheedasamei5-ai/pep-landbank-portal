"use client";

import Image from "next/image";
import type { ReactNode } from "react";
import Link from "next/link";
import { CalendarDays, ClipboardList, FlagTriangleRight, Megaphone, MapPinned } from "lucide-react";
import { useQuery } from "@tanstack/react-query";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { today } from "@/lib/palmstead/format";
import { canOpenNavigationItem, useNavigationAccess } from "@/lib/permissions/use-navigation-access";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useAnnouncements } from "../../announcements/_components/use-announcements";
import { useMySchedule } from "../../operations/_components/use-my-schedule";
import { useSiteVisits } from "@/webnext/features/site-visits/hooks/useSiteVisits";
import { useSessionStore } from "@/webnext/auth/useSessionStore";
import { getDataSource } from "@/webnext/data/source";
import { MetricCards } from "./metric-cards";
import { PerformanceOverview } from "./performance-overview";
import desktop from "./home-desktop.module.css";
import { HomePresentation } from "./home-presentation";

function weekEnd(start: string): string {
  const date = new Date(`${start}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 7);
  return date.toISOString().slice(0, 10);
}

export function WorkspaceHome({ overviewExtras }: { overviewExtras?: ReactNode } = {}) {
  const profile = useAuthStore((state) => state.profile);
  const isManager = profile?.role === "manager";
  const access = useNavigationAccess(profile?.key, isManager);
  const canViewOperations = canOpenNavigationItem("operations-tracker", access.data, isManager);
  const canViewSchedule = isManager || access.data?.["operations.todos.view"] === true || access.data?.["operations.meetings.view"] === true;
  const canViewAnnouncements = canOpenNavigationItem("announcements", access.data, isManager);
  const start = today();
  const schedule = useMySchedule(canViewSchedule ? profile?.key : undefined, start, weekEnd(start));
  const announcements = useAnnouncements(canViewAnnouncements ? profile?.key : undefined);
  const myVisits = useSiteVisits();
  const demoMode = useSessionStore((state) => state.demoMode);
  const teamVisits = useQuery({
    queryKey: ["siteVisitsAll"],
    enabled: Boolean(isManager && profile?.key),
    queryFn: () => getDataSource(demoMode).siteVisits.listAll(),
  });
  const visibleVisits = isManager ? teamVisits : myVisits;
  const nextVisits = (visibleVisits.data ?? [])
    .filter((visit) => !visit.deletedAt && visit.visitDate >= start && visit.status.toLowerCase() !== "cancelled")
    .sort((a, b) => `${a.visitDate} ${a.visitTime ?? ""}`.localeCompare(`${b.visitDate} ${b.visitTime ?? ""}`))
    .slice(0, 3);
  const upcoming = (schedule.data ?? []).filter((item) => item.status === "open").slice(0, 2);
  const published = (announcements.data ?? []).filter((item) => item.active && new Date(item.publishAt).getTime() <= Date.now() && (!item.expiresAt || new Date(item.expiresAt).getTime() > Date.now()));
  const unread = published.filter((item) => !item.isRead).length;
  const firstName = profile?.name?.trim().split(/\s+/)[0] || "there";
  const dateLabel = new Intl.DateTimeFormat("en-GH", {
    weekday: "long", month: "long", day: "numeric", timeZone: "UTC",
  }).format(new Date(`${start}T12:00:00Z`));

  const overview = (
    <section className={`grid gap-4 ${desktop.workspace}`} aria-label="Workspace overview">
      <div className={`min-w-0 overflow-hidden rounded-xl border border-border bg-card text-card-foreground ${desktop.hero}`}>
        <div className={`flex items-center justify-between gap-3 border-b border-border bg-muted/45 px-4 py-2.5 sm:px-6 ${desktop.masthead}`}>
          <p className="flex min-w-0 items-center gap-2 text-xs font-semibold tracking-wide">
            <Image src="/trulander-logo.png" alt="" width={18} height={18} className="shrink-0 object-contain" /> Palmstead workspace
          </p>
          <time dateTime={start} className="text-right text-xs text-muted-foreground">{dateLabel}</time>
        </div>
        <div className={`flex flex-wrap items-end justify-between gap-4 px-4 py-5 sm:px-6 sm:py-6 ${desktop.greeting}`}>
          <div>
            <h1 className="font-heading text-[clamp(1.55rem,4vw,2.25rem)] leading-tight font-semibold tracking-tight">Hello, {firstName}</h1>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              {profile?.role === "manager" ? "Review the team and open the work that needs attention." : "Your next tasks, client visits and company updates are here."}
            </p>
          </div>
          {canViewSchedule && <Link href="/dashboard/operations?view=schedule" className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            <CalendarDays className="size-4" aria-hidden="true" /> Open schedule
          </Link>}
        </div>
        <div className={`flex flex-wrap gap-x-5 gap-y-1 border-t border-border px-4 py-1 text-sm sm:px-6 ${desktop.shortcuts}`}>
          {canViewOperations && <Link href="/dashboard/operations" className="inline-flex min-h-11 items-center gap-2 rounded-sm font-medium hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"><ClipboardList className="size-4 text-primary" aria-hidden="true" />Operations</Link>}
          <Link href="/dashboard/site-visits" className="inline-flex min-h-11 items-center gap-2 rounded-sm font-medium hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"><MapPinned className="size-4 text-primary" aria-hidden="true" />Site visits</Link>
          <Link href="/dashboard/banners" className="inline-flex min-h-11 items-center gap-2 rounded-sm font-medium hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"><FlagTriangleRight className="size-4 text-primary" aria-hidden="true" />Banners</Link>
          {canViewAnnouncements && <Link href="/dashboard/announcements" className="inline-flex min-h-11 items-center gap-2 rounded-sm font-medium hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"><Megaphone className="size-4 text-primary" aria-hidden="true" />Company updates{unread ? <Badge variant="secondary">{unread}</Badge> : null}</Link>}
        </div>
      </div>

      <MetricCards />
      <Card className={`min-w-0 ${desktop.agenda}`}>
        <CardHeader className={desktop.agendaHead}><CardTitle>Today and next</CardTitle></CardHeader>
        <CardContent className={`grid min-w-0 gap-5 lg:grid-cols-3 lg:divide-x ${desktop.agendaGrid} ${canViewSchedule ? "" : desktop.noTasks}`}>
          {canViewSchedule && (
            <section aria-labelledby="home-operations-agenda" className={`min-w-0 lg:pr-5 ${desktop.taskLane} ${desktop.lane}`}>
              <p className={desktop.sourceLabel}><ClipboardList aria-hidden="true" />Operations Tracker</p>
              <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 ${desktop.laneHead}`}>
                <h2 id="home-operations-agenda" className="text-sm font-semibold">
                  <span className={desktop.legacyOnly}>Coming up</span>
                  <span className={desktop.desktopOnly}>Coming Up</span>
                </h2>
                <Link href="/dashboard/operations?view=schedule" className="text-sm font-medium text-primary hover:underline">View schedule</Link>
              </div>
              <div className={`grid gap-2 ${desktop.laneRows}`}>
                <div className={desktop.legacyOnly}>
                  {schedule.isLoading && <p className="text-sm text-muted-foreground">Loading your schedule…</p>}
                  {schedule.isError && <p className="text-sm text-muted-foreground">Schedule is unavailable right now. Open it to retry.</p>}
                  {!schedule.isLoading && !schedule.isError && upcoming.length === 0 && <p className="text-sm text-muted-foreground">No open tasks in the next seven days.</p>}
                </div>
                <div className={desktop.desktopOnly}>
                  {schedule.isError ? (
                    <div className={desktop.agendaState}>
                      <p role="alert">Operations schedule could not load.</p>
                      <button type="button" disabled={schedule.isFetching} onClick={() => void schedule.refetch()}>Retry Operations schedule</button>
                    </div>
                  ) : !schedule.isSuccess ? (
                    <p className={desktop.agendaState} role="status">Loading Operations schedule…</p>
                  ) : upcoming.length === 0 ? (
                    <p className={desktop.agendaState}>No open tasks in the next seven days.</p>
                  ) : null}
                </div>
                {upcoming.length > 0 && (
                  <ul role="list" className={`grid gap-2 ${desktop.laneRows} ${schedule.isSuccess ? "" : desktop.legacyOnly}`}>
                    {upcoming.map((item) => (
                      <li key={item.id}>
                        <Link href={`/dashboard/operations?view=schedule&todo=${encodeURIComponent(item.id)}&date=${item.date}`} className={`flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1 rounded-lg border p-3 hover:bg-muted/50 ${desktop.row}`}>
                          <span className="min-w-0 break-words text-sm font-medium">{item.title}</span>
                          <span className="text-xs text-muted-foreground">{item.date}{item.startTime ? ` · ${item.startTime}` : ""}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}
          <section aria-labelledby="home-site-visits-agenda" className={`min-w-0 lg:px-5 ${desktop.visitLane} ${desktop.lane}`}>
            <p className={desktop.sourceLabel}><MapPinned aria-hidden="true" />Site Visits</p>
            <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 ${desktop.laneHead}`}>
              <h2 id="home-site-visits-agenda" className="text-sm font-semibold">
                <span className={desktop.legacyOnly}>{isManager ? "Upcoming team visits" : "My upcoming visits"}</span>
                <span className={desktop.desktopOnly}>{isManager ? "Upcoming Team Visits" : "My Upcoming Site Visits"}</span>
              </h2>
              <Link href="/dashboard/site-visits" className="shrink-0 text-sm font-medium text-primary hover:underline">All visits</Link>
            </div>
            <div className={`grid gap-2 ${desktop.laneRows}`}>
              <div className={desktop.legacyOnly}>
                {visibleVisits.isLoading && <p className="text-sm text-muted-foreground">Loading visits…</p>}
                {visibleVisits.isError && <p role="alert" className="text-sm text-destructive">Visits are unavailable. Open Site Visits to retry.</p>}
                {!visibleVisits.isLoading && !visibleVisits.isError && nextVisits.length === 0 && <p className="text-sm text-muted-foreground">No upcoming visits recorded.</p>}
              </div>
              <div className={desktop.desktopOnly}>
                {visibleVisits.isError ? (
                  <div className={desktop.agendaState}>
                    <p role="alert">Site visits could not load.</p>
                    <button type="button" disabled={visibleVisits.isFetching} onClick={() => void visibleVisits.refetch()}>Retry site visits</button>
                  </div>
                ) : !visibleVisits.isSuccess ? (
                  <p className={desktop.agendaState} role="status">Loading upcoming site visits…</p>
                ) : nextVisits.length === 0 ? (
                  <p className={desktop.agendaState}>No upcoming site visits recorded.</p>
                ) : null}
              </div>
              {nextVisits.length > 0 && (
                <ul role="list" className={`grid gap-2 ${desktop.laneRows} ${visibleVisits.isSuccess ? "" : desktop.legacyOnly}`}>
                  {nextVisits.map((visit) => (
                    <li key={visit.id}>
                      <Link href={`/dashboard/site-visits/${visit.id}`} className={`flex min-w-0 items-start justify-between gap-3 rounded-lg border p-3 hover:bg-muted/50 ${desktop.row}`}>
                        <span className="min-w-0"><span className="block truncate text-sm font-medium">{visit.name}</span><span className="block truncate text-xs text-muted-foreground">{isManager ? `${visit.agentName} · ` : ""}{visit.site || "Site pending"}</span></span>
                        <span className="shrink-0 text-right text-xs text-muted-foreground">{visit.visitDate}{visit.visitTime ? <span className="block">{visit.visitTime}</span> : null}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        <div className={`min-w-0 lg:pl-5 ${desktop.chartLane}`}><PerformanceOverview /></div>
        </CardContent>
      </Card>
    </section>
  );

  if (!overviewExtras) return overview;

  return <HomePresentation
    name={profile?.active ? profile.name : undefined}
    date={start}
    dateLabel={dateLabel}
    role={profile?.active ? profile.role : undefined}
    canOpenSchedule={Boolean(profile?.active && canViewSchedule && !access.isError)}
    canOpenUpdates={Boolean(profile?.active && canViewAnnouncements && !access.isError)}
    hasUnreadUpdates={!announcements.isError && announcements.isSuccess && unread > 0}
    overview={<>{overview}{overviewExtras}</>}
  />;
}

export function CompanyUpdates() {
  const profile = useAuthStore((state) => state.profile);
  const isManager = profile?.role === "manager";
  const access = useNavigationAccess(profile?.key, isManager);
  const canView = canOpenNavigationItem("announcements", access.data, isManager);
  const announcements = useAnnouncements(canView ? profile?.key : undefined);
  if (!canView) return null;
  const now = Date.now();
  const news = (announcements.data ?? [])
    .filter((item) => item.active && new Date(item.publishAt).getTime() <= now && (!item.expiresAt || new Date(item.expiresAt).getTime() > now))
    .slice(0, 3);

  return <Card className={`min-w-0 ${desktop.updates}`}>
    <CardHeader className={`flex flex-row items-center justify-between gap-3 ${desktop.updatesHead}`}>
      <CardTitle>Company updates</CardTitle>
      <Link href="/dashboard/announcements" className="shrink-0 text-sm font-medium text-primary hover:underline">All updates</Link>
    </CardHeader>
    <CardContent className={`grid gap-2 sm:grid-cols-2 xl:grid-cols-3 ${desktop.updatesBody}`}>
      {announcements.isLoading && <p className="text-sm text-muted-foreground">Loading updates…</p>}
      {announcements.isError && <p role="alert" className="text-sm text-destructive">Updates are unavailable right now.</p>}
      {!announcements.isLoading && !announcements.isError && news.length === 0 && <p className="text-sm text-muted-foreground">No active company updates.</p>}
      {news.map((item) => <Link key={item.id} href={`/dashboard/announcements#announcement-${item.id}`} className={`flex min-w-0 items-start justify-between gap-3 rounded-lg border p-3 hover:bg-muted/50 ${desktop.row}`}>
        <span className="min-w-0"><span className="block truncate text-sm font-medium">{item.title}</span><span className="block text-xs text-muted-foreground">{item.createdAt.slice(0, 10)}</span></span>
        {!item.isRead && <Badge variant="secondary">New</Badge>}
      </Link>)}
    </CardContent>
  </Card>;
}


