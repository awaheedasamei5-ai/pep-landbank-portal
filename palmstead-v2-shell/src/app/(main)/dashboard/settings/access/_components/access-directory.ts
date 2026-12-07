import { sidebarItems } from "@/navigation/sidebar/sidebar-items";

type Capability = { key: string; label: string; requires?: string };
type Coverage = "paired" | "partial" | "standard" | "role" | "planned" | "placeholder";
export type AccessApp = {
  id: string;
  title: string;
  group: string;
  coverage: Coverage;
  summary: string;
  capabilities: readonly Capability[];
};
type AppDetails = Omit<AccessApp, "id" | "title" | "group">;
const pair = (prefix: string, viewLabel: string, actionLabel: string, action = "manage"): Capability[] => [
  { key: `${prefix}.view`, label: viewLabel },
  { key: `${prefix}.${action}`, label: actionLabel, requires: `${prefix}.view` },
];
const profile = (summary: string): AppDetails => ({ coverage: "role", summary, capabilities: [] });
const standard = (summary: string): AppDetails => ({ coverage: "standard", summary, capabilities: [] });
const planned = (summary: string): AppDetails => ({ coverage: "planned", summary, capabilities: [] });
const placeholder = (summary: string): AppDetails => ({ coverage: "placeholder", summary, capabilities: [] });
const partial = (summary: string, capabilities: Capability[]): AppDetails => ({ coverage: "partial", summary, capabilities });
const paired = (summary: string, capabilities: Capability[]): AppDetails => ({ coverage: "paired", summary, capabilities });

