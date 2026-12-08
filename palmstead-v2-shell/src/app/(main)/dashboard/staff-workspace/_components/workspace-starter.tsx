"use client";

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";

import { emptyStarter, markWorkspaceSection, starterSteps, startWorkspaceTour, type StarterState, type StarterStep } from "./workspace-starter-model";

// The dashboard's verified-account QueryProvider owns this in-memory state.
// No backend, browser persistence, staff scoring, or company-wide ranking.
const starterKey = ["staff-workspace", "personal-starter"] as const;

export function WorkspaceStarter({ current, open }: { current: string; open: (section: StarterStep) => void }) {
  const cache = useQueryClient();
  const { data: state = emptyStarter } = useQuery({
    queryKey: starterKey, queryFn: () => emptyStarter, initialData: emptyStarter, enabled: false,
    staleTime: Number.POSITIVE_INFINITY, gcTime: Number.POSITIVE_INFINITY,
  });

  useEffect(() => {
    cache.setQueryData<StarterState>(starterKey, previous => markWorkspaceSection(previous ?? emptyStarter, current));
  }, [cache, current, state.started]);

  const done = state.explored.length;
  return (
    <section aria-labelledby="workspace-starter-title" className="mb-6 min-w-0 rounded-xl border border-teal-500/25 bg-card p-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-teal-500/10 text-teal-800 dark:text-teal-200"><Sparkles className="size-[18px]" aria-hidden="true" /></span>
          <div>
            <h2 id="workspace-starter-title" className="text-sm font-semibold">Workspace starter</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">An optional tour. Progress stays in this session and isn’t shared.</p>
          </div>
        </div>
        {!state.started && <Button type="button" size="sm" className="min-h-11" onClick={() => {
          cache.setQueryData<StarterState>(starterKey, previous => startWorkspaceTour(previous ?? emptyStarter, current));
        }}>Start tour</Button>}
        {state.started && <span className="rounded-full bg-teal-500/10 px-3 py-1 text-xs font-semibold text-teal-800 dark:text-teal-200" role="status">
          {done === starterSteps.length ? "Tour complete" : `${done} of ${starterSteps.length} explored`}
        </span>}
      </header>
      {state.started && <>
        <progress aria-label="Workspace tour progress" className="mt-3 block h-2 w-full accent-teal-600" max={starterSteps.length} value={done} />
        <ul className="mt-2 grid gap-2 sm:grid-cols-3">
          {starterSteps.map(step => {
            const explored = state.explored.includes(step.key);
            return <li key={step.key} className="min-w-0">
              <button type="button" className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg border px-2.5 text-left text-xs font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => open(step.key)}>
                {explored ? <Check className="size-4 shrink-0 text-teal-700 dark:text-teal-200" aria-hidden="true" /> : <span className="size-3 shrink-0 rounded-full border border-muted-foreground" aria-hidden="true" />}
                <span>{step.label}<span className="sr-only">{explored ? ", explored" : ", not explored"}</span></span>
              </button>
            </li>;
          })}
        </ul>
      </>}
    </section>
  );
}
