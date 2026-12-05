import { createClient } from "npm:@supabase/supabase-js@2.116.0";
import { smsLaunchCutoff } from "../_shared/siteVisitSmsLaunch.ts";
import { classifyProviderResponse } from "../process-leave-sms-outbox/delivery.ts";

const link = "https://palmstead-v2-shell.vercel.app/dashboard/site-visits/duties";

type Notice = {
  duty_id: string; recipient_id: string; notice_kind: "assigned" | "cancelled";
  duty_date: string; slot_time: string;
};

Deno.serve(async (request) => {
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
  const secret = request.headers.get("x-internal-secret");
  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret || !url || !service) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const client = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });
  const verified = await client.rpc("verify_leave_sms_worker_token", { p_token: secret });
  if (verified.error || verified.data !== true) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (Deno.env.get("SITE_VISIT_AUTO_ROSTER_ENABLED") !== "true") {
    return Response.json({ processed: 0, smsEnabled: false });
  }
  const apply = await client.rpc("site_visit_apply_roster_changes", { p_limit: 20 });
  if (apply.error) return Response.json({ error: "Roster reconciliation failed" }, { status: 503 });
  const provider = Deno.env.get("ARKESEL_API_KEY");
  const cutoff = smsLaunchCutoff(Deno.env.get("SITE_VISIT_SMS_NOT_BEFORE"));
  if (Deno.env.get("SITE_VISIT_AUTO_DUTY_SMS_ENABLED") !== "true" || !provider || !cutoff) {
    return Response.json({ processed: apply.data, smsEnabled: false });
  }
  const claim = await client.rpc("site_visit_claim_duty_notices_since", { p_not_before: cutoff, p_limit: 4 });
  if (claim.error) return Response.json({ error: "Unable to claim duty notices" }, { status: 503 });

  let accepted = 0;
  let persistenceErrors = 0;
  for (const notice of (claim.data ?? []) as Notice[]) {
    let status: "accepted" | "failed" | "uncertain" | "cancelled" = "uncertain";
    let providerReference: string | null = null;
    try {
      const [staff, duty] = await Promise.all([
        client.from("profiles").select("active,phone").eq("id", notice.recipient_id).single(),
        client.from("site_visit_manager_duties").select("manager_id,status").eq("id",notice.duty_id).single(),
      ]);
      const raw = (staff.data?.phone ?? "").replace(/\D/g, "");
      const phone = /^0[25]\d{8}$/.test(raw) ? "233"+raw.slice(1) : /^233[25]\d{8}$/.test(raw) ? raw : null;
      if (!staff.error && !duty.error) {
        const requiredStatus = notice.notice_kind === "assigned" ? "scheduled" : "cancelled";
        const startsAt = Date.parse(`${notice.duty_date}T${notice.slot_time}:00Z`);
        if (!Number.isFinite(startsAt) || startsAt <= Date.now() ||
            !staff.data?.active || duty.data?.manager_id !== notice.recipient_id || duty.data?.status !== requiredStatus) {
          status = "cancelled";
        } else if (!phone) status = "failed";
        else {
          const message = notice.notice_kind === "assigned"
            ? `Palmstead: You're on Site Visit duty ${notice.duty_date} at ${notice.slot_time} Ghana time. ${link}`
            : `Palmstead: Your Site Visit duty on ${notice.duty_date} at ${notice.slot_time} is cancelled. ${link}`;
          const response = await fetch("https://sms.arkesel.com/api/v2/sms/send", {
            method: "POST", headers: { "api-key": provider, "Content-Type": "application/json" },
            body: JSON.stringify({ sender: "Palmstead", message, recipients: [phone] }),
            signal: AbortSignal.timeout(12_000),
          });
          const outcome = classifyProviderResponse(response.status, await response.json().catch(() => null), phone);
          // A bare 429 without a matching receipt is not proof of nonacceptance.
          // Keep it for reconciliation rather than sending a duplicate.
          status = outcome.status === "accepted" ? "accepted" :
            outcome.status === "failed" ? "failed" : "uncertain";
          providerReference = outcome.providerReference;
        }
      }
    } catch {
      // An unanswered request may have reached the provider. Do not resend.
    }
    const saved = await client.from("site_visit_auto_duty_notice_queue")
      .update({ status, provider_reference: providerReference })
      .eq("duty_id",notice.duty_id).eq("notice_kind",notice.notice_kind).eq("status","sending");
    if (saved.error) persistenceErrors += 1;
    else if (status === "accepted") accepted += 1;
  }
  return Response.json({ processed: apply.data, providerAccepted: accepted, persistenceErrors }, { status: persistenceErrors ? 503 : 200 });
});
