/* Run the app on 127.0.0.1:21720 with fake Supabase at 127.0.0.1:21721.
 * This test blocks all traffic except the local app; API records live only inside the fixture.
 */
const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");
const app = new URL(process.env.PALMSTEAD_PIPELINE_ORIGIN || "http://127.0.0.1:21720");
const api = new URL(process.env.PALMSTEAD_PIPELINE_API || "http://127.0.0.1:21721");
assert.equal(app.hostname, "127.0.0.1");
assert.equal(api.hostname, "127.0.0.1");
assert.notEqual(app.origin, api.origin);
const id = (number) => "ca101010-1234-4abc-8010-" + String(number).padStart(12, "0");
const actors = [
  { id: id(1), agent_key: "call-fixture-staff", name: "Fictional staff", role: "agent", active: true, email: "staff@example.test" },
  { id: id(2), agent_key: "call-fixture-manager", name: "Fictional manager", role: "manager", active: true, email: "manager@example.test" },
];
const leads = [
  { id: id(101), agent_key: actors[0].agent_key, name: "Aster call fixture" },
  { id: id(102), agent_key: "company", name: "Company call fixture" },
  { id: id(103), agent_key: "unrelated-fixture", name: "Other client fixture" },
].map((lead) => ({ ...lead, date_added: "2026-01-01", status: "Active", contact: "0000000000", stage: "1" }));

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PALMSTEAD_PIPELINE_CHROMIUM || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking"],
  });
  try {
    for (const actor of actors) {
      const manager = actor.role === "manager";
      const context = await browser.newContext({
        viewport: manager ? { width: 1340, height: 880 } : { width: 320, height: 760 },
        timezoneId: "Pacific/Auckland",
        reducedMotion: "reduce",
        serviceWorkers: "block",
      });
      const expires = Math.floor(Date.now() / 1000) + 3600;
      const token = ["eyJhbGciOiJIUzI1NiJ9", Buffer.from(JSON.stringify({ exp: expires, sub: actor.id, role: "authenticated" })).toString("base64url"), "fixture"].join(".");
      const session = { access_token: token, refresh_token: "fixture", expires_at: expires, token_type: "bearer",
        user: { id: actor.id, email: actor.email, role: "authenticated", aud: "authenticated", app_metadata: {}, user_metadata: {} } };
      const legacy = {
        id: id(201), lead_id: leads[0].id, client: leads[0].name, agent_key: actors[0].agent_key,
        action: "Call", method: "Phone", created_at: "2026-01-06T00:09:00+01:00", note: "Legacy fixture note",
      };
      const saved = [legacy];
      const writes = [];
      await context.addInitScript(({ session, actor }) => {
        localStorage.setItem("sb-127-auth-token", JSON.stringify(session));
        localStorage.setItem("palmstead_v2_session", JSON.stringify({
          state: { profile: { key: actor.agent_key, name: actor.name, role: actor.role, active: true } }, version: 0,
        }));
      }, { session, actor });
      await context.routeWebSocket((url) => url.origin === api.origin.replace("http:", "ws:"), (socket) => socket.close());
      await context.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === app.origin) return ["GET", "HEAD"].includes(request.method()) ? route.continue() : route.abort();
        if (url.origin !== api.origin) return route.abort();
        const cors = { "access-control-allow-origin": app.origin, "access-control-allow-headers": "*",
          "access-control-allow-methods": "GET,POST,PATCH,OPTIONS", "access-control-expose-headers": "content-range" };
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        const send = (json, status = 200, headers = {}) => route.fulfill({ json, status, headers: { ...cors, ...headers } });
        const object = request.headers().accept?.includes("vnd.pgrst.object");
        const table = url.pathname.split("/").at(-1);
        if (url.pathname === "/auth/v1/user") return send(session.user);
        if (table === "has_permission") return send(true);
        if (table === "profiles" && request.method() === "PATCH") return route.fulfill({ status: 204, headers: cors });
        if (table === "activity_log" && request.method() === "POST") {
          const payload = request.postDataJSON();
          writes.push(payload);
          const row = { ...payload, id: id(201 + writes.length), created_at: "2026-01-08T09:00:00Z" };
          saved.push(row);
          return send(row, 201);
        }
        if (request.method() !== "GET") return send({ message: "Fixture blocks writes" }, 405);
        const visible = (rows) => {
          if (object) return send(rows[0] ?? null);
          const count = (request.headers().prefer ?? "").includes("count=exact") ? rows.length : "*";
          return send(rows, 200, { "content-range": (rows.length ? "0-" + (rows.length - 1) : "*") + "/" + count });
        };
        if (table === "profiles") return visible(url.searchParams.has("id") ? [actor] : actors);
        if (table === "app_config" && object) return send({});
        if (table === "leads") {
          const owner = url.searchParams.get("agent_key");
          return visible(leads.filter((row) => !owner || owner === "eq." + row.agent_key));
        }
        if (table === "activity_log") {
          const pool = url.searchParams.get("lead_id") ?? "";
          return visible(saved.filter((row) => pool.includes(row.lead_id) && (manager || row.agent_key === actor.agent_key)));
        }
        return visible([]);
      });
      const page = await context.newPage();
      await page.goto(new URL("/dashboard/pipeline/calls", app).toString(), { timeout: 70000 });
      await expect(page.getByRole("heading", { name: "Call Log", exact: true })).toBeVisible({ timeout: 25000 });
      const history = manager ? page.getByRole("table") : page.getByRole("list", { name: "Contact history" });
      await expect(history.getByText("Call time not recorded", { exact: true })).toBeVisible({ timeout: 25000 });
      await expect(page.locator('time[datetime="2026-01-06T00:09:00+01:00"]:visible')).toHaveText("5 Jan 2026, 23:09");
      await page.getByRole("button", { name: "Log a call", exact: true }).click();
      await page.getByRole("option", { name: /Aster call fixture/i }).click();
      const dialog = page.getByRole("dialog", { name: /Log contact.*Aster call fixture/ });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Log call", exact: true }).click();
      await expect(dialog.getByRole("alert")).toHaveText("Enter a valid call date, start time and end time.");
      assert.equal(writes.length, 0);
      await dialog.getByLabel("Call date", { exact: true }).fill("2026-01-06");
      await dialog.getByLabel("Start time", { exact: true }).fill("23:50");
      await dialog.getByLabel("End time", { exact: true }).fill("00:08");
      await dialog.getByRole("button", { name: "Log call", exact: true }).click();
      await expect(dialog.getByRole("alert")).toContainText("can’t be before the start");
      assert.equal(writes.length, 0);
      await dialog.getByLabel("Call ended on a different date").check();
      await dialog.getByLabel("End date", { exact: true }).fill("2026-01-07");
      await expect(dialog.locator("output")).toHaveText("18 min");
      await dialog.getByRole("button", { name: "Log call", exact: true }).click();
      await expect(dialog).toBeHidden();
      assert.equal(writes.length, 1);
      assert.equal(writes[0].call_started_at, "2026-01-06T23:50:00.000Z");
      assert.equal(writes[0].call_ended_at, "2026-01-07T00:08:00.000Z");
      assert.ok(!("created_at" in writes[0]));
      await expect(history.getByText("18 min · Staff-reported · Ghana time", { exact: true })).toBeVisible();
      await expect(page.locator('time[datetime="2026-01-08T09:00:00Z"]:visible')).toHaveText("8 Jan 2026, 09:00");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      console.log(`PASS ${actor.role}: legacy save time, invalid and overnight input, verified timing payload and refreshed history`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
