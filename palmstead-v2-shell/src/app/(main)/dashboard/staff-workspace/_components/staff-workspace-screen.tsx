"use client";

import { ArrowUpRight, CalendarClock, CalendarDays, MapPin } from "lucide-react";

import { PortalForwardLink, usePortalTab } from "@/app/(main)/dashboard/_components/portal-navigation";
import { NoticeBoardScreen } from "@/app/(main)/dashboard/notice-board/_components/notice-board-screen";
import { PollsScreen } from "@/app/(main)/dashboard/polls/_components/polls-screen";
import { StaffComplaintsScreen } from "@/app/(main)/dashboard/staff-complaints/_components/staff-complaints-screen";
import { TeamFeedbackScreen } from "@/app/(main)/dashboard/team-feedback/_components/team-feedback-screen";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { WorkspaceStarter } from "./workspace-starter";

const SECTIONS = [
  { key: "notice-board", label: "Notice Board", Screen: NoticeBoardScreen },
  { key: "polls", label: "Polls", Screen: PollsScreen },
  { key: "complaints", label: "Complaints", Screen: StaffComplaintsScreen },
  { key: "feedback", label: "Feedback", Screen: TeamFeedbackScreen },
] as const;
const SECTION_KEYS = SECTIONS.map(({ key }) => key);

// These shortcuts only route to existing screens. The destination still owns
// permissions, data scoping, and any action the staff member chooses to take.
const WORK_SHORTCUTS = [
  {
    href: "/dashboard/operations?view=schedule",
    title: "My Schedule",
    description: "Tasks and meetings",
    Icon: CalendarClock,
    tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  {
    href: "/dashboard/site-visits",
    title: "Site Visits",
    description: "Open the visit register",
    Icon: MapPin,
    tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  {
    href: "/dashboard/leave/requests",
    title: "My Leave Requests",
    description: "Check request status",
    Icon: CalendarDays,
    tone: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  },
] as const;

export function StaffWorkspaceScreen() {
  const [tab, setTab] = usePortalTab("tab", SECTION_KEYS, "notice-board");

  return (
    <div className="min-w-0">
      <PageHeader
        title="Staff Workspace"
        description="Start your daily work, catch up on notices, or share feedback."
      />

      <nav aria-label="Work shortcuts" className="mb-6">
        <h2 className="mb-2 text-sm font-semibold">Work shortcuts</h2>
        <ul className="grid gap-2 sm:grid-cols-3">
          {WORK_SHORTCUTS.map(({ href, title, description, Icon, tone }) => (
            <li key={href} className="min-w-0">
              <PortalForwardLink
                href={href}
                prefetch={false}
                className="group flex min-h-16 min-w-0 items-center gap-3 rounded-xl border bg-card px-3 py-2.5 text-start transition-colors hover:border-primary/40 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${tone}`}>
                  <Icon className="size-[18px]" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm font-semibold">{title}</span>
                  <span className="block break-words text-xs text-muted-foreground">{description}</span>
                </span>
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
              </PortalForwardLink>
            </li>
          ))}
        </ul>
      </nav>

      <WorkspaceStarter current={tab} open={setTab} />
      <Tabs value={tab} onValueChange={setTab} activationMode="manual" className="min-w-0">
        <TabsList
          aria-label="Staff Workspace sections"
          className="grid w-full grid-cols-2 gap-1 self-start group-data-horizontal/tabs:h-auto sm:w-auto sm:grid-cols-4"
        >
          {SECTIONS.map(({ key, label }) => (
            <TabsTrigger key={key} value={key} className="h-auto min-h-11 px-2">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {SECTIONS.map(({ key, Screen }) => (
          <TabsContent key={key} value={key} className="mt-3 min-w-0">
            {tab === key && <>
              {key === "feedback" && <p className="mb-3 rounded-lg border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">Team suggestions are visible to signed-in users. Keep personal or sensitive matters out of this discussion.</p>}
              {key === "polls" && <p className="mb-3 rounded-lg border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">Use team polls for quick input. Votes are not a secret ballot.</p>}
              <Screen />
            </>}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
