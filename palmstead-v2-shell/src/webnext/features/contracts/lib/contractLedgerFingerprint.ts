import { parseContractCediToPesewas, type ContractLedgerSnapshot } from "./contractPaymentBasis";

export async function fingerprintApprovedContractLedger(snapshot: ContractLedgerSnapshot): Promise<string> {
  if (snapshot.completeness !== "verified") throw new Error("The payment basis could not be verified.");
  const lines = snapshot.rows.flatMap((row) => {
    if (row.status !== "approved") return [];
    const id = row.id.toLowerCase();
    const amount = parseContractCediToPesewas(row.amount);
    if (row.leadId !== snapshot.leadId || row.voidedAt || !amount || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) {
      throw new Error("The approved payment record changed. Refresh Finance before issuing.");
    }
    return [id + ":" + amount];
  });
  lines.sort();
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(lines.join("\n")));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
