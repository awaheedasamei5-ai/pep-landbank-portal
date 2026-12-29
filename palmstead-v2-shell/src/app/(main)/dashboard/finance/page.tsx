import { PageHeader } from "@/components/page-header";
import { TabsContent } from "@/components/ui/tabs";

import { PortalBackLink } from "../_components/portal-navigation";
import { AccountingTabs } from "./_components/accounting-tabs";
import { BankReconciliationPanel } from "./_components/bank-reconciliation-panel";
import { CashCountsPanel } from "./_components/cash-counts-panel";
import { CashVariancePanel } from "./_components/cash-variance-panel";
import { BudgetsPanel } from "./_components/budgets-panel";
import { ExpensesPanel } from "./_components/expenses-panel";
import { MonthlyPlansPanel } from "./_components/monthly-plans-panel";
import { OverviewPanel } from "./_components/overview-panel";
import { DeferredCommissionPanel, DeferredPaymentsPanel, DeferredPayrollPanel, DeferredReportsPanel } from "./_components/deferred-export-panels";
import { RequestsPanel } from "./_components/requests-panel";
import { SettingsPanel } from "./_components/settings-panel";
import { TransportPanel } from "./_components/transport-panel";
import { VaultsPanel } from "./_components/vaults-panel";
import { VendorsPanel } from "./_components/vendors-panel";

// Real Accounting app (renamed from "Finance" -- docs/plans/05-accounting-app-blueprint.md
// Part B.1. Route stays /dashboard/finance so the real /receipt/:token
// links and any bookmarks keep working; only the display name changed.
// Overview/Payments/Expenses/Commission are real (04-finance-app-plan.md);
// Payroll/Settings/Reports are real (05-accounting-app-blueprint.md Part B.7/B.8/B.10).
export default function Page() {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <PortalBackLink fallback="/dashboard/default" skipSamePath />
      </div>
      <PageHeader
        title="Accounting"
        description="Client collections, budgets, requests, treasury, expenses and payroll."
      />

      <AccountingTabs>
        <TabsContent value="overview">
          <OverviewPanel />
        </TabsContent>

        <TabsContent value="payments">
          <DeferredPaymentsPanel />
        </TabsContent>

        <TabsContent value="installments">
          <MonthlyPlansPanel />
        </TabsContent>

        <TabsContent value="expenses">
          <ExpensesPanel />
        </TabsContent>

        <TabsContent value="commission">
          <DeferredCommissionPanel />
        </TabsContent>

        <TabsContent value="payroll">
          <DeferredPayrollPanel />
        </TabsContent>

        <TabsContent value="transportation">
          <TransportPanel />
        </TabsContent>

        <TabsContent value="vaults">
          <VaultsPanel />
        </TabsContent>

        <TabsContent value="reconciliation">
          <BankReconciliationPanel />
        </TabsContent>

        <TabsContent value="cash-counts">
          <CashCountsPanel />
        </TabsContent>

        <TabsContent value="cash-differences">
          <CashVariancePanel />
        </TabsContent>

        <TabsContent value="budgets">
          <BudgetsPanel />
        </TabsContent>

        <TabsContent value="requests">
          <RequestsPanel />
        </TabsContent>

        <TabsContent value="vendors">
          <VendorsPanel />
        </TabsContent>

        <TabsContent value="reports">
          <DeferredReportsPanel />
        </TabsContent>

        <TabsContent value="settings">
          <SettingsPanel />
        </TabsContent>
      </AccountingTabs>
    </div>
  );
}




