// Liveness only: intentionally does not measure database, SMS, or AI health.
// A load balancer can call it without opening database connections or
// exposing configuration, deployment IDs, credentials, or customer data.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = {
  "Cache-Control": "no-store, max-age=0",
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
};

export function GET(): Response {
  return new Response('{"status":"ok"}', { status: 200, headers });
}

export function HEAD(): Response {
  return new Response(null, { status: 200, headers });
}
