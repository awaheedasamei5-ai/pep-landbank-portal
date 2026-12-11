"use client";

import { Component, lazy, Suspense, type ComponentProps, type ReactNode } from "react";

const Revenue = lazy(() => import("./revenue-area-chart").then(({ RevenueAreaChart }) => ({ default: RevenueAreaChart })));
const Pipeline = lazy(() => import("./traffic-donut-chart").then(({ TrafficDonutChart }) => ({ default: TrafficDonutChart })));

type ChartFrameProps = { kind: "collections" | "pipeline"; children: ReactNode };

function ChartStatus({ kind, failed = false }: { kind: ChartFrameProps["kind"]; failed?: boolean }) {
  return (
    <p role="status" className={`${kind === "collections" ? "h-[280px]" : "h-[240px]"} grid place-items-center text-center text-sm text-muted-foreground`}>
      {failed
        ? kind === "collections" ? "Chart unavailable. Open Collection amounts below." : "Chart unavailable. Pipeline figures are listed below."
        : `Loading ${kind} chart…`}
    </p>
  );
}

class ChartFrame extends Component<ChartFrameProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    const { kind, children } = this.props;
    if (this.state.failed) return <ChartStatus kind={kind} failed />;
    return <Suspense fallback={<ChartStatus kind={kind} />}>{children}</Suspense>;
  }
}

export function DeferredRevenueChart(props: ComponentProps<typeof Revenue>) {
  return <ChartFrame kind="collections"><Revenue {...props} /></ChartFrame>;
}

export function DeferredPipelineChart(props: ComponentProps<typeof Pipeline>) {
  return <ChartFrame kind="pipeline"><Pipeline {...props} /></ChartFrame>;
}
