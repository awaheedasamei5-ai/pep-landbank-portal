"use client";

import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { LeadKyc } from "../../../types/domain";

const fields = [
  ["Personal and identity", [
    ["nationality", "Nationality"], ["occupation", "Occupation"], ["dob", "Date of birth", "date"],
    ["idType", "Identification type"], ["idNumber", "Identification number"], ["email", "Email", "email"],
    ["address", "Contract address"], ["location", "Location"],
  ]],
  ["Contact person", [
    ["contactName", "Name"], ["contactPhone", "Phone", "tel"], ["contactEmail", "Email", "email"],
    ["contactRelation", "Relationship"], ["contactAddress", "Address"],
  ]],
  ["Land-use declaration", [["landUsage", "Intended use"], ["landUsageDetail", "Details of intended use"]]],
] as const satisfies readonly [string, readonly [keyof LeadKyc, string, string?][]][];

export function ContractPurchaserFields({ kyc, onChange, disabled = false }: {
  kyc: LeadKyc;
  onChange: (kyc: LeadKyc) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return <div className="space-y-5">
    <p className="text-sm text-muted-foreground">These edits apply only to this contract. Leave information blank if you still need to verify it; do not guess.</p>
    {fields.map(([title, entries]) => <fieldset key={title} className="min-w-0 rounded-lg border p-3" disabled={disabled}>
      <legend className="px-1 text-sm font-semibold">{title}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {entries.map(([key, label, type]) => <div key={key} className="space-y-1">
          <Label htmlFor={id + key}>{label}</Label>
          {key === "idType" || key === "landUsage" ? (() => {
            const options = key === "idType" ? ["Voters", "Passport", "Ghana Card", "Driver's License"] : ["Residential", "Commercial"];
            const saved = kyc[key] ?? "";
            const value = key === "idType" && ["Voter's ID", "Voter ID"].includes(saved) ? "Voters" : saved;
            return <select className="min-h-10 w-full rounded-md border bg-background px-2" id={id + key} value={value} onChange={(event) => onChange({ ...kyc, [key]: event.target.value })}>
              <option value="">Not recorded</option>
              {value && !options.includes(value) && <option value={value}>{value} (on file)</option>}
              {options.map((option) => <option key={option} value={option}>{option === "Voters" ? "Voter ID" : option}</option>)}
            </select>;
          })() : <Input id={id + key} type={type ?? "text"} autoComplete="off" maxLength={key === "address" || key === "contactAddress" ? 240 : 120} value={kyc[key] ?? ""} onChange={(event) => onChange({ ...kyc, [key]: event.target.value })} />}
        </div>)}
      </div>
    </fieldset>)}
  </div>;
}
