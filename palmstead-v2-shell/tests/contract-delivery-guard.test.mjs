import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";

const token = "0123456789abcdef".repeat(3);
const secondToken = "fedcba9876543210".repeat(3);

function setup(edge) {
  const script = readFileSync(new URL(`../supabase/functions/${edge}/index.ts`, import.meta.url), "utf8")
    .replace(/^import .*;$/gm, "");
  const state = {
    deliverable: true, path: "fixture/issued.pdf", lookupError: null, providerStatus: 200,
    beforeStorageResponse: async () => {}, beforeLookup: async () => {}, lookups: 0, pdfs: 0, messages: 0,
  };
  let handler;
  const env = { SUPABASE_URL: "https://synthetic.example", SUPABASE_SERVICE_ROLE_KEY: "fixture", ARKESEL_API_KEY: "fixture" };
  const createClient = () => ({
    async rpc(name, args) {
      state.lookups++;
      await state.beforeLookup(name, args);
      const isDeliverable = (value) => (value === token && state.deliverable) || value === secondToken;
      if (name === "contract_links_are_deliverable_for_sms") {
        assert.ok(Array.isArray(args.p_tokens));
        return { data: args.p_tokens.every(isDeliverable), error: state.lookupError };
      }
      assert.equal(name, "resolve_deliverable_contract_link");
      return { data: isDeliverable(args.p_token) ? state.path : null, error: state.lookupError };
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, "contract-pdfs");
        return {
          async download(path) {
            assert.equal(path, "fixture/issued.pdf");
            state.pdfs++;
            await state.beforeStorageResponse();
            return { data: new Blob(["synthetic PDF"]), error: null };
          },
        };
      },
    },
    from() { return { async insert() {} }; },
  });
  const fetch = async () => {
    state.messages++;
    return Response.json({ data: [{ id: "synthetic-provider-reference" }] }, { status: state.providerStatus });
  };
  new Function("Deno", "createClient", "fetch", stripTypeScriptTypes(script))(
    { serve(fn) { handler = fn; }, env: { get: (key) => env[key] } }, createClient, fetch,
  );
  return { state, handle: (request) => handler(request) };
}

test("opening a previously resolved download URL revalidates the allocation before reading Storage", async () => {
  const { state, handle } = setup("get-contract");
  const resolve = () => handle(new Request("https://synthetic.example/functions/v1/get-contract", {
    method: "POST", body: JSON.stringify({ token }),
  }));
  const result = await resolve();
  const { url } = await result.json();
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  assert.equal(new URL(url).pathname, "/functions/v1/get-contract");
  assert.equal(state.pdfs, 0);
  const before = await handle(new Request(url));
  assert.equal(await before.text(), "synthetic PDF");
  assert.equal(before.headers.get("Cache-Control"), "private, no-store");

  state.deliverable = false;
  assert.equal((await handle(new Request(url))).status, 404);
  assert.deepEqual(await (await resolve()).json(), { error: "not_found" });
  assert.equal(state.pdfs, 1);
});

test("revocation while Storage is reading the PDF prevents the response from delivering it", async () => {
  const { state, handle } = setup("get-contract");
  const { promise: storageStarted, resolve: startStorage } = Promise.withResolvers();
  const { promise: finishStorage, resolve: releaseStorage } = Promise.withResolvers();
  state.beforeStorageResponse = async () => {
    startStorage();
    await finishStorage;
  };

  const response = handle(new Request(`https://synthetic.example/functions/v1/get-contract?token=${token}&download=1`));
  await storageStarted;
  state.deliverable = false;
  releaseStorage();

  const result = await response;
  assert.equal(result.status, 404);
  assert.deepEqual(await result.json(), { error: "not_found" });
  assert.equal(state.lookups, 2);
});

test("a changed file or a failed second lookup must not release the previously read PDF", async () => {
  for (const [status, patch] of [[404, { path: "fixture/changed.pdf" }], [503, { lookupError: new Error("offline") }]]) {
    const { state, handle } = setup("get-contract");
    state.beforeStorageResponse = async () => Object.assign(state, patch);
    const result = await handle(new Request(`https://synthetic.example/functions/v1/get-contract?token=${token}&download=1`));
    assert.equal(result.status, status);
    assert.equal(result.headers.get("Cache-Control"), "private, no-store");
    assert.equal(result.headers.get("Content-Disposition"), null);
  }
});

