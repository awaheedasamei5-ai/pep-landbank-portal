"use client";

import { maskedPhone, type RecognitionLead } from './recognition';

export function ClientRecognition({ matches, onPick }: {
  matches: readonly RecognitionLead[];
  onPick: (lead: RecognitionLead) => void;
}) {
  if (!matches.length) return null;
  return (
    <div className="min-w-0 rounded-lg border border-border bg-card p-2 text-sm text-card-foreground">
      <p className="px-2 py-1 text-xs font-medium text-muted-foreground">Matching clients in this pipeline</p>
      <ul className="grid gap-1" aria-label="Matching clients">
        {matches.map((lead) => (
          <li key={lead.id} className="min-w-0">
            <button type="button" onClick={() => onPick(lead)}
              className="flex min-h-11 w-full cursor-pointer flex-col justify-center gap-0.5 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
              <span className="break-words font-medium">{lead.name}</span>
              <span className="break-words text-xs text-muted-foreground">
                {[maskedPhone(lead.contact), lead.clientNo, lead.plotType, lead.date].filter(Boolean).join(' · ')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
