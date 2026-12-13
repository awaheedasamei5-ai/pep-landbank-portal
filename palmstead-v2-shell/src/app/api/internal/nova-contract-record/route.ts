import { createClient } from "@supabase/supabase-js";
import { readNovaRoyalLandRecord } from "@/webnext/features/contracts/lib/novaRoyalLegal";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0", Vary: "Authorization" };

export async function GET(request: Request) {
  const response = (data: object, status: number) => Response.json(data, { status, headers });
  const auth = request.headers.get("authorization");
  const match = auth?.match(/^Bearer ([A-Za-z0-9._-]{1,8192})$/i);
  if (!match) return response({ error: "Sign in to generate this contract." }, 401);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return response({ error: "Contract authorization is unavailable." }, 503);
  try {
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${match[1]}` } },
    });
    const { data: { user }, error } = await client.auth.getUser(match[1]);
    if (error || !user) return response({ error: "Sign in to generate this contract." }, 401);
    const [profile, permission] = await Promise.all([
      client.from("profiles").select("id,active,role").eq("id", user.id).maybeSingle(),
      client.rpc("has_permission", { p_key: "contracts.generate" }),
    ]);
    if (profile.error || permission.error) return response({ error: "Contract authorization is unavailable." }, 503);
    if (profile.data?.active !== true || !["manager", "agent"].includes(profile.data.role) || permission.data !== true) {
      return response({ error: "You don’t have access to generate contracts." }, 403);
    }
    return response(readNovaRoyalLandRecord(JSON.parse(process.env.NOVA_ROYAL_CONTRACT_RECORD ?? "null")), 200);
  } catch {
    return response({ error: "The Nova Royal Enclave legal record is unavailable." }, 503);
  }
}
