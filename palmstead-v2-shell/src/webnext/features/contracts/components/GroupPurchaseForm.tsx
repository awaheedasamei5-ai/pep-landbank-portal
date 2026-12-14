"use client";
import { useState } from "react";
import { FileDown, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfig } from "../../manager/hooks/useConfigSettings";
import { prepareGroupContractPdf } from "../lib/contractPdf";
import { MAX_GROUP_PLOTS, MAX_MEMBERS_PER_PLOT, type GroupMember, type PlotPurchase } from "../lib/contractGroupPurchase";

type Row = PlotPurchase & { key: number };
const blankMember = (): GroupMember => ({ name: "", ghanaCard: "" });
const blankRow = (key: number): Row => ({ key, plot: "", address: "", members: [blankMember()] });

export function GroupPurchaseForm() {
  const { data: config } = useConfig();
  const [rows, setRows] = useState<Row[]>(() => [blankRow(1)]);
  const [nextKey, setNextKey] = useState(2);
  const [representative, setRepresentative] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [surveyPlanNumber, setSurveyPlanNumber] = useState("");
  const [totalAcres, setAcres] = useState("");
  const [agreedPrice, setPrice] = useState("");
  const [contactPhone, setPhone] = useState("");
  const [contactEmail, setEmail] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const update = (key: number, fn: (row: Row) => Row) => {
    setRows(previous => previous.map(row => row.key === key ? fn(row) : row));
    setConfirmed(false);
  };
  const changeMember = (key: number, index: number, field: keyof GroupMember, value: string) => {
    update(key, row => ({ ...row, members: row.members.map((member, i) => i === index ? { ...member, [field]: value } : member) }));
  };
  const remove = () => { setRepresentative(""); setConfirmed(false); };

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!config || pending) return;
    setError(""); setPending(true);
    try {
      const pdf = await prepareGroupContractPdf({
        groups: rows, representative, authorityConfirmed: confirmed, totalAcres, agreedPrice, contactPhone, contactEmail, surveyPlanNumber,
      }, config);
      pdf.save("Nova-Royale-Enclave-Group-Contract.pdf");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The contract could not be prepared.");
    } finally { setPending(false); }
  }

  return <Card>
    <CardHeader>
      <CardTitle>Nova Royale Enclave group purchase</CardTitle>
      <p className="text-sm text-muted-foreground">Add one entry per plot. For a shared plot, list all its purchasers together. This form supports outright payments and downloads one PDF without saving purchaser IDs to PALMSTEAD or sending anything to clients.</p>
    </CardHeader>
    <CardContent>
      <form onSubmit={submit} className="space-y-5" autoComplete="off">
        {rows.map((row, rowIndex) => <fieldset key={row.key} className="min-w-0 space-y-3 rounded-lg border p-3 sm:p-4">
          <legend className="px-1 text-sm font-semibold">Plot {rowIndex + 1}</legend>
          <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
            <Label className="grid gap-2">Plot reference<Input required maxLength={16} value={row.plot} onChange={e => update(row.key, r => ({ ...r, plot: e.target.value }))} /></Label>
            <Label className="grid gap-2">Purchasing group address<Input required maxLength={130} value={row.address} onChange={e => update(row.key, r => ({ ...r, address: e.target.value }))} /></Label>
          </div>
          {row.members.map((member, memberIndex) => <div key={memberIndex} className="grid items-end gap-2 rounded-md bg-muted/30 p-3 sm:grid-cols-[1fr_1fr_auto]">
            <Label className="grid gap-2">Purchaser {memberIndex + 1} legal name<Input required maxLength={90} value={member.name} onChange={e => changeMember(row.key, memberIndex, "name", e.target.value)} /></Label>
            <Label className="grid gap-2">Ghana Card number<Input required maxLength={20} placeholder="GHA-000000000-0" value={member.ghanaCard} onChange={e => changeMember(row.key, memberIndex, "ghanaCard", e.target.value)} /></Label>
            <div className="flex flex-wrap items-center gap-2">
              <Label className="min-h-9 gap-2"><input type="radio" name="representative" disabled={!member.ghanaCard || !member.name} checked={Boolean(representative) && representative === member.ghanaCard} onChange={() => { setRepresentative(member.ghanaCard); setConfirmed(false); }} /> Representative</Label>
              {row.members.length > 1 && <Button type="button" size="icon" variant="ghost" aria-label={`Remove purchaser ${memberIndex + 1} from plot ${rowIndex + 1}`} onClick={() => { update(row.key, r => ({ ...r, members: r.members.filter((_, i) => i !== memberIndex) })); remove(); }}><Trash2 /></Button>}
            </div>
          </div>)}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={row.members.length >= MAX_MEMBERS_PER_PLOT} onClick={() => update(row.key, r => ({ ...r, members: [...r.members, blankMember()] }))}><Plus /> Add co-purchaser</Button>
            {rows.length > 1 && <Button type="button" size="sm" variant="ghost" onClick={() => { setRows(previous => previous.filter(r => r.key !== row.key)); remove(); }}>Remove plot {rowIndex + 1}</Button>}
          </div>
        </fieldset>)}
        <Button type="button" variant="outline" size="sm" disabled={rows.length >= MAX_GROUP_PLOTS} onClick={() => { setRows(previous => [...previous, blankRow(nextKey)]); setNextKey(k => k + 1); setConfirmed(false); }}><Plus /> Add another plot</Button>
        <div className="grid gap-3 sm:grid-cols-2">
          <Label className="grid gap-2">Surveyed total (acres)<Input required inputMode="decimal" value={totalAcres} onChange={e => setAcres(e.target.value)} /></Label>
          <Label className="grid gap-2">Agreed outright price (GHS)<Input required inputMode="decimal" value={agreedPrice} onChange={e => setPrice(e.target.value)} /></Label>
          <Label className="grid gap-2">Survey plan number (optional)<Input maxLength={30} autoCapitalize="characters" value={surveyPlanNumber} onChange={e => setSurveyPlanNumber(e.target.value)} /></Label>
          <Label className="grid gap-2">Contact phone (optional)<Input type="tel" value={contactPhone} onChange={e => setPhone(e.target.value)} /></Label>
          <Label className="grid gap-2">Contact email (optional)<Input type="email" value={contactEmail} onChange={e => setEmail(e.target.value)} /></Label>
        </div>
        <Label className="items-start gap-2 font-normal"><input className="mt-1" type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> I checked the purchasers’ names and Ghana Card details, and confirmed the named representative can act for the others.</Label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={!config || pending}><FileDown />{pending ? "Preparing PDF…" : "Download group contract PDF"}</Button>
      </form>
    </CardContent>
  </Card>;
}