test("the SMS delivery handler never calls the provider with a closed contract link", async () => {
  const { state, handle } = setup("send-sms");
  const send = (message) => handle(new Request("https://synthetic.example/functions/v1/send-sms", {
    method: "POST", body: JSON.stringify({ to: "0000000000", message }),
  }));
  assert.equal((await send(`Contract: https://synthetic.example/contract/${token}.`)).status, 200);
  state.deliverable = false;
  assert.equal((await send(`Contract: https://synthetic.example/contract/${token}.`)).status, 409);
  assert.equal((await send(`Download https://synthetic.example/functions/v1/get-contract?token=${token}&download=1`)).status, 409);
  assert.equal(state.messages, 1);
  assert.equal((await send("An independent SMS https://example.test/contract/terms remains deliverable")).status, 200);
  assert.equal(state.messages, 2);
});

test("revoking a link during preparation blocks an SMS containing multiple contract links", async () => {
  const { state, handle } = setup("send-sms");
  const { promise: checkStarted, resolve: signalCheck } = Promise.withResolvers();
  const { promise: resumeCheck, resolve: releaseCheck } = Promise.withResolvers();
  state.beforeLookup = async (name, args) => {
    // The old handler has already accepted the first link by this point.
    if (args.p_token === secondToken || name === "contract_links_are_deliverable_for_sms") {
      signalCheck();
      await resumeCheck;
    }
  };

  const resultPromise = handle(new Request("https://synthetic.example/functions/v1/send-sms", {
    method: "POST",
    body: JSON.stringify({
      to: "0000000000",
      message: `https://synthetic.example/contract/${token} https://synthetic.example/contract/${secondToken}`,
    }),
  }));
  await checkStarted;
  state.deliverable = false;
  releaseCheck();

  const result = await resultPromise;
  assert.equal(result.status, 409);
  assert.equal(state.messages, 0);
  assert.equal(state.lookups, 1);
});

test("one dispatch check covers all unique links and a database failure prevents provider handoff", async () => {
  const { state, handle } = setup("send-sms");
  const checked = [];
  state.beforeLookup = async (name, args) => checked.push({ name, args });
  const send = () => handle(new Request("https://synthetic.example/functions/v1/send-sms", {
    method: "POST",
    body: JSON.stringify({
      to: "0000000000",
      message: `https://synthetic.example/contract/${token} https://synthetic.example/contract/${secondToken} https://synthetic.example/contract/${token}`,
    }),
  }));
  assert.equal((await send()).status, 200);
  assert.deepEqual(checked, [{ name: "contract_links_are_deliverable_for_sms", args: { p_tokens: [token, secondToken] } }]);
  assert.equal(state.messages, 1);
  state.lookupError = new Error("offline");
  assert.equal((await send()).status, 503);
  assert.equal(state.messages, 1);
});

test("a failed contract SMS cannot be retried after revocation, including a link pasted without its scheme", async () => {
  const { state, handle } = setup("send-sms");
  const plain = `synthetic.example/contract/${token}`;
  const send = (link) => handle(new Request("https://synthetic.example/functions/v1/send-sms", {
    method: "POST",
    body: JSON.stringify({ to: "0000000000", message: `View your contract: (${link}).` }),
  }));

  state.providerStatus = 422;
  assert.equal((await send(`https://${plain}`)).status, 502);
  assert.equal(state.messages, 1);

  state.deliverable = false;
  state.providerStatus = 200;
  assert.equal((await send(`https://${plain}`)).status, 409);
  assert.equal((await send(plain)).status, 409);
  assert.equal(state.messages, 1);
});

test("a valid bare contract link uses the delivery check and ordinary bare URLs still send", async () => {
  const { state, handle } = setup("send-sms");
  const send = (message) => handle(new Request("https://synthetic.example/functions/v1/send-sms", {
    method: "POST",
    body: JSON.stringify({ to: "0000000000", message }),
  }));
  assert.equal((await send(`synthetic.example/contract/${token}`)).status, 200);
  assert.equal(state.lookups, 1);
  assert.equal((await send("See synthetic.example/contract/terms")).status, 200);
  assert.equal(state.lookups, 1);
  assert.equal(state.messages, 2);
});
