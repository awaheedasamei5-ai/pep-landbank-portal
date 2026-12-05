// A preview of the leave evidence contract. In production the server must
// read these rows under its own transaction and verify the private file version.
export type EarnedDuty = {
  unitId: string;
  dutyId: string;
  managerId: string;
  date: string;
  verified: boolean;
  available: boolean;
  attendedVisitIds: readonly string[];
};

export type ArchivedVisitReport = {
  versionId: string;
  reportId: string;
  dutyId: string;
  authorId: string;
  archived: boolean;
  hasPrivatePdf: boolean;
  coveredAttendedVisitIds: readonly string[];
};

export type EvidencePair = readonly [
  { unitId: string; reportVersionId: string },
  { unitId: string; reportVersionId: string },
];

export function validateDutyLeaveEvidence(
  managerId: string,
  requested: EvidencePair,
  units: ReadonlyMap<string, EarnedDuty>,
  reports: ReadonlyMap<string, ArchivedVisitReport>,
): "valid" | "select_two" | "duty_unavailable" | "report_not_eligible" {
  if (!managerId || requested.length !== 2 || requested[0].unitId === requested[1].unitId ||
      requested[0].reportVersionId === requested[1].reportVersionId) return "select_two";

  const days = new Set<string>();
  const dutyIds = new Set<string>();
  const reportIds = new Set<string>();
  for (const selection of requested) {
    const unit = units.get(selection.unitId);
    if (!unit || unit.unitId !== selection.unitId || unit.managerId !== managerId || !unit.verified ||
        !unit.available || dutyIds.has(unit.dutyId) || days.has(unit.date) || !/^(\d{4})-\d{2}-\d{2}$/.test(unit.date)) {
      return "duty_unavailable";
    }
    const date = new Date(`${unit.date}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== unit.date ||
        (date.getUTCDay() !== 0 && date.getUTCDay() !== 6)) return "duty_unavailable";
    days.add(unit.date);
    dutyIds.add(unit.dutyId);

    const report = reports.get(selection.reportVersionId);
    if (!report || report.versionId !== selection.reportVersionId || report.dutyId !== unit.dutyId ||
        !report.reportId || reportIds.has(report.reportId) ||
        report.authorId !== managerId || !report.archived || !report.hasPrivatePdf ||
        !report.coveredAttendedVisitIds.some((id) => !!id && unit.attendedVisitIds.includes(id))) {
      return "report_not_eligible";
    }
    reportIds.add(report.reportId);
  }
  return "valid";
}
