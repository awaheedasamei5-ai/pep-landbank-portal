"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ContractWorkspaceSections } from "@/webnext/features/contracts/components/ContractWorkspaceSections";
import { ContractPurchaserFields } from "@/webnext/features/contracts/components/ContractPurchaserFields";
import { ContractIndividualClauses } from "@/webnext/features/contracts/components/ContractIndividualClauses";
import { ContractPdfPreview } from "@/webnext/features/contracts/components/ContractPdfPreview";
import { buildContractOfSalePdf, contractClauseOptions, loadContractFontBase64, type ContractSite } from "@/webnext/features/contracts/lib/contractPdf";
import { novaRoyalClauses } from "@/webnext/features/contracts/lib/novaRoyalLegal";
import { loadImageAsDataUri } from "@/webnext/shared/lib/image";
import { resolveContractPayment, type ContractPaymentPurpose } from "@/webnext/features/contracts/lib/contractPaymentBasis";
import type { Config, Lead, LeadKyc } from "@/webnext/types/domain";
import type { ContractClauseOverrides } from "@/webnext/features/contracts/lib/contractClauseOverrides";

const fictionalLandRecord = { lessor: "Fictional Family", representative: "Fictional Representative", title: "TEST-TITLE", deed: "TEST-DEED", lodgment: "TEST-LODGMENT" };
const demonstrationConfig = {
  ...novaRoyalClauses(fictionalLandRecord),
  quoteCompanyName: "Trulander JSF Limited",
  contractCompanyAddress: "Fictional company address",
  contractCeoName: "Demonstration Signatory",
} as Config;
const royalDemonstrationConfig = {
  ...demonstrationConfig,
  contractPreamble: "i. This fictional review assumes approximately {ACRES} acres in Royal Palm Enclave.\n\nii. Verify the real title documents separately before any issue.",
  contractTerms: demonstrationConfig.contractTerms.replaceAll("Nova Royale", "Royal Palm"),
};
type DemoInput = {
  estate: ContractSite; name: string; kyc: LeadKyc; total: string; paid: string;
  purpose: ContractPaymentPurpose; clauses: ContractClauseOverrides; source: "manual" | "ledger";
};
const seed: DemoInput = {
  estate: "nova-royal", name: "Fictional Purchaser", kyc: { address: "Fictional mailing address" },
  total: "40000", paid: "10000.25", purpose: "deposit", clauses: {}, source: "manual",
};
const fictionalLeadId = "demo-contract-review";

