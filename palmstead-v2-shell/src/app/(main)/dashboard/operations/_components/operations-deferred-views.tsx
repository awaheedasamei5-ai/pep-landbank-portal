"use client";

import { Component, lazy, Suspense, type ReactNode } from "react";

const CommandCenter = lazy(() => import("./operations-command-center").then(({ OperationsCommandCenter }) => ({ default: OperationsCommandCenter })));

const views = {
  schedule: {
    label: "My Schedule",
    Screen: lazy(() => import("./my-schedule-screen").then(({ MyScheduleScreen }) => ({ default: MyScheduleScreen }))),
  },
  queue: {
    label: "Work Queue",
    Screen: lazy(() => import("./operations-work-queue-page").then(({ OperationsWorkQueuePage }) => ({ default: OperationsWorkQueuePage }))),
  },
  audit: {
    label: "Audit Log",
    Screen: lazy(() => import("./operations-audit-log").then(({ OperationsAuditLog }) => ({ default: OperationsAuditLog }))),
  },
  archive: {
    label: "Deleted",
    Screen: lazy(() => import("./operations-archive").then(({ OperationsArchive }) => ({ default: OperationsArchive }))),
  },
};

type PanelProps = { label: string; children: ReactNode };

class PanelBoundary extends Component<PanelProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    const { label, children } = this.props;
    if (this.state.failed) {
      return <p role="alert" className="rounded-lg border p-4 text-sm">{`Could not open ${label}. Reload this page or choose another Operations tab.`}</p>;
    }
    return (
      <Suspense fallback={<p role="status" className="min-h-32 rounded-lg border p-4 text-sm text-muted-foreground">{`Opening ${label}…`}</p>}>
        {children}
      </Suspense>
    );
  }
}

export function OperationsDeferredView({ view }: { view: keyof typeof views }) {
  const { label, Screen } = views[view];
  return <PanelBoundary key={view} label={label}><Screen /></PanelBoundary>;
}

export function DeferredOperationsCommandCenter({ onNewProject }: { onNewProject?: () => void }) {
  return (
    <PanelBoundary label="Overview charts">
      <CommandCenter onNewProject={onNewProject} />
    </PanelBoundary>
  );
}
