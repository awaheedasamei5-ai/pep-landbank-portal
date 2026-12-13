"use client";

import { useEffect, type ReactNode } from "react";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAuthStore } from "@/stores/auth/auth-store";

import { usePortalTab } from "../../_components/portal-navigation";
import { useFinanceRealtime } from "./use-finance-realtime";

const tabs = [
  "overview", "payments", "installments", "expenses", "commission",
  "payroll", "transportation", "vaults", "reconciliation", "cash-counts", "cash-differences", "budgets", "requests",
  "vendors", "reports", "settings",
] as const;
type AccountingTab = (typeof tabs)[number];

const areas: {
  id: string;
  label: string;
  description: string;
  tabs: readonly AccountingTab[];
}[] = [
  {
    id: "overview", label: "Overview",
    description: "Collections, balances, expenses and pending decisions at a glance.",
    tabs: ["overview"],
  },
  {
    id: "income", label: "Client income",
    description: "Record client payments, follow monthly plans and calculate commission.",
    tabs: ["payments", "installments", "commission"],
  },
  {
    id: "spending", label: "Company spending",
    description: "Move a request through approval, funding, payment and retirement.",
    tabs: ["requests", "budgets", "vaults", "reconciliation", "cash-counts", "cash-differences", "expenses", "vendors", "transportation"],
  },
  {
    id: "payroll", label: "Payroll",
    description: "Prepare and review staff pay.",
    tabs: ["payroll"],
  },
  {
    id: "insights", label: "Reports & setup",
    description: "Review financial reports and manage Accounting rules.",
    tabs: ["reports", "settings"],
  },
];

const labels: Record<AccountingTab, string> = {
  overview: "Overview",
  payments: "Payments",
  installments: "Monthly plans",
  expenses: "Expenses",
  commission: "Commission",
  payroll: "Payroll",
  transportation: "Transportation",
  vaults: "Bank & cash vaults",
  reconciliation: "Bank reconciliation",
  "cash-counts": "Cash counts",
  "cash-differences": "Cash differences",
  budgets: "Budgets",
  requests: "Requests",
  vendors: "Vendors",
  reports: "Reports",
  settings: "Settings",
};

export function AccountingTabs({ children }: { children: ReactNode }) {
  const [value, select] = usePortalTab("tab", tabs, "overview");
  const isManager = useAuthStore((state) => state.profile?.role === "manager");
  const visibleTabs = (tab: AccountingTab) => isManager || (tab !== "payroll" && tab !== "settings");
  const restricted = !visibleTabs(value);
  const selected = restricted ? "overview" : value;
  const area = areas.find((entry) => entry.tabs.includes(selected)) ?? areas[0];
  const availableAreas = areas.filter((entry) => entry.tabs.some(visibleTabs));
  const areaTabs = area.tabs.filter(visibleTabs);

  useEffect(() => {
    if (restricted) select("overview");
  }, [restricted, select]);
  useFinanceRealtime();

  return (
    <Tabs value={selected} onValueChange={select} className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="max-w-full overflow-x-auto pb-1">
          <ToggleGroup
            type="single"
            value={area.id}
            onValueChange={(next) => {
              const destination = availableAreas.find((entry) => entry.id === next);
              if (destination) select(destination.tabs.find(visibleTabs) ?? "overview");
            }}
            size="sm"
            variant="outline"
            aria-label="Accounting work areas"
            className="min-w-max"
          >
            {availableAreas.map((entry) => (
              <ToggleGroupItem key={entry.id} value={entry.id} aria-label={entry.label}>
                {entry.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <p className="text-sm text-muted-foreground">{area.description}</p>
      </div>

      {areaTabs.length > 1 && (
        <div className="max-w-full overflow-x-auto pb-2">
          <TabsList variant="line" aria-label={`${area.label} sections`}>
            {areaTabs.map((tab) => (
              <TabsTrigger key={tab} value={tab}>{labels[tab]}</TabsTrigger>
            ))}
          </TabsList>
        </div>
      )}
      {children}
    </Tabs>
  );
}



