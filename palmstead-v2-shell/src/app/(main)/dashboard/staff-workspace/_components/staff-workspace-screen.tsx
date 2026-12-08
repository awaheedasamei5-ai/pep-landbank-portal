"use client";

import { usePortalTab } from "@/app/(main)/dashboard/_components/portal-navigation";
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

export function StaffWorkspaceScreen() {
  const [tab, setTab] = usePortalTab("tab", SECTION_KEYS, "notice-board");

  return (
    <div className="min-w-0">
      <PageHeader
        title="Staff Commons"
        description="Office news, team polls and feedback. Workplace concerns have their own section."
      />

      <WorkspaceStarter current={tab} open={setTab} />
      <Tabs value={tab} onValueChange={setTab} activationMode="manual" className="min-w-0">
        <TabsList
          aria-label="Staff Commons sections"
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
