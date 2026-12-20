import assert from "node:assert/strict";
import test from "node:test";
import { dailySalesProgress } from "../src/webnext/features/pipeline/lib/dailySalesProgress.ts";

const day = "2027-01-01";
const lead = (id, agent = "ada", date = day) => ({ id, agent, date });
const call = (id, leadId = "one", input = {}) => ({
  id, leadId, agentKey: "ada", action: "call", method: null, createdAt: "2027-01-01T00:10:00Z", ...input,
});
const count = (leads, activity, staffKey = "ada") => dailySalesProgress({ day, staffKey, leads, activity });

test("daily goal uses today's owned register records, not company, other staff or older records", () => {
  assert.deepEqual(count([lead("one"), lead("one"), lead("old", "ada", "2026-12-31"),
    lead("other", "ben"), lead("company", "company"), lead("undated", "ada", "")], []),
  { leads: 1, calls: 0, remaining: 9 });
});

test("actual lead count keeps growing after the goal without a negative remainder", () => {
  assert.deepEqual(count(Array.from({ length: 12 }, (_, i) => lead(String(i))), []),
    { leads: 12, calls: 0, remaining: 0 });
});

test("calls count only own logged call records on current personal Pipeline leads", () => {
  const leads = [lead("one"), lead("old", "ada", "2026-12-31"), lead("other", "ben"), lead("company", "company")];
  const activity = [
    call("a"), call("a"), call("older-client", "old"), call("outside", "other"), call("company", "company"),
    call("colleague", "one", { agentKey: "ben" }),
    call("whatsapp", "one", { action: "pipeline update", method: "WhatsApp" }),
    call("phone", "one", { action: "pipeline update", method: "Phone call" }),
    call("before", "one", { createdAt: "2026-12-31T23:59:59.999Z" }),
    call("tomorrow", "one", { createdAt: "2027-01-02T00:00:00Z" }),
    call("invalid", "one", { createdAt: "unknown" }), call("not-linked", null),
  ];
  assert.deepEqual(count(leads, activity), { leads: 1, calls: 3, remaining: 9 });
  assert.deepEqual(count(leads, activity, "ben"), { leads: 1, calls: 0, remaining: 9 });
});

test("an unselected or company workspace has no personal goal", () => {
  assert.equal(count([lead("one")], [call("a")], ""), null);
  assert.equal(count([lead("one", "company")], [], "company"), null);
});

test("a complete empty personal scope has a real zero, not a missing total", () => {
  assert.deepEqual(count([], []), { leads: 0, calls: 0, remaining: 10 });
});
