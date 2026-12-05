const quickWorkspaces = new Set([
  "/dashboard/default",
  "/dashboard/operations",
  "/dashboard/pipeline",
  "/dashboard/site-visits",
]);

/** Only opt the busiest, accessible shell destinations into Next's bounded auto-prefetch. */
export function shellPrefetch(href: string, available = true): false | undefined {
  return available && quickWorkspaces.has(href) ? undefined : false;
}

/** Feedback is for same-origin workspace navigation, not in-page anchors or external links. */
export function dashboardNavigationTarget(href: string, current: string): string | null {
  try {
    const from = new URL(current);
    const to = new URL(href, from);
    const key = to.pathname + to.search;
    if (to.origin !== from.origin || !/^\/dashboard(?:\/|$)/.test(to.pathname)) return null;
    return key === from.pathname + from.search ? null : key;
  } catch {
    return null;
  }
}

export const dashboardNavigationEvent = "palmstead:workspace-navigation";

export function announceDashboardNavigation(href: string) {
  const target = dashboardNavigationTarget(href, window.location.href);
  if (target) window.dispatchEvent(new Event(dashboardNavigationEvent));
}
