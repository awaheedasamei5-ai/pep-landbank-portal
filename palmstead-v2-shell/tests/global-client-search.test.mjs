import assert from "node:assert/strict";
import test from "node:test";

import { matchClients } from "../src/lib/palmstead/client-search.ts";

const local = { id: "local", name: "Ama Example", contact: "024 123 4567" };
const international = { id: "international", name: "Kojo Example", contact: "+233 (54) 555-0123" };
const blank = { id: "blank", name: "Esi Example", contact: "" };
const clients = [local, international, blank];

test("client search accepts Ghanaian country prefixes and common separators", () => {
  assert.deepEqual(matchClients(clients, "+233241234567"), [local]);
  assert.deepEqual(matchClients(clients, "00233 24 123 4567"), [local]);
  assert.deepEqual(matchClients(clients, "054-555-0123"), [international]);
  assert.deepEqual(matchClients(clients, "5550123"), [international]);
});

test("client search preserves name matching, excludes ambiguous input, and caps results", () => {
  assert.deepEqual(matchClients(clients, "  ESi "), [blank]);
  assert.deepEqual(matchClients(clients, "phone 0123"), []);
  assert.deepEqual(matchClients(clients, "+  "), []);
  assert.deepEqual(matchClients(clients, "4"), []);
  assert.deepEqual(matchClients(Array(12).fill(local), "Ama"), Array(8).fill(local));
});
