const pipeline = "/dashboard/pipeline";
const stages = ["1", "2A", "2B", "3", "4", "Lost"] as const;
export type DrilldownStage = (typeof stages)[number];
type BalanceFilter = "fully-paid" | "outstanding" | "";
export type PipelineRegisterSignal = "high-priority" | "allocation-ready";
export type HomeMetric = Exclude<BalanceFilter, ""> | "leads" | "complaints";

export function homeMetricHref(metric: HomeMetric): string {
  if (metric === "complaints") return "/dashboard/default/insights?metric=complaints";
  return metric === "leads" ? `${pipeline}?view=register` : `${pipeline}?balance=${metric}`;
}

export function pipelineGroupHref(mode: "team" | "stages", key: string): string {
  if (mode === "team") {
    if (key === "company") return "/dashboard/company-leads";
    return key ? `${pipeline}?${new URLSearchParams({agent:key})}` : pipeline;
  }
  const stage = pipelineStageFilter(key);
  return stage ? `${pipeline}?${new URLSearchParams({stage})}` : pipeline;
}

export function pipelineStageFilter(value: string | null): DrilldownStage | "" {
  return stages.find((stage) => stage === value) ?? "";
}

export function pipelineBalanceFilter(value: string | null): BalanceFilter {
  return value === "fully-paid" || value === "outstanding" ? value : "";
}

/** Keep only drill-down filters when moving between the register and a client. */
export function pipelineDrilldownSearch(search: Pick<URLSearchParams, "get">, isManager: boolean): string {
  const next = new URLSearchParams();
  const stage = pipelineStageFilter(search.get("stage"));
  const balance = pipelineBalanceFilter(search.get("balance"));
  const agent = isManager ? search.get("agent") : null;
  if (stage) next.set("stage", stage);
  if (agent) next.set("agent", agent);
  if (balance) next.set("balance", balance);
  return next.size ? `?${next}` : "";
}

export function pipelineRegisterSignal(value: string | null): PipelineRegisterSignal | "" {
  return value === "high-priority" || value === "allocation-ready" ? value : "";
}

export function matchesPipelineBalance(filter: BalanceFilter, total: number, paid: number): boolean {
  if (!filter) return true;
  return filter === "fully-paid" ? total > 0 && paid >= total : total > paid;
}

export function complaintRecordHref(id: string): string {
  return `/dashboard/complaints?${new URLSearchParams({complaint:id})}`;
}

/** Keep the client register selected when a Pipeline detail closes. */
export function pipelineRegisterSearch(search: Pick<URLSearchParams, "get">, isManager: boolean): string {
  const next = new URLSearchParams(pipelineDrilldownSearch(search, isManager));
  const signal = pipelineRegisterSignal(search.get("signal"));
  if (signal) {
    next.set("signal", signal);
    const report = search.get("report");
    if (report && /^\d{4}(?:-\d{2}(?:-\d{2}\.\.\d{4}-\d{2}-\d{2})?)?$/.test(report)) {
      next.set("report", report);
      if (search.get("balanceScope") === "added") next.set("balanceScope", "added");
    }
  }
  next.set("view", "register");
  return `?${next}`;
}
