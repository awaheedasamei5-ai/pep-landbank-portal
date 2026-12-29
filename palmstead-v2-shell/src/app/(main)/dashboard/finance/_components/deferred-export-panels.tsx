"use client";

import { Component, lazy, type ReactNode, Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

const LazyPaymentsPanel = lazy(() => import("./payments-panel").then((module) => ({ default: module.PaymentsPanel })));
const LazyCommissionPanel = lazy(() => import("./commission-panel").then((module) => ({ default: module.CommissionPanel })));
const LazyPayrollPanel = lazy(() => import("./payroll-panel").then((module) => ({ default: module.PayrollPanel })));
const LazyReportsPanel = lazy(() => import("./reports-panel").then((module) => ({ default: module.ReportsPanel })));

// Radix mounts these only for their active tabs. A failed chunk must
// not leave the user looking at an indefinite loading placeholder.
class PanelLoadBoundary extends Component<{ children: ReactNode; name: string }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border border-border p-4">
          <p>{this.props.name} could not open. Reload this page to try again.</p>
          <Button type="button" variant="outline" onClick={() => window.location.reload()}>Reload {this.props.name.toLowerCase()}</Button>
        </div>
      );
    }
    return this.props.children;
  }
}

function DeferredPanel({ name, children }: { name: string; children: ReactNode }) {
  return (
    <PanelLoadBoundary name={name}>
      <Suspense fallback={<div role="status" className="flex flex-col gap-3"><p className="text-sm text-muted-foreground">Opening {name.toLowerCase()}…</p><Skeleton className="h-48 w-full" /></div>}>
        {children}
      </Suspense>
    </PanelLoadBoundary>
  );
}

export function DeferredPaymentsPanel() {
  return <DeferredPanel name="Payments"><LazyPaymentsPanel /></DeferredPanel>;
}

export function DeferredCommissionPanel() {
  return <DeferredPanel name="Commission"><LazyCommissionPanel /></DeferredPanel>;
}

export function DeferredPayrollPanel() {
  return <DeferredPanel name="Payroll"><LazyPayrollPanel /></DeferredPanel>;
}

export function DeferredReportsPanel() {
  return <DeferredPanel name="Reports"><LazyReportsPanel /></DeferredPanel>;
}
