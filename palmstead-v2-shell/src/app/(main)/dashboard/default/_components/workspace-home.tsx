"use client";

import type { ReactNode } from "react";
import reference from "./reference-home.module.css";
import { ReferenceWave } from "./reference-wave";
import Image from "next/image";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { ArrowUpRight, CalendarDays, ClipboardList, FlagTriangleRight, Megaphone, MapPin } from "lucide-react";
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
import desktop from "./home-desktop.module.css";
import agendaRegister from "./home-agenda-register.module.css";

function weekEnd(start: string): string {
  const date = new Date(`${start}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 7);
  return date.toISOString().slice(0, 10);
}

export function WorkspaceHome({ lead, breakdown }: { lead?: ReactNode; breakdown?: ReactNode }) {
  const profile = useAuthStore((state) => state.profile);
  const isManager = profile?.role === "manager";
  const access = useNavigationAccess(profile?.key, isManager);
  const canViewOperations = canOpenNavigationItem("operations-tracker", access.data, isManager);
  const canViewSchedule = isManager || access.data?.["operations.todos.view"] === true || access.data?.["operations.meetings.view"] === true;
  const canViewAnnouncements = canOpenNavigationItem("announcements", access.data, isManager);
  const start = today();
  const schedule = useMySchedule(canViewSchedule ? profile?.key : undefined, start, weekEnd(start));
  const announcements = useAnnouncements(canViewAnnouncements ? profile?.key : undefined);
  const myVisits = useSiteVisits({ enabled: !isManager });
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

  return (
    <section className={`grid gap-4 ${desktop.workspace}`} aria-label="Workspace overview">
      <div className={`min-w-0 ${agendaRegister.workspaceIntro}`}>
        <div className={`${agendaRegister.workspaceDate}`}>
          <p className="flex min-w-0 items-center gap-2 text-xs font-semibold tracking-wide">
            <Image src="/trulander-logo.png" alt="" width={18} height={18} className="shrink-0 object-contain" /> Palmstead workspace
          </p>
          <time dateTime={start} className="text-right text-xs text-muted-foreground">{dateLabel}</time>
        </div>
        <div className={`${agendaRegister.workspaceGreeting}`}>
          <div>
            <h2 className={reference.greeting}>Hello, {firstName}! <Image src="/emoji3d/waving_hand.png" alt="" width={29} height={29} className={reference.waveHand} /></h2>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              {profile?.role === "manager" ? "Review the team and open the work that needs attention." : "Your next tasks, client visits and company updates are here."}
            </p>
          </div>
          {canViewSchedule && <Link href="/dashboard/operations?view=schedule" className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            <CalendarDays className="size-4" aria-hidden="true" /> Open schedule
          </Link>}
        </div>
        <div className={`${agendaRegister.workspaceLinks}`}>
          {canViewOperations && <Link href="/dashboard/operations" className="inline-flex min-h-11 items-center gap-2 rounded-sm font-medium hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"><ClipboardList className="size-4 text-primary" aria-hidden="true" />Operations</Link>}
          <Link href="/dashboard/site-visits" className="inline-flex min-h-11 items-center gap-2 rounded-sm font-medium hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"><MapPin className="size-4 text-primary" aria-hidden="true" />Site visits</Link>
          <Link href="/dashboard/banners" className="inline-flex min-h-11 items-center gap-2 rounded-sm font-medium hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"><FlagTriangleRight className="size-4 text-primary" aria-hidden="true" />Banners</Link>
          {canViewAnnouncements && <Link href="/dashboard/announcements" className="inline-flex min-h-11 items-center gap-2 rounded-sm font-medium hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"><Megaphone className="size-4 text-primary" aria-hidden="true" />Company updates{unread ? <Badge variant="secondary">{unread}</Badge> : null}</Link>}
        </div>
      </div>

      {lead}
      <div className={reference.lowerGrid}>
      <section className={agendaRegister.agenda} aria-labelledby="home-agenda-title">
        <h2 id="home-agenda-title" className={agendaRegister.agendaTitle}>Today and next</h2>
        <div className={agendaRegister.grid} data-lanes={canViewSchedule ? "2" : "1"}>
          {canViewSchedule && (
            <section aria-labelledby="home-operations-agenda" className={`${agendaRegister.panel} ${reference.serviceCard}`}>
              <header className={agendaRegister.panelHead}>
                <span className={agendaRegister.icon} data-kind="operations"><ClipboardList size={19} aria-hidden="true" /></span>
                <div><p>Operations Tracker</p><h3 id="home-operations-agenda">Coming up</h3></div>
              </header>
              <div className={agendaRegister.body}>
                {schedule.isSuccess && upcoming.length > 0 && <p className={reference.serviceMeasure}><strong>{upcoming.length}</strong> <span className={reference.serviceAccent}>next</span> {upcoming.length === 1 ? "task" : "tasks"}</p>}
                {schedule.isError ? (
                  <div className={agendaRegister.state} role="status">
                    <p>Operations schedule could not load.</p>
                    <button type="button" disabled={schedule.isFetching} onClick={() => void schedule.refetch()}>Retry</button>
                  </div>
                ) : !schedule.isSuccess ? (
                  <p className={agendaRegister.state} role="status">Loading Operations schedule…</p>
                ) : upcoming.length === 0 ? (
                  <p className={agendaRegister.state}>No open tasks in the next seven days.</p>
                ) : (
                  <ul role="list">
                    {upcoming.map((item) => (
                      <li key={item.id}>
                        <Link href={`/dashboard/operations?view=schedule&todo=${encodeURIComponent(item.id)}&date=${item.date}`} className={agendaRegister.row}>
                          <span>{item.title}</span>
                          <time dateTime={item.date}>{item.date}{item.startTime ? ` · ${item.startTime}` : ""}</time>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <footer className={agendaRegister.footer}><Link href="/dashboard/operations?view=schedule">View schedule <ArrowUpRight size={14} aria-hidden="true" /></Link></footer>
            </section>
          )}
          <section aria-labelledby="home-site-visits-agenda" className={`${agendaRegister.panel} ${reference.serviceCard}`}>
            <ReferenceWave />
            <header className={agendaRegister.panelHead}>
              <span className={agendaRegister.icon} data-kind="visits"><MapPin size={19} aria-hidden="true" /></span>
              <div><p>Site Visits</p><h3 id="home-site-visits-agenda">{isManager ? "Upcoming team visits" : "My upcoming visits"}</h3></div>
            </header>
            <div className={agendaRegister.body}>
              {visibleVisits.isSuccess && nextVisits.length > 0 && <p className={reference.serviceMeasure}><strong>{nextVisits.length}</strong> <span className={reference.serviceAccent}>next</span> {nextVisits.length === 1 ? "visit" : "visits"}</p>}
              {visibleVisits.isError ? (
                <div className={agendaRegister.state} role="status">
                  <p>Site visits could not load.</p>
                  <button type="button" disabled={visibleVisits.isFetching} onClick={() => void visibleVisits.refetch()}>Retry</button>
                </div>
              ) : !visibleVisits.isSuccess ? (
                <p className={agendaRegister.state} role="status">Loading upcoming site visits…</p>
              ) : nextVisits.length === 0 ? (
                <p className={agendaRegister.state}>No upcoming site visits recorded.</p>
              ) : (
                <ul role="list">
                  {nextVisits.map((visit) => (
                    <li key={visit.id}>
                      <Link href={`/dashboard/site-visits/${visit.id}`} className={agendaRegister.row}>
                        <span>{visit.name}<small>{isManager ? `${visit.agentName} · ` : ""}{visit.site || "Site pending"}{visit.clientPool === "company" ? " · Company Lead" : ""}</small></span>
                        <time dateTime={visit.visitDate}>{visit.visitDate}{visit.visitTime ? ` · ${visit.visitTime}` : ""}</time>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <footer className={agendaRegister.footer}><Link href="/dashboard/site-visits">All visits <ArrowUpRight size={14} aria-hidden="true" /></Link></footer>
          </section>
        </div>
      </section>
      {breakdown}
      </div>
    </section>
  );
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
