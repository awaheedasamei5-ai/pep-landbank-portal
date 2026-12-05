import { createClient } from "npm:@supabase/supabase-js@2.116.0";
import { buildCompLeaveNotifications, type CompLeaveNotificationEvent } from "../_shared/siteVisitCompLeaveNotification.ts";
import { smsLaunchCutoff, accraToday } from "../_shared/siteVisitSmsLaunch.ts";
import { classifyProviderResponse } from "../process-leave-sms-outbox/delivery.ts";

type Notice = {
  id: string;
  request_id: string;
  recipient_id: string;
  notice_kind: "requested" | "approved";
};

const mobileNumber = (input: string | null): string | null => {
  const digits = (input ?? "").replace(/\D/g, "");
  if (/^0[235]\d{8}$/.test(digits)) return `233${digits.slice(1)}`;
  return /^233[235]\d{8}$/.test(digits) ? digits : null;
};

Deno.serve(async (request) => {
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
  const secret = request.headers.get("x-internal-secret");
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret || !url || !key) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const client = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const auth = await client.rpc("verify_leave_sms_worker_token", { p_token: secret });
  if (auth.error || auth.data !== true) return Response.json({ error: "Unauthorized" }, { status: 401 });
  // An explicit launch setting is required; deployment alone cannot send.
  const providerKey = Deno.env.get("ARKESEL_API_KEY");
  const cutoff = smsLaunchCutoff(Deno.env.get("SITE_VISIT_SMS_NOT_BEFORE"));
  if (Deno.env.get("SITE_VISIT_COMP_LEAVE_SMS_ENABLED") !== "true" || !providerKey || !cutoff) {
    return Response.json({ claimed: 0, smsEnabled: false });
  }
  const claim = await client.rpc("site_visit_comp_claim_leave_notices_since", { p_not_before: cutoff, p_limit: 4 });
  if (claim.error) return Response.json({ error: "Could not claim notices" }, { status: 500 });
  const notices = (claim.data ?? []) as Notice[];
  let updateFailures = 0;
  let providerAccepted = 0;

  for (const notice of notices) {
    let status: "cancelled" | "failed" | "accepted" | "uncertain" = "uncertain";
    let reference: string | null = null;
    try {
      const [requestRow, eventRow] = await Promise.all([
        client.from("site_visit_comp_leave_requests").select("manager_id,status,leave_date,report_evidence_required")
          .eq("id", notice.request_id).single(),
        client.from("site_visit_comp_leave_events").select("event_id:id::text,actor_id,event_type")
          .eq("request_id", notice.request_id).eq("event_type", notice.notice_kind).single(),
      ]);
      if (!requestRow.error && requestRow.data && !eventRow.error && eventRow.data &&
          typeof eventRow.data.event_id === "string") {
        const { data: people, error } = await client.from("profiles").select("id,active,role,phone")
          .in("id", [...new Set([notice.recipient_id, requestRow.data.manager_id, eventRow.data.actor_id])]);
        if (!error && people) {
          const event: CompLeaveNotificationEvent = {
            eventId: eventRow.data.event_id, eventType: eventRow.data.event_type, requestId: notice.request_id,
            requestStatus: requestRow.data.status, requesterId: requestRow.data.manager_id,
            actorId: eventRow.data.actor_id, evidenceBacked: requestRow.data.report_evidence_required,
            leaveDate: requestRow.data.leave_date,
          };
          const message = buildCompLeaveNotifications(event, people).find((row) => row.recipientId === notice.recipient_id);
          const phone = mobileNumber(people.find((p) => p.id === notice.recipient_id)?.phone ?? null);
          if (!message || event.leaveDate < accraToday()) status = "cancelled";
          else if (!phone) status = "failed";
          else {
            const res = await fetch("https://sms.arkesel.com/api/v2/sms/send", {
              method: "POST",
              headers: { "api-key": providerKey, "Content-Type": "application/json" },
              body: JSON.stringify({ sender: "Palmstead", message: message.body, recipients: [phone] }),
              signal: AbortSignal.timeout(12_000),
            });
            const outcome = classifyProviderResponse(res.status, await res.json().catch(() => null), phone);
            // A bare 429 without a matching receipt is not proof of nonacceptance.
            // Keep it for reconciliation rather than sending a duplicate.
            status = outcome.status === "accepted" ? "accepted" :
              outcome.status === "failed" ? "failed" : "uncertain";
            reference = outcome.providerReference;
          }
        }
      }
    } catch {
      // Keep uncertain attempts for reconciliation; never automatically resend.
    }
    const saved = await client.from("site_visit_comp_leave_notice_queue")
      .update({ status, provider_reference: reference }).eq("id", notice.id).eq("status", "sending");
    if (saved.error) updateFailures += 1;
    else if (status === "accepted") providerAccepted += 1;
  }
  return Response.json({ claimed: notices.length, providerAccepted, updateFailures }, { status: updateFailures ? 503 : 200 });
});
