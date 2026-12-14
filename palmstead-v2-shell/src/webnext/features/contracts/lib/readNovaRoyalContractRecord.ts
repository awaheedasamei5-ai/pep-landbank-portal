import { requireSupabase } from "@/lib/supabase.client";
import { readNovaRoyalLandRecord } from "./novaRoyalLegal";

export async function loadNovaRoyalContractRecord() {
  const { data: { session }, error } = await requireSupabase().auth.getSession();
  if (error || !session) throw new Error("Sign in to generate this contract.");
  const response = await fetch("/api/internal/nova-contract-record", {
    cache: "no-store",
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The Nova Royale Enclave legal record is unavailable.");
  return readNovaRoyalLandRecord(data);
}
