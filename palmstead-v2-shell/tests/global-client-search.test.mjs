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

test("whole normalized name wins over eight earlier partial names without auto-selecting duplicates", () => {
  const partials = Array.from({ length: 8 }, (_, i) => ({
    id: "partial-" + i, name: "Abena Ama Example " + i, contact: "020000000" + i,
  }));
  const sameName = { id: "same-name", name: "AMA   Example", contact: "0550000001" };
  assert.deepEqual(matchClients([...partials, local, sameName], "  ama example  "),
    [local, sameName, ...partials.slice(0, 6)]);
  assert.deepEqual(matchClients([...partials, sameName, local], "AMA   EXAMPLE"),
    [sameName, local]);
});

test("full Ghana phone variants rank before a longer containing value and retain explicit duplicates", () => {
  const partials = Array.from({ length: 8 }, (_, i) => ({
    id: "partial-phone-" + i, name: "Partial " + i, contact: "0241234567" + i,
  }));
  const samePhone = { id: "same-phone", name: "Another Example", contact: "+233 24 123 4567" };
  for (const q of ["0241234567", "+233 24 123 4567", "00233241234567", "241234567"]) {
    assert.deepEqual(matchClients([...partials, local, samePhone], q).slice(0, 2), [local, samePhone]);
  }
  // Partial digits have no full-number preference or automatic selection.
  assert.deepEqual(matchClients([...partials, local], "1234567"), partials);
});

test("same exact contact in a non-Ghana format ranks above a longer containing value", () => {
  const exact = { id: "foreign", name: "Foreign Example", contact: "+44 1234 567890" };
  const partial = { id: "longer", name: "Longer", contact: "4412345678901" };
  assert.deepEqual(matchClients([partial, exact], "+441234567890"), [exact, partial]);
});
