"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ContractClauseOption, ContractClauseOverrides } from "../lib/contractClauseOverrides";

export function ContractIndividualClauses({ clauses, edits, onChange }: {
  clauses: readonly ContractClauseOption[];
  edits: ContractClauseOverrides;
  onChange: (edits: ContractClauseOverrides) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const matching = clauses.filter((clause) => (clause.marker + " " + clause.group + " " + clause.text).toLowerCase().includes(query.trim().toLowerCase()) || clause.id === selectedId);
  const active = clauses.find((clause) => clause.id === selectedId);
  const count = Object.keys(edits).length;
  function restore(key: string) {
    onChange(Object.fromEntries(Object.entries(edits).filter(([id]) => id !== key)));
  }
  return <div className="space-y-3 rounded-lg border p-3">
    <div>
      <p className="text-sm font-semibold">Clauses for this contract</p>
      <p className="text-sm text-muted-foreground">Edit one clause without changing the company template. Keep any placeholders in braces; Palmstead fills those from the estate record.</p>
    </div>
    <div className="grid gap-2 sm:grid-cols-2">
      <Label className="grid gap-1.5" htmlFor={id + "filter"}>Find by clause number or wording
        <Input id={id + "filter"} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="For example, 2.2.10" />
      </Label>
      <Label className="grid gap-1.5" htmlFor={id + "select"}>Clause
        <select id={id + "select"} aria-label="Contract clause" className="min-h-10 min-w-0 rounded-md border bg-background px-2" value={active?.id ?? ""} onChange={(event) => setSelectedId(event.target.value)}>
          <option value="">{matching.length ? "Select a clause" : "No matching clauses"}</option>
          {matching.map((clause) => <option key={clause.id} value={clause.id}>{clause.marker ? clause.marker + " " : ""}{clause.text.slice(0, 58)}{clause.text.length > 58 ? "…" : ""}{edits[clause.id] !== undefined ? " (edited)" : ""}</option>)}
        </select>
      </Label>
    </div>
    {active && <div className="space-y-2">
      <Label htmlFor={id + "wording"}>{active.marker ? `Clause ${active.marker} wording` : "Selected clause wording"}</Label>
      <textarea className="min-h-32 w-full rounded-md border bg-background p-2 text-sm" id={id + "wording"} value={edits[active.id] ?? active.text} maxLength={Math.max(1000, active.text.length + 100)} onChange={(event) => onChange({ ...edits, [active.id]: event.target.value })} />
      {edits[active.id] !== undefined && <>
        <details className="text-sm text-muted-foreground"><summary className="cursor-pointer">Compare with standard wording</summary><p className="mt-2">{active.text}</p></details>
        <Button type="button" variant="outline" onClick={() => restore(active.id)}>Restore this clause</Button>
      </>}
    </div>}
    <p role="status" className="text-xs text-muted-foreground">{count ? `${count} clause ${count === 1 ? "edit" : "edits"} for this contract` : "Company wording unchanged"}</p>
    {count > 0 && <Button type="button" variant="ghost" onClick={() => onChange({})}>Restore all standard clauses</Button>}
  </div>;
}
