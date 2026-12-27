import { createSamplePdfSingleFlight } from "../src/webnext/features/contracts/lib/contractSampleSingleFlight.ts";
import assert from "node:assert/strict";
import test from "node:test";
test("concurrent requests for the same estate share one render, distinct estates do not", async () => {
  const calls = [];
  const deferred = new Map();
  const load = createSamplePdfSingleFlight(estate => {
    calls.push(estate);
    return new Promise(resolve => deferred.set(estate, resolve));
  });
  const royal = Array.from({length: 1000}, () => load("royal-palm"));
  const nova = Array.from({length: 1000}, () => load("nova-royal"));
  await Promise.resolve();
  assert.deepEqual(calls, ["royal-palm", "nova-royal"]);
  const royalBytes = new Uint8Array([1, 2]).buffer;
  const novaBytes = new Uint8Array([3, 4]).buffer;
  deferred.get("royal-palm")(royalBytes);
  deferred.get("nova-royal")(novaBytes);
  assert.ok((await Promise.all(royal)).every(bytes => bytes === royalBytes));
  assert.ok((await Promise.all(nova)).every(bytes => bytes === novaBytes));
  const fresh = load("royal-palm");
  await Promise.resolve();
  assert.deepEqual(calls, ["royal-palm", "nova-royal", "royal-palm"]);
  deferred.get("royal-palm")(royalBytes);
  await fresh;
});
test("failed render is shared but not retained; next request retries", async () => {
  let calls = 0;
  const load = createSamplePdfSingleFlight(async () => {
    if (++calls === 1) throw new Error("fictional render failure");
    return new Uint8Array([5]).buffer;
  });
  const results = await Promise.allSettled([load("royal-palm"), load("royal-palm")]);
  assert.equal(calls, 1);
  assert.ok(results.every(r => r.status === "rejected"));
  assert.equal(new Uint8Array(await load("royal-palm"))[0], 5);
  assert.equal(calls, 2);
});
test("response bodies from shared bytes remain independently readable", async () => {
  const load = createSamplePdfSingleFlight(async () => new Uint8Array([8,9]).buffer);
  const bytes = await Promise.all([load("nova-royal"), load("nova-royal")]);
  const one = new Response(bytes[0]);
  const two = new Response(bytes[1]);
  assert.deepEqual(new Uint8Array(await one.arrayBuffer()), new Uint8Array([8,9]));
  assert.deepEqual(new Uint8Array(await two.arrayBuffer()), new Uint8Array([8,9]));
});