export function ContractReviewFixture() {
  const [entry, update] = useState(seed);
  const [saved, setSaved] = useState<DemoInput | null>(null);
  const [preview, setPreview] = useState<Uint8Array | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const payment = resolveContractPayment({
    agreedTotal: entry.total,
    leadId: entry.source === "ledger" ? fictionalLeadId : undefined,
    basis: entry.source === "manual"
      ? { kind: "manual", paidAmount: entry.paid, purpose: entry.purpose }
      : {
        kind: "ledger", purpose: entry.purpose,
        snapshot: { leadId: fictionalLeadId, completeness: "verified", checkedAt: "2026-12-17T10:00:00.000Z", leadPaidTotal: "10000.25",
          rows: [{ id: "fictional-payment", leadId: fictionalLeadId, amount: "10000.25", status: "approved" }] },
      },
  });
  async function review() {
    if (working || payment.kind !== "ready" || !entry.name.trim()) return;
    setError(""); setWorking(true);
    try {
      const lead = {
        id: fictionalLeadId, agent: "fixture", name: entry.name, address: entry.kyc.address ?? "",
        contact: "", date: "2026-12-17", plotType: "Full Plot", noPlots: 1, unitPrice: payment.totalPesewas / 100,
        paymentPlan: "Full Payment", amtPaid: payment.paidPesewas / 100,
        grandTotal: payment.totalPesewas / 100, netTotal: payment.totalPesewas / 100, discount: 0,
        stage: "2A", kyc: entry.kyc,
      } satisfies Lead;
      const [cover, mark, font] = await Promise.all([
        loadImageAsDataUri(entry.estate === "nova-royal" ? "/contract-cover-nova.jpg" : "/contract-cover.jpg"),
        loadImageAsDataUri("/trulander-wordmark.png"),
        loadContractFontBase64(),
      ]);
      // Royal Palm's production legal wording is configuration, not a demo
      // source. Use the same rendering rules with representative test clauses.
      const config = entry.estate === "nova-royal" ? demonstrationConfig : royalDemonstrationConfig;
      const pdf = buildContractOfSalePdf(lead, config, cover, mark, 0.16, font,
        entry.estate === "nova-royal" ? fictionalLandRecord : undefined, undefined, entry.clauses, {payment});
      for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
        pdf.setPage(page).setFont("helvetica","bold").setFontSize(11).setTextColor(158,24,24);
        pdf.setFillColor(255,255,255).rect(39,2,132,8,"F");
        pdf.text("FICTIONAL REVIEW ONLY · NOT FOR ISSUE",105,7.5,{align:"center"});
      }
      const bytes = new Uint8Array(pdf.output("arraybuffer"));
      setPreview(bytes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The fictional PDF could not be prepared.");
    } finally { setWorking(false); }
  }
  const clauseConfig = entry.estate === "nova-royal" ? demonstrationConfig : royalDemonstrationConfig;
  return <main className="mx-auto max-w-5xl space-y-5 p-3 sm:p-8">
    <header className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Palmstead · Protected review</p>
      <h1 className="text-2xl font-semibold">Contract of Sale</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">Test both estates with fictional details. Do not enter real client information. Drafts here are simulated for this tab; no Pipeline, Finance, live draft, or Vault records are accessed.</p>
    </header>
    <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
      <Button type="button" variant="outline" onClick={() => { setSaved(structuredClone(entry)); setNotice("Fictional draft kept in this tab."); }}>Save as draft</Button>
      <Button type="button" variant="outline" disabled={!saved} onClick={() => { if (saved) update(structuredClone(saved)); setNotice("Fictional draft resumed."); }}>Resume draft</Button>
      {notice && <p role="status" className="text-sm">{notice}</p>}
    </div>
    <ContractWorkspaceSections sections={[
      { id:"estate",title:"Estate & plots",description:"Choose which estate's flow to review.",content:<Label className="grid max-w-sm gap-2">Estate
        <select className="min-h-12 rounded-md border bg-background p-2" value={entry.estate} onChange={(event) => update({...entry, estate:event.target.value as ContractSite, clauses:{}})}>
          <option value="nova-royal">Nova Royale Enclave</option><option value="royal-palm">Royal Palm Enclave</option>
        </select>
      </Label> },
      { id:"purchaser",title:"Purchaser & KYC",description:"Try leaving incomplete details for later.",content:<div className="space-y-4">
        <Label className="grid max-w-sm gap-2">Purchaser legal name<Input value={entry.name} onChange={(event)=>update({...entry,name:event.target.value})} /></Label>
        <ContractPurchaserFields kyc={entry.kyc} onChange={(kyc)=>update({...entry,kyc})} />
      </div> },
      { id:"payment",title:"Price & payment",description:"Try the fictional ledger or enter a contract-only amount.",content:<div className="space-y-4">
        <div className="flex flex-wrap gap-2" aria-label="Payment source" role="group">
          <Button type="button" variant={entry.source==="ledger"?"default":"outline"} onClick={()=>update({...entry,source:"ledger",purpose:"deposit"})}>Fictional approved payment</Button>
          <Button type="button" variant={entry.source==="manual"?"default":"outline"} onClick={()=>update({...entry,source:"manual"})}>Enter amount for contract only</Button>
        </div>
        <Label className="grid max-w-sm gap-2">Agreed total (GHS)<Input inputMode="decimal" value={entry.total} onChange={(event)=>update({...entry,total:event.target.value})} /></Label>
        {entry.source==="manual" && <Label className="grid max-w-sm gap-2">Amount actually paid (GHS)<Input inputMode="decimal" value={entry.paid} onChange={(event)=>update({...entry,paid:event.target.value})} /></Label>}
        <Label className="grid max-w-sm gap-2">Describe a partial amount
          <select className="min-h-10 rounded-md border bg-background p-2" value={entry.purpose} onChange={(event)=>update({...entry,purpose:event.target.value as ContractPaymentPurpose})}>
            <option value="partial">Partial or automatic full payment</option><option value="deposit">Deposit</option><option value="installment">Instalment</option>
          </select>
        </Label>
        <p role="status" className="rounded-lg border p-3 text-sm">{payment.kind==="ready"?payment.summary:"Check the amounts and payment description before previewing."}</p>
      </div> },
      { id:"terms",title:"Clauses & review",description:"Find and amend a clause, then open the actual PDF viewer.",content:<div className="space-y-4">
        <ContractIndividualClauses key={entry.estate} clauses={contractClauseOptions(entry.estate,clauseConfig)} edits={entry.clauses} onChange={(clauses)=>update({...entry,clauses})} />
        <Button type="button" className="min-h-12" disabled={working || payment.kind!=="ready" || !entry.name.trim()} onClick={()=>void review()}>{working?"Preparing preview…":"Preview in Palmstead"}</Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div> }
    ]} />
    {preview && <ContractPdfPreview pdf={preview} filename="FICTIONAL-REVIEW-NOT-FOR-ISSUE.pdf" onClose={()=>setPreview(null)} />}
  </main>;
}
