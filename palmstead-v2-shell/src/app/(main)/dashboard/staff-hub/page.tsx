import { ArrowUpRight, ClipboardList, ShieldCheck, Users, ArrowDownUp } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const destinations = [
  { href: "/dashboard/staff-hub/handover", title: "Pipeline handover", body: "Open company-owned records for current or inactive staff without using their account.", action: "Open pipeline handover", icon: ArrowDownUp, tone: "border-amber-500/25 bg-amber-500/5 text-amber-800 dark:text-amber-300" },
  { href: "/dashboard/staff-hub/access", title: "Application access", body: "Review access by staff member, app, and capability.", action: "Manage app access", icon: ShieldCheck, tone: "border-blue-500/25 bg-blue-500/5 text-blue-700 dark:text-blue-300" },
  { href: "/dashboard/settings/team", title: "Staff accounts", body: "Review the team roster, invited email addresses, and existing reset controls.", action: "Open team roster", icon: Users, tone: "border-teal-500/25 bg-teal-500/5 text-teal-700 dark:text-teal-300" },
  { href: "/dashboard/staff-workspace", title: "Staff Workspace", body: "Open the notice board, polls, workplace concerns, and feedback.", action: "Open staff tools", icon: ClipboardList, tone: "border-violet-500/25 bg-violet-500/5 text-violet-700 dark:text-violet-300" },
] as const;
export default function StaffHubPage() {
  return <main className="min-w-0 space-y-5">
    <header className="rounded-xl border bg-card px-4 py-5 sm:px-6">
      <p className="text-xs font-semibold uppercase tracking-[.15em] text-muted-foreground">Management</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Staff Hub</h1>
      <p className="mt-1 text-sm text-muted-foreground">Manage staff accounts and application access in one place.</p>
    </header>
    <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" aria-label="Staff Hub tools">
      {destinations.map(({href,title,body,action,icon:Icon,tone})=><Card key={href} className="min-w-0 gap-3">
        <CardHeader>
          <span className={`mb-2 grid size-10 place-items-center rounded-lg border ${tone}`}><Icon size={18} aria-hidden="true"/></span>
          <CardTitle>{title}</CardTitle><CardDescription>{body}</CardDescription>
        </CardHeader>
        <CardContent className="mt-auto">
          <Link href={href} className="inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">{action}<ArrowUpRight size={15} aria-hidden="true"/></Link>
        </CardContent>
      </Card>)}
    </section>
  </main>;
}
