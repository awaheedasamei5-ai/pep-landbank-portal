type IssueRow = {
  id: string;
  name: string;
  sequence_id: number;
  priority: string | null;
  target_date: string | null;
  project_id: string;
  state_id: string | null;
};
type StateRow = { id: string; name: string; color: string; group: string };
type ProjectRow = { id: string; identifier: string };
type AssignmentRow = { issue_id: string; assignee_key: string };
type ProfileRow = { agent_key: string | null; name: string };

type PageReader<T> = (
  from: number,
  to: number,
) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

type ScopedPageReader<T> = (keys: string[], from: number, to: number) => ReturnType<PageReader<T>>;

export type WorkQueueSources = {
  issues: PageReader<IssueRow>;
  states: PageReader<StateRow>;
  projects: PageReader<ProjectRow>;
  assignments: ScopedPageReader<AssignmentRow>;
  profiles: ScopedPageReader<ProfileRow>;
};

export type WorkQueueIssue = {
  id: string;
  name: string;
  sequence_id: number;
  priority: string;
  target_date: string | null;
  projectId: string;
  projectIdentifier: string;
  stateName: string;
  stateColor: string;
  stateGroup: string;
  assignees: string[];
};

const PAGE_SIZE = 1_000;
const KEYS_PER_BATCH = 100;
const PARALLEL_BATCHES = 4;
const RANK: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };

async function allPages<T>(read: PageReader<T>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await read(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

async function readScoped<T>(keys: string[], read: ScopedPageReader<T>, signal?: AbortSignal): Promise<T[]> {
  const groups: string[][] = [];
  for (let i = 0; i < keys.length; i += KEYS_PER_BATCH) groups.push(keys.slice(i, i + KEYS_PER_BATCH));
  const rows: T[] = [];
  for (let i = 0; i < groups.length; i += PARALLEL_BATCHES) {
    signal?.throwIfAborted();
    const pages = await Promise.all(groups.slice(i, i + PARALLEL_BATCHES).map((group) =>
      allPages((from, to) => {
        signal?.throwIfAborted();
        return read(group, from, to);
      }),
    ));
    for (const page of pages) rows.push(...page);
  }
  return rows;
}

export async function readWorkQueue(sources: WorkQueueSources, signal?: AbortSignal): Promise<WorkQueueIssue[]> {
  const [issues, states, projects] = await Promise.all([
    allPages(sources.issues),
    allPages(sources.states),
    allPages(sources.projects),
  ]);
  signal?.throwIfAborted();

  const stateById = new Map(states.map((state) => [state.id, state]));
  const projectById = new Map(projects.map((project) => [project.id, project.identifier]));
  const openIssues = issues.filter((issue) => {
    const state = issue.state_id ? stateById.get(issue.state_id) : undefined;
    // Keep null/missing or RLS-hidden state visible as unstarted, as before.
    return state?.group !== "completed" && state?.group !== "cancelled";
  });
  const assignments = await readScoped([...new Set(openIssues.map((issue) => issue.id))], sources.assignments, signal);
  const profiles = await readScoped([...new Set(assignments.map((row) => row.assignee_key))], sources.profiles, signal);
  const nameByKey = new Map(profiles.map((profile) => [profile.agent_key, profile.name]));
  const assigneesByIssue = new Map<string, string[]>();
  for (const row of assignments) {
    const label = nameByKey.get(row.assignee_key) ?? row.assignee_key;
    const current = assigneesByIssue.get(row.issue_id);
    if (current) current.push(label);
    else assigneesByIssue.set(row.issue_id, [label]);
  }

  const open: WorkQueueIssue[] = [];
  for (const issue of openIssues) {
    const state = issue.state_id ? stateById.get(issue.state_id) : undefined;
    open.push({
      id: issue.id,
      name: issue.name,
      sequence_id: issue.sequence_id,
      priority: issue.priority ?? "none",
      target_date: issue.target_date,
      projectId: issue.project_id,
      projectIdentifier: projectById.get(issue.project_id) ?? "?",
      stateName: state?.name ?? "Unknown",
      stateColor: state?.color ?? "#999",
      stateGroup: state?.group ?? "unstarted",
      assignees: assigneesByIssue.get(issue.id) ?? [],
    });
  }

  // The source is ordered by issue ID, so equal priority/date rows keep that stable order.
  return open.sort((a, b) => {
    const priority = (RANK[a.priority] ?? RANK.none) - (RANK[b.priority] ?? RANK.none);
    if (priority !== 0) return priority;
    if (a.target_date && b.target_date) return a.target_date.localeCompare(b.target_date);
    if (a.target_date) return -1;
    if (b.target_date) return 1;
    return 0;
  });
}

type SearchableQueueIssue = Pick<WorkQueueIssue, "projectId" | "stateGroup" | "priority" | "projectIdentifier" | "sequence_id" | "name" | "assignees">;

export function filterWorkQueue<T extends SearchableQueueIssue>(
  issues: T[],
  { query, project, status, priority }: { query: string; project: string; status: string; priority: string },
): T[] {
  const needle = query.trim().toLowerCase();
  return issues.filter((issue) => {
    if (project !== "all" && issue.projectId !== project) return false;
    if (status !== "all" && issue.stateGroup !== status) return false;
    if (priority !== "all" && issue.priority !== priority) return false;
    return !needle || `${issue.projectIdentifier}-${issue.sequence_id} ${issue.name} ${issue.assignees.join(" ")}`
      .toLowerCase()
      .includes(needle);
  });
}

const DISPLAY_PAGE_SIZE = 25;

export function paginateWorkQueue<T>(issues: T[], requestedPage: number) {
  const total = issues.length;
  const pageCount = Math.max(1, Math.ceil(total / DISPLAY_PAGE_SIZE));
  const page = Math.min(Math.max(0, requestedPage), pageCount - 1);
  const offset = page * DISPLAY_PAGE_SIZE;
  const end = Math.min(offset + DISPLAY_PAGE_SIZE, total);
  return { page, pageCount, start: total ? offset + 1 : 0, end, rows: issues.slice(offset, end) };
}
