import { Clock3 } from "lucide-react";
import type { ActivityLogEntry } from "../../types/domain";
import { formatAccraLoggedAt, formatStaffReportedCallTiming, isCallActivity } from "../lib/callTiming";

export function CallTimingSummary({ entry }: { entry: ActivityLogEntry }) {
  const timing = formatStaffReportedCallTiming(entry.callStartedAt, entry.callEndedAt);
  const logged = formatAccraLoggedAt(entry.createdAt);
  const isCall = isCallActivity(entry);

  return (
    <div className="min-w-0 space-y-1 text-xs">
      {isCall &&
        (timing ? (
          <>
            <p className="flex flex-wrap items-center gap-x-1.5 font-medium text-foreground tabular-nums">
              <Clock3 className="size-3 shrink-0" aria-hidden="true" />
              <span>
                <span className="sr-only">Call start:</span>{" "}
                <time dateTime={entry.callStartedAt ?? undefined}>{timing.date}</time>
              </span>
              <span>
                <span aria-hidden="true">→ </span>
                <span className="sr-only">Call end:</span>
                <time dateTime={entry.callEndedAt ?? undefined}>{timing.end}</time>
              </span>
            </p>
            <p className="text-muted-foreground">{timing.duration} · Staff-reported · Ghana time</p>
          </>
        ) : (
          <p className="text-muted-foreground">Call time not recorded</p>
        ))}
      <p className="text-muted-foreground">
        {logged ? (
          <>
            Logged <time dateTime={entry.createdAt}>{logged}</time> · Ghana time
          </>
        ) : (
          "Logged time unavailable"
        )}
      </p>
    </div>
  );
}
