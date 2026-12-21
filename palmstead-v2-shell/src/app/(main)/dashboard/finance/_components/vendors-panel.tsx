"use client";

import { useState } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

import { readCompleteVendorRows, type VendorPaymentAmount, vendorPaidCents } from "./finance-vendor-completeness";
import { VendorBudgetClassification } from "./vendor-budget-classification";
import { VendorSettlementPanel } from "./vendor-settlement-panel";

type Vendor = {
  id: string;
  legal_name: string;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  tax_reference: string | null;
  status: string;
  created_by: string;
  activated_at: string | null;
};
type Bill = {
  id: string;
  vendor_id: string;
  vendor_name_snapshot: string | null;
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  category: string;
  description: string;
  amount: number;
  status: string;
  revision: number;
  created_by: string;
  approved_at: string | null;
};
type BillEvent = { id: number; actor_id: string; action: string; note: string; occurred_at: string };
type Person = { id: string; name: string };
const money = (value: number) => new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(value);
const validAmount = (value: string) => /^\d{1,12}(?:\.\d{1,2})?$/.test(value) && Number(value) > 0;

export function VendorsPanel() {
  const profile = useAuthStore((state) => state.profile);
  const manager = profile?.role === "manager";
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingRevision, setEditingRevision] = useState<number | null>(null);
  const [legalName, setLegalName] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [taxReference, setTaxReference] = useState("");
  const [vendorId, setVendorId] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [message, setMessage] = useState("");
  const [billSearch, setBillSearch] = useState("");
  const [billStatus, setBillStatus] = useState("all");
  const [billPage, setBillPage] = useState(0);

  const query = useQuery({
    queryKey: ["finance-vendor-bills", profile?.key],
    enabled: !!profile?.key && profile.active,
    queryFn: async () => {
      const sb = requireSupabase();
      const auth = await sb.auth.getUser();
      if (auth.error || !auth.data.user) throw new Error("Your session has expired. Please sign in again.");
      const [vendors, bills, roles, people] = await Promise.all([
        readCompleteVendorRows<Vendor>(
          "Vendors",
          async (from, to) =>
            sb
              .from("finance_vendors")
              .select(
                "id,legal_name,contact_name,contact_email,contact_phone,tax_reference,status,created_by,activated_at",
                { count: "exact" },
              )
              .order("legal_name")
              .order("id")
              .range(from, to),
          (row) => row.id,
        ),
        readCompleteVendorRows<Bill>(
          "Vendor bills",
          async (from, to) =>
            sb
              .from("finance_vendor_bills")
              .select(
                "id,vendor_id,vendor_name_snapshot,invoice_number,invoice_date,due_date,category,description,amount,status,revision,created_by,approved_at",
                { count: "exact" },
              )
              .order("due_date")
              .order("id")
              .range(from, to),
          (row) => row.id,
        ),
        sb
          .from("finance_role_assignments")
          .select("finance_role")
          .eq("profile_id", auth.data.user.id)
          .is("revoked_at", null),
        readCompleteVendorRows<Person>(
          "Staff names",
          async (from, to) =>
            sb.from("profiles").select("id,name", { count: "exact" }).eq("active", true).order("id").range(from, to),
          (row) => row.id,
        ),
      ]);
      if (roles.error) throw roles.error;
      const approvedIds = bills.filter((bill) => bill.status === "approved").map((bill) => bill.id);
      const paymentRows: VendorPaymentAmount[] = [];
      for (let index = 0; index < approvedIds.length; index += 40) {
        const ids = approvedIds.slice(index, index + 40);
        paymentRows.push(
          ...(await readCompleteVendorRows<VendorPaymentAmount>(
            "Vendor payments",
            async (from, to) =>
              sb
                .from("finance_vendor_payments")
                .select("id,bill_id,amount", { count: "exact" })
                .in("bill_id", ids)
                .order("id")
                .range(from, to),
            (row) => row.id,
          )),
        );
        if (paymentRows.length > 5_000)
          throw new Error("Vendor payments exceed the verified screen limit. Totals are withheld.");
      }
      const reversedIds = new Set<string>();
      for (let index = 0; index < paymentRows.length; index += 40) {
        const ids = paymentRows.slice(index, index + 40).map((payment) => payment.id);
        const reversals = await readCompleteVendorRows<{ payment_id: string }>(
          "Vendor payment reversals",
          async (from, to) =>
            sb
              .from("finance_vendor_payment_reversals")
              .select("payment_id", { count: "exact" })
              .in("payment_id", ids)
              .order("payment_id")
              .range(from, to),
          (row) => row.payment_id,
        );
        for (const reversal of reversals) reversedIds.add(reversal.payment_id);
      }
      const paidByBill = vendorPaidCents(bills, paymentRows, reversedIds);
      return {
        vendors,
        bills,
        roles: roles.data ?? [],
        people,
        userId: auth.data.user.id,
        paidByBill,
      };
    },
  });
  const history = useQuery({
    queryKey: ["finance-vendor-bill-history", selectedId],
    enabled: Boolean(selectedId),
    queryFn: async () => {
      const { data, error } = await requireSupabase()
        .from("finance_vendor_bill_events")
        .select("id,actor_id,action,note,occurred_at")
        .eq("bill_id", selectedId)
        .order("occurred_at");
      if (error) throw error;
      return (data ?? []) as BillEvent[];
    },
  });
  const mutation = useMutation({
    mutationFn: async (action: {
      kind: "vendor" | "activate" | "save" | "decide";
      id?: string;
      decision?: string;
      revision?: number;
    }) => {
      const sb = requireSupabase();
      const result = await (async () => {
        if (action.kind === "vendor")
          return sb.rpc("finance_create_vendor", {
            p_legal_name: legalName.trim(),
            p_contact_name: contactName.trim(),
            p_contact_email: contactEmail.trim(),
            p_contact_phone: contactPhone.trim(),
            p_tax_reference: taxReference.trim(),
          });
        if (action.kind === "activate") return sb.rpc("finance_activate_vendor", { p_vendor_id: action.id });
        if (action.kind === "save")
          return sb.rpc("finance_save_vendor_bill", {
            p_bill_id: editingId,
            p_vendor_id: vendorId,
            p_invoice_number: invoiceNumber.trim(),
            p_invoice_date: invoiceDate,
            p_due_date: dueDate,
            p_category: category.trim(),
            p_description: description.trim(),
            p_amount: Number(amount),
            p_expected_revision: editingRevision,
          });
        return sb.rpc("finance_decide_vendor_bill", {
          p_bill_id: action.id,
          p_action: action.decision,
          p_expected_revision: action.revision,
          p_note: decisionNote.trim(),
        });
      })();
      if (result.error) throw result.error;
      return { kind: action.kind, id: action.kind === "save" ? (result.data as string) : action.id };
    },
    onSuccess: async (result) => {
      await qc.invalidateQueries({ queryKey: ["finance-vendor-bills"] });
      await qc.invalidateQueries({ queryKey: ["finance-vendor-bill-history"] });
      await qc.invalidateQueries({ queryKey: ["finance-budget-coverage-exceptions"] });
      if (result.kind === "vendor") setMessage("Vendor sent to the Head of Finance for activation.");
      else if (result.kind === "save") setMessage("Bill draft saved. Review it before submitting.");
      else setMessage("Decision recorded.");
      if (result.kind === "vendor") {
        setLegalName("");
        setContactName("");
        setContactEmail("");
        setContactPhone("");
        setTaxReference("");
      }
      if (result.kind === "save") {
        setSelectedId(result.id ?? null);
        setEditingId(null);
        setEditingRevision(null);
        setInvoiceNumber("");
        setInvoiceDate("");
        setDueDate("");
        setCategory("");
        setDescription("");
        setAmount("");
      }
      setDecisionNote("");
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Could not complete the action."),
  });
  const data = query.data;
  const financeHead = data?.roles.some((role) => role.finance_role === "finance_head") ?? false;
  const clerk = manager || data?.roles.some((role) => role.finance_role === "finance_operator");
  const allowed = clerk || financeHead || data?.roles.some((role) => role.finance_role === "auditor");
  const selected = data?.bills.find((bill) => bill.id === selectedId) ?? null;
  const person = (id: string) => data?.people.find((item) => item.id === id)?.name ?? "Former staff member";
  const vendor = (id: string) => data?.vendors.find((item) => item.id === id)?.legal_name ?? "Vendor";
  const outstanding = (bill: Bill) =>
    Math.max(0, Math.round(Number(bill.amount) * 100) - (data?.paidByBill.get(bill.id) ?? 0));
  const approvedBills = data?.bills.filter((bill) => bill.status === "approved") ?? [];
  const openBills = approvedBills.filter((bill) => outstanding(bill) > 0);
  const overdueBills = openBills.filter((bill) => bill.due_date < new Date().toISOString().slice(0, 10));
  const searchTerm = billSearch.trim().toLowerCase();
  const filteredBills =
    data?.bills.filter(
      (bill) =>
        (billStatus === "all" || bill.status === billStatus) &&
        (!searchTerm ||
          [bill.vendor_name_snapshot || vendor(bill.vendor_id), bill.invoice_number, bill.category].some((value) =>
            value.toLowerCase().includes(searchTerm),
          )),
    ) ?? [];
  const billPageSize = 40;
  const currentBillPage = Math.min(billPage, Math.max(0, Math.ceil(filteredBills.length / billPageSize) - 1));
  const visibleBills = filteredBills.slice(currentBillPage * billPageSize, (currentBillPage + 1) * billPageSize);
  const decide = (decision: string) =>
    selected && mutation.mutate({ kind: "decide", id: selected.id, decision, revision: selected.revision });
  const startEdit = (bill: Bill) => {
    setSelectedId(bill.id);
    setEditingId(bill.id);
    setEditingRevision(bill.revision);
    setVendorId(bill.vendor_id);
    setInvoiceNumber(bill.invoice_number);
    setInvoiceDate(bill.invoice_date);
    setDueDate(bill.due_date);
    setCategory(bill.category);
    setDescription(bill.description);
    setAmount(String(bill.amount));
  };

  if (query.isSuccess && !allowed)
    return (
      <Card>
        <CardHeader>
          <CardTitle>Vendor payments</CardTitle>
          <CardDescription>Finance access is required to view vendor records and bills.</CardDescription>
        </CardHeader>
      </Card>
    );
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Vendor payments</CardTitle>
          <CardDescription>
            Register vendors, review bills, and record confirmed disbursements with private proof and vault postings.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {query.isLoading && <p className="text-muted-foreground text-sm">Loading vendors and bills…</p>}
          {query.isError && (
            <p role="alert" className="text-destructive text-sm">
              {query.error.message}
            </p>
          )}
          {message && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-lg border p-3">
              <p className="text-muted-foreground text-xs">Active vendors</p>
              <p className="font-semibold text-2xl">
                {data?.vendors.filter((v) => v.status === "active").length ?? "—"}
              </p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-muted-foreground text-xs">Awaiting Finance review</p>
              <p className="font-semibold text-2xl">
                {data?.bills.filter((b) => b.status === "submitted").length ?? "—"}
              </p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-muted-foreground text-xs">Unsettled bills</p>
              <p className="font-semibold text-2xl">{data ? openBills.length : "—"}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-muted-foreground text-xs">Overdue · outstanding</p>
              <p className="font-semibold text-xl tabular-nums">
                {data ? money(overdueBills.reduce((sum, bill) => sum + outstanding(bill), 0) / 100) : "—"}
              </p>
              <p className="text-muted-foreground text-xs">{overdueBills.length} unpaid bill(s) past due</p>
            </div>
          </div>
        </CardContent>
      </Card>
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(280px,0.9fr)_minmax(0,1.4fr)]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Vendor directory</CardTitle>
            <CardDescription>Management creates a vendor; a different Head of Finance activates it.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {manager && (
              <form
                className="grid gap-3 sm:grid-cols-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  mutation.mutate({ kind: "vendor" });
                }}
              >
                <div className="sm:col-span-2">
                  <Label htmlFor="vendor-legal-name">Legal name</Label>
                  <Input
                    id="vendor-legal-name"
                    value={legalName}
                    onChange={(event) => setLegalName(event.target.value)}
                    minLength={3}
                    maxLength={160}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="vendor-contact-name">Contact name</Label>
                  <Input
                    id="vendor-contact-name"
                    value={contactName}
                    onChange={(event) => setContactName(event.target.value)}
                    maxLength={120}
                  />
                </div>
                <div>
                  <Label htmlFor="vendor-contact-phone">Phone</Label>
                  <Input
                    id="vendor-contact-phone"
                    value={contactPhone}
                    onChange={(event) => setContactPhone(event.target.value)}
                    maxLength={40}
                  />
                </div>
                <div>
                  <Label htmlFor="vendor-contact-email">Email</Label>
                  <Input
                    id="vendor-contact-email"
                    type="email"
                    value={contactEmail}
                    onChange={(event) => setContactEmail(event.target.value)}
                    maxLength={180}
                  />
                </div>
                <div>
                  <Label htmlFor="vendor-tax-reference">Tax reference</Label>
                  <Input
                    id="vendor-tax-reference"
                    value={taxReference}
                    onChange={(event) => setTaxReference(event.target.value)}
                    maxLength={80}
                  />
                </div>
                <Button
                  className="sm:col-span-2 sm:justify-self-start"
                  disabled={mutation.isPending || legalName.trim().length < 3}
                >
                  Create vendor
                </Button>
              </form>
            )}
            <div className="flex flex-col gap-2">
              {data?.vendors.length === 0 && (
                <p className="text-muted-foreground text-sm">No vendors registered yet.</p>
              )}
              {data?.vendors.map((item) => (
                <div
                  key={item.id}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
                >
                  <div className="min-w-0">
                    <p className="break-words font-medium">{item.legal_name}</p>
                    <p className="text-muted-foreground text-xs capitalize">
                      {item.status} · {item.contact_name || "No contact"}
                    </p>
                  </div>
                  {financeHead && item.status === "pending" && item.created_by !== data.userId && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={mutation.isPending}
                      onClick={() => mutation.mutate({ kind: "activate", id: item.id })}
                    >
                      Activate
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
        <div className="flex min-w-0 flex-col gap-4">
          {clerk && (
            <Card>
              <CardHeader>
                <CardTitle>{editingId ? "Edit bill draft" : "New vendor bill"}</CardTitle>
                <CardDescription>
                  Use the vendor’s invoice reference and date. Duplicate references for that vendor are blocked.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  className="grid gap-3 sm:grid-cols-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    mutation.mutate({ kind: "save" });
                  }}
                >
                  <div className="sm:col-span-2">
                    <Label htmlFor="bill-vendor">Vendor</Label>
                    <select
                      id="bill-vendor"
                      className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      required
                      value={vendorId}
                      onChange={(event) => setVendorId(event.target.value)}
                    >
                      <option value="">Choose active vendor</option>
                      {data?.vendors
                        .filter((item) => item.status === "active")
                        .map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.legal_name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="bill-invoice-number">Vendor invoice number</Label>
                    <Input
                      id="bill-invoice-number"
                      value={invoiceNumber}
                      onChange={(event) => setInvoiceNumber(event.target.value)}
                      minLength={2}
                      maxLength={80}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="bill-category">Expense category</Label>
                    <Input
                      id="bill-category"
                      value={category}
                      onChange={(event) => setCategory(event.target.value)}
                      minLength={2}
                      maxLength={80}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="bill-invoice-date">Invoice date</Label>
                    <Input
                      id="bill-invoice-date"
                      type="date"
                      value={invoiceDate}
                      onChange={(event) => setInvoiceDate(event.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="bill-due-date">Due date</Label>
                    <Input
                      id="bill-due-date"
                      type="date"
                      min={invoiceDate}
                      value={dueDate}
                      onChange={(event) => setDueDate(event.target.value)}
                      required
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor="bill-description">What was supplied</Label>
                    <textarea
                      id="bill-description"
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-foreground text-sm"
                      rows={3}
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                      minLength={8}
                      maxLength={2000}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="bill-amount">Invoice total (GHS)</Label>
                    <Input
                      id="bill-amount"
                      value={amount}
                      onChange={(event) => setAmount(event.target.value)}
                      inputMode="decimal"
                      required
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <Button
                      disabled={
                        mutation.isPending || !vendorId || !validAmount(amount) || description.trim().length < 8
                      }
                    >
                      {editingId ? "Save changes" : "Save bill draft"}
                    </Button>
                    {editingId && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setEditingId(null);
                          setEditingRevision(null);
                        }}
                      >
                        Clear edit
                      </Button>
                    )}
                  </div>
                </form>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>Bill register</CardTitle>
              <CardDescription>
                Review queue and due dates. Approved totals remain unsettled until payment evidence and vault posting
                are linked.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex max-h-[26rem] flex-col gap-2 overflow-y-auto">
              {query.isSuccess && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    aria-label="Search vendor bills"
                    placeholder="Search vendor, invoice or category"
                    value={billSearch}
                    onChange={(event) => {
                      setBillSearch(event.target.value);
                      setBillPage(0);
                    }}
                  />
                  <select
                    aria-label="Filter vendor bills by status"
                    className="h-9 rounded-md border bg-background px-2 text-sm"
                    value={billStatus}
                    onChange={(event) => {
                      setBillStatus(event.target.value);
                      setBillPage(0);
                    }}
                  >
                    <option value="all">All statuses</option>
                    {["draft", "submitted", "approved", "rejected", "cancelled"].map((status) => (
                      <option key={status} value={status}>
                        {status.replaceAll("_", " ")}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {query.isSuccess && (
                <p className="text-muted-foreground text-xs" role="status">
                  {filteredBills.length === 0
                    ? "No bills match this view."
                    : `Showing ${currentBillPage * billPageSize + 1}–${currentBillPage * billPageSize + visibleBills.length} of ${filteredBills.length} matching bills · ${data?.bills.length ?? 0} verified in the register`}
                </p>
              )}
              {visibleBills.map((bill) => (
                <button
                  type="button"
                  key={bill.id}
                  aria-current={selectedId === bill.id ? "page" : undefined}
                  onClick={() => setSelectedId(bill.id)}
                  className="flex min-w-0 flex-col gap-1 rounded-lg border p-3 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="flex flex-wrap justify-between gap-2 font-medium">
                    <span className="min-w-0 break-words">
                      {bill.vendor_name_snapshot || vendor(bill.vendor_id)} · {bill.invoice_number}
                    </span>
                    <span className="tabular-nums">{money(Number(bill.amount))}</span>
                  </span>
                  <span className="text-muted-foreground text-xs capitalize">
                    Due {bill.due_date} · {bill.status.replaceAll("_", " ")}
                    {bill.status === "approved" && ` · ${money(outstanding(bill) / 100)} outstanding`}
                  </span>
                </button>
              ))}
              {filteredBills.length > billPageSize && (
                <div className="flex items-center justify-between gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={currentBillPage === 0}
                    onClick={() => setBillPage(currentBillPage - 1)}
                  >
                    Previous
                  </Button>
                  <span className="text-muted-foreground text-xs">
                    Page {currentBillPage + 1} of {Math.ceil(filteredBills.length / billPageSize)}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={(currentBillPage + 1) * billPageSize >= filteredBills.length}
                    onClick={() => setBillPage(currentBillPage + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Bill detail</CardTitle>
              <CardDescription>Creator, Finance decision and recorded history.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {!selected && <p className="text-muted-foreground text-sm">Select a bill to review its details.</p>}
              {selected && (
                <>
                  <div className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2">
                    <div>
                      <p className="text-muted-foreground text-xs">Vendor / invoice</p>
                      <p className="break-words font-medium">
                        {selected.vendor_name_snapshot || vendor(selected.vendor_id)} · {selected.invoice_number}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground text-xs">Status</p>
                      <p className="font-medium capitalize">{selected.status}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground text-xs">Invoice / due</p>
                      <p>
                        {selected.invoice_date} / {selected.due_date}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground text-xs">Total</p>
                      <p className="font-semibold tabular-nums">{money(Number(selected.amount))}</p>
                    </div>
                    <div className="sm:col-span-2">
                      <p className="text-muted-foreground text-xs">Description</p>
                      <p className="whitespace-pre-wrap break-words">{selected.description}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {clerk && selected.created_by === data?.userId && selected.status === "draft" && (
                      <>
                        <Button variant="outline" onClick={() => startEdit(selected)}>
                          Edit draft
                        </Button>
                        <Button disabled={mutation.isPending} onClick={() => decide("submit")}>
                          Submit for Finance review
                        </Button>
                        <Button variant="outline" disabled={mutation.isPending} onClick={() => decide("cancel")}>
                          Cancel draft
                        </Button>
                      </>
                    )}
                    {financeHead && selected.created_by !== data?.userId && selected.status === "submitted" && (
                      <Button disabled={mutation.isPending} onClick={() => decide("approve")}>
                        Approve for payment
                      </Button>
                    )}
                  </div>
                  {financeHead && selected.created_by !== data?.userId && selected.status === "submitted" && (
                    <div className="flex flex-wrap gap-2">
                      <div className="min-w-[180px] flex-1">
                        <Label htmlFor="vendor-decision-note">Decision note</Label>
                        <Input
                          id="vendor-decision-note"
                          value={decisionNote}
                          onChange={(event) => setDecisionNote(event.target.value)}
                          maxLength={500}
                        />
                      </div>
                      <Button
                        className="self-end"
                        variant="destructive"
                        disabled={mutation.isPending || decisionNote.trim().length < 3}
                        onClick={() => decide("reject")}
                      >
                        Reject bill
                      </Button>
                    </div>
                  )}
                  <div>
                    <h3 className="mb-2 font-medium">History</h3>
                    <ol className="flex flex-col gap-2">
                      {history.data?.map((event) => (
                        <li key={event.id} className="rounded-md border p-3 text-sm">
                          <span className="font-medium capitalize">{event.action}</span>
                          <span className="ml-2 text-muted-foreground">
                            by {person(event.actor_id)} · {new Date(event.occurred_at).toLocaleString()}
                          </span>
                          {event.note && <p className="mt-1 whitespace-pre-wrap break-words">{event.note}</p>}
                        </li>
                      ))}
                    </ol>
                  </div>
                  {selected.status === "approved" && data && (
                    <>
                      <VendorBudgetClassification
                        key={selected.id}
                        billId={selected.id}
                        financeHead={financeHead}
                        viewerId={data.userId}
                        invoiceDate={selected.invoice_date}
                        category={selected.category}
                      />
                      <VendorSettlementPanel
                        bill={selected}
                        vendorName={selected.vendor_name_snapshot || vendor(selected.vendor_id)}
                        financeHead={financeHead}
                        manager={manager}
                        userId={data.userId}
                        person={person}
                      />
                    </>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
