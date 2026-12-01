import { formatCallLogTimestamp } from "../lib/callLogTimestamp";

export const CALL_LOG_TIME_NOTE =
  "Logged at is when Palmstead saved the entry. Call details are staff-reported; the actual call time is not verified.";

export function CallLoggedAt({
  value,
  className,
  showLabel = true,
}: {
  value: string | null | undefined;
  className?: string;
  /** False when the enclosing table column already names the timestamp and zone. */
  showLabel?: boolean;
}) {
  const stamp = formatCallLogTimestamp(value);

  return (
    <span className={className}>
      {showLabel && "Logged at: "}
      {stamp ? (
        <>
          <time dateTime={stamp.dateTime}>{stamp.text}</time>
          {showLabel && " (Accra)"}
        </>
      ) : (
        "Time unknown"
      )}
    </span>
  );
}
