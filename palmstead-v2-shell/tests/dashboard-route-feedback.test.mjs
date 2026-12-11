import assert from "node:assert/strict";
import test from "node:test";
import { dashboardNavigationTarget, shellPrefetch } from "../src/lib/palmstead/route-feedback.ts";
import { preserveRegisterScroll, registerTransitionKey } from "../src/lib/palmstead/register-transition.ts";
import { sidebarItems } from "../src/navigation/sidebar/sidebar-items.ts";
const home = "https://palmstead.example/dashboard/default";

test("workspace changes trigger feedback with meaningful queries retained", () => {
  assert.equal(dashboardNavigationTarget("/dashboard/operations?view=schedule&todo=example", home), "/dashboard/operations?view=schedule&todo=example");
  assert.equal(dashboardNavigationTarget("?metric=paid", home + "?metric=outstanding"), "/dashboard/default?metric=paid");
  assert.equal(dashboardNavigationTarget("/dashboard/announcements#announcement-example", home), "/dashboard/announcements");
});

test("anchors, same route, outside URLs, auth and unsupported URLs do not trigger progress", () => {
  for (const link of ["/dashboard/default", "#banner-1", "https://other.example/dashboard/pipeline", "mailto:support@example.test", "/auth/v2/login"]) {
    assert.equal(dashboardNavigationTarget(link, home), null, link);
  }
});

test("automatic prefetch is limited to permitted main workspaces", () => {
  for (const path of ["default", "operations", "pipeline", "site-visits"]) assert.equal(shellPrefetch("/dashboard/" + path), undefined);
  for (const path of ["finance", "pipeline/client-id", "operations?view=schedule", "settings"]) assert.equal(shellPrefetch("/dashboard/" + path), false);
  assert.equal(shellPrefetch("/dashboard/pipeline", false), false);
});

test("Plot Reconciliation is a separate screen, not a scroll-preserving record drawer", () => {
  assert.equal(registerTransitionKey("/dashboard/plots/reconciliation"), "/dashboard/plots/reconciliation");
  assert.equal(preserveRegisterScroll("/dashboard/plots", "/dashboard/plots/reconciliation", true), false);
  assert.equal(preserveRegisterScroll("/dashboard/plots", "/dashboard/plots/plot-id", true), true);
  assert.equal(preserveRegisterScroll("/dashboard/pipeline", "/dashboard/pipeline/lead-id", true), true);
  assert.equal(preserveRegisterScroll("/dashboard/pipeline", "/dashboard/pipeline/lead-id", false), false);
});

test("the sidebar links only to available dashboard features", () => {
  const items = sidebarItems.flatMap((group) => group.items);
  const links = items.flatMap((item) => item.subItems ?? [item]);
  assert.equal(links.some((item) => item.url === "/dashboard/coming-soon"), false);
  assert.ok(links.some((item) => item.id === "announcements" && item.url === "/dashboard/announcements"));
  assert.ok(links.some((item) => item.id === "staff-hub" && item.url === "/dashboard/staff-hub"));
});