const details: Record<string, AppDetails> = {
  home: standard("Staff landing page. The records and shortcuts shown here follow their own access rules."),
  "master-pipeline": profile("Master and My Pipeline follow existing roles and record ownership. Cross-staff viewing, archives and daily management reports are separately scoped."),
  "client-database": profile("Management only. Staff use their own records in My Pipeline."),
  "plot-inventory": profile("Inventory, reconciliation and record changes keep their current rules."),
  allocations: partial("This controls the allocation management capability, not app visibility, approval, or SMS.", [
    { key: "allocations.manage", label: "Manage allocations" },
  ]),
  "site-visits": { coverage: "standard", summary: "Standard for all staff. Keep staff able to log their own visits. The override below is only for viewing other staff’s visits.", capabilities: [
    { key: "site_visits.view_all", label: "View other staff’s site visits" },
  ] },
  enquiries: profile("Enquiry records and conversion keep their existing access rules."),
  referrals: profile("Referral records and any conversion or incentive actions keep their existing rules."),
  complaints: profile("Complaint cases and escalations keep their existing record and role boundaries."),
  "company-leads": partial("These controls cover viewing the shared queue and creating leads. They don’t grant reassignment, editing, archiving or external contact.", pair("company_leads", "View Company Leads", "Create Company Leads", "create")),
  directory: profile("Staff directory and sensitive roster details have separate rules."),
  "staff-hub": profile("Management only. Staff and application access are administered here."),
  "staff-workspace": profile("Notice board, polls, complaints and feedback retain their existing app and record rules."),
  "operations-tracker": profile("To-dos, Projects and Meetings have separate controls. Reports, reminder administration and data reset do not inherit them."),
  memorandum: paired("Applies to the memorandum workspace within the staff member’s existing audience. Some read acknowledgements use their existing rules.", pair("memorandum", "View memoranda", "Manage memoranda")),
  attendance: profile("Personal attendance, corrections and Management reviews retain separate role rules."),
  finance: partial("Client payment records only. This does not grant Accounting, payroll, expenses, bank, approvals, or official receipt issuance.", [
    { key: "payments.view_all", label: "View other staff’s client payments" },
    { key: "payments.manage", label: "Manage eligible client payments" },
  ]),
  "outgoing-sms": profile("Existing role gates apply. Sending, retries, bulk delivery and provider setup are separate from viewing history."),
  "contract-of-sale": partial("Pilot priority. These are narrow existing capabilities, not a whole-app switch. Preserve Pipeline request and status for assigned sales staff.", [
    { key: "contracts.view_all", label: "View other staff’s contracts" },
    { key: "contracts.generate", label: "Generate contracts via the existing workflow" },
  ]),
  quotation: profile("Preparing drafts, issuing quotes and sending or sharing them retain their separate rules."),
  leave: profile("Own requests, staff reports and approvals keep their existing boundaries."),
  notes: paired("Applies to the Notes workspace within existing ownership rules.", pair("notes", "View notes", "Manage notes")),
  "banner-tracking": profile("Inspection, location, reports and record changes keep their existing rules."),
  "site-visit-authorization": planned("Pilot priority. Separate from standard Site Visits. No staff override exists here yet for budgets, actual costs, headcount confirmation or approval."),
  "staff-report": profile("Own reporting and cross-staff review retain their existing roles."),
  announcements: partial("Viewing and commenting are covered; neither allows drafting, publishing, archiving or expanding the audience.", pair("announcements", "View announcements", "Comment on announcements", "comment")),
  notifications: placeholder("The standalone Notifications page is not available. The in-app alerts drawer is separate."),
  chat: profile("Chats, groups and attachments retain membership and role rules."),
  "smart-insights": profile("Existing role and underlying data scope apply."),
  "data-check": profile("Own issues and company-wide actions retain separate rules."),
  "document-vault": profile("Documents keep their own record, audience and sharing rules."),
  "my-portfolio": profile("Portfolio remains governed by its existing staff scope."),
  analytics: profile("Reports and totals retain existing role and record scopes."),
  leaderboard: profile("Visibility and leaderboard administration are separate under existing rules."),
  "team-roster": profile("Management controls team records; this directory does not grant roster or identity administration."),
  "system-health": placeholder("The standalone System Health page is not available."),
  settings: profile("Personal settings are self-service. Staff access and team settings remain Management-only."),
};
const additional: AccessApp[] = [
  { id: "site-visit-experience", title: "Site Visit Experience", group: "Sales", ...partial("Only the Experience report capabilities are listed here. Feedback, invitations and other workflows are not granted by these controls.", [
    { key: "site_visit_experience.view_reports", label: "View Site Visit Experience reports" },
    { key: "site_visit_experience.manage_reports", label: "Manage Site Visit Experience reports", requires: "site_visit_experience.view_reports" },
  ]) },
  { id: "operations-todos", title: "Operations To-dos", group: "Office", ...paired("Scoped task and schedule access. Audit exports and reminder delivery are separate.", pair("operations.todos", "View to-dos", "Manage to-dos")) },
  { id: "operations-projects", title: "Operations Projects", group: "Office", ...paired("Applies within existing project membership; not a cross-project or admin grant.", pair("operations.projects", "View projects", "Manage projects")) },
  { id: "operations-meetings", title: "Operations Meetings", group: "Office", ...partial("Meeting view and manage are separate, but the existing view workflow may still allow responses. This is not a strict read-only policy.", pair("operations.meetings", "View meetings", "Manage meetings")) },
  { id: "operations-admin", title: "Operations reporting and administration", group: "Office", ...profile("Reports, reminders, history and data reset use dedicated existing boundaries.") },
  { id: "finance-administration", title: "Accounting administration", group: "Office", ...profile("Payroll, budgets, expenses, vendor and payment approvals and finance settings retain named roles.") },
  { id: "polls", title: "Staff Hub Polls", group: "Team", ...partial("Only poll creation has an override here. It does not change who can vote or archive a poll.", [{ key: "polls.create", label: "Create Staff Hub polls" }]) },
  { id: "staff-access", title: "Staff Access", group: "Management", ...profile("Only active Management can review or change existing staff overrides. It is not assignable here.") },
];

export const accessDirectory: AccessApp[] = [
  ...sidebarItems.flatMap(group => group.items.flatMap(item => {
    const entry = details[item.id];
    return entry ? [{ id: item.id, title: item.title, group: group.label ?? "Other", ...entry }] : [];
  })),
  ...additional,
];
export const supportedKeys = accessDirectory.flatMap(app => app.capabilities.map(item => item.key));
export const accessGroups = [...new Set(accessDirectory.map(app => app.group))];

export function appBadge(app: AccessApp, state: (key: string) => boolean): string {
  if (app.coverage === "paired") {
    const [view, work] = app.capabilities;
    if (!state(view.key)) return "No access to this area";
    return state(work.key) ? "Full operational access" : "View only";
  }
  if (app.coverage === "partial") return "Capability controls";
  if (app.coverage === "standard") return "Standard staff access";
  if (app.coverage === "planned") return "Restricted pilot planned";
  if (app.coverage === "placeholder") return "Not available";
  return "Existing role rules";
}

export function capabilityLabel(app: AccessApp, capability: Capability, state: (key: string) => boolean): string {
  if (!state(capability.key)) return "Restricted";
  if (capability.requires && !state(capability.requires)) return "Blocked by " + (app.capabilities.find(item => item.key === capability.requires)?.label ?? "view access");
  return "Allowed";
}
