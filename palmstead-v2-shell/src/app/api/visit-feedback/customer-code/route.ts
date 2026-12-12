import { createClient } from "@supabase/supabase-js";
import { APP_ORIGIN } from "@/webnext/shared/lib/appOrigin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

const reply = (status: number) => Response.json(
  { status: status === 202 ? "received" : "unavailable" },
  { status, headers: { "Cache-Control": "no-store" } },
);
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function isSameOrigin(request: Request) {
  try {
    const origin = new URL(request.headers.get("origin") ?? "");
    if (origin.origin !== request.headers.get("origin") || origin.host !== request.headers.get("host")) return false;
    if (process.env.NODE_ENV === "development" && origin.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(origin.hostname)) return true;
    const configured = [new URL(APP_ORIGIN).origin];
    if (process.env.VERCEL_URL) configured.push(new URL("https://" + process.env.VERCEL_URL).origin);
    return origin.protocol === "https:" && configured.includes(origin.origin);
  } catch {
    return false;
  }
}

async function smallJson(request: Request): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    bytes += next.value.length;
    if (bytes > 640) { void reader.cancel(); throw new Error("Body too large"); }
    text += decoder.decode(next.value, { stream: true });
  }
  const data: unknown = JSON.parse(text + decoder.decode());
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid body");
  return data as Record<string, unknown>;
}

export async function POST(request: Request) {
  if (process.env.SVE_CUSTOMER_OTP_DISPATCH !== "pilot" ||
      process.env.NEXT_PUBLIC_SVE_SALES_FEEDBACK !== "true" ||
      process.env.NEXT_PUBLIC_SVE_CUSTOMER_CODE !== "true") return reply(503);
  if (!isSameOrigin(request) ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply(400);
  let body: Record<string, unknown>;
  try { body = await smallJson(request); } catch { return reply(400); }
  const { token, capability, version, mobile } = body;
  if (typeof token !== "string" || token.length < 16 || token.length > 128 ||
      typeof capability !== "string" || !/^[a-f0-9]{64}$/.test(capability) ||
      typeof version !== "string" || !uuid.test(version) ||
      typeof mobile !== "string" || !/^233[25][0-9]{8}$/.test(mobile)) return reply(400);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key || !anon) return reply(503);
  try {
    const db = createClient(url, key, options);
    const { data, error } = await db.rpc("reserve_sve_customer_code", {
      p_token: token, p_capability: capability, p_version: version, p_mobile: mobile,
    }).abortSignal(AbortSignal.timeout(4_000));
    if (!error && data === true) {
      const auth = createClient(url, anon, {
        ...options,
        global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(6_000) }) },
      });
      await auth.auth.signInWithOtp({ phone: "+" + mobile, options: { shouldCreateUser: false } });
    }
  } catch {
    // Same public response for unmatched, restricted and provider-failed attempts.
    // No raw input or provider error is written to application logs.
  }
  return reply(202);
}
