type ReadStatus = { isSuccess: boolean; isError: boolean; isPaused: boolean };

export function visitRegisterReadiness(visits: ReadStatus, linkedPipeline?: ReadStatus) {
  if (visits.isError || visits.isPaused) return "visit-error";
  if (linkedPipeline?.isError || linkedPipeline?.isPaused) return "pipeline-error";
  if (!visits.isSuccess || (linkedPipeline && !linkedPipeline.isSuccess)) return "loading";
  return "ready";
}

export function visitRegisterScope(
  key: string | undefined,
  role: string | undefined,
  range: { from: string; to: string } | null,
  managerStaff: string | null,
) {
  return JSON.stringify([key, role, range?.from, range?.to, range ? managerStaff : null]);
}
