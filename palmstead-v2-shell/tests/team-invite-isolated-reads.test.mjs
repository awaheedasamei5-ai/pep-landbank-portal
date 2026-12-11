import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import {
  readTeamInvitations,
  readTeamRoster,
  readTeamWorkReviews,
  verifyTeamManager,
} from "../src/app/(main)/dashboard/settings/team/_components/team-settings-reads.ts";

function fixture({ role = "manager", active = true, failPending = false } = {}) {
  const reads = [];
  let finishWork;
  const work = new Promise((resolve) => { finishWork = resolve; });
  const client = createClient("https://fixture.invalid", "fixture", {
    auth: { persistSession:false, autoRefreshToken:false },
    global: { fetch: async (input) => {
      const url = new URL(input);
      const table = url.pathname.split("/").at(-1);
      const identity = table==="profiles" && url.searchParams.has("id");
      reads.push(identity ? "identity" : table);
      if (identity) return Response.json({agent_key:"test",role,active});
      if (table==="profiles") return Response.json([{id:"one"}]);
      if (table==="allowed_emails") return failPending ? Response.json({message:"Unavailable"},{status:400}) : Response.json([]);
      if (table==="staff_work_profiles") return work;
      assert.fail("Unexpected read");
    } },
  });
  client.auth.getUser=async()=>({data:{user:{id:"fixture-user"}},error:null});
  return { client, reads, finishWork };
}

test("verified manager can load invitation workspace even while work-role review is unavailable", async () => {
  const f = fixture();
  const manager = await verifyTeamManager(f.client);
  const pending = assert.rejects(readTeamWorkReviews(f.client), /Work-role reviews could not be loaded/);
  const [staff, invites] = await Promise.all([readTeamRoster(f.client), readTeamInvitations(f.client)]);
  assert.equal(manager.managerKey, "test");
  assert.equal(staff.length, 1);
  assert.deepEqual(invites, []);
  assert.equal(f.reads[0], "identity");
  assert.deepEqual(f.reads.slice(1).sort(), ["allowed_emails", "profiles", "staff_work_profiles"]);
  f.finishWork(Response.json({message:"Unavailable"},{status:400}));
  await pending;
});

test("staff and inactive Management cannot start the invitation reads", async () => {
  for (const options of [{role:"agent"},{active:false}]) {
    const f=fixture(options);
    await assert.rejects(verifyTeamManager(f.client), /Only active Management/);
    assert.deepEqual(f.reads,["identity"]);
  }
});

test("a failed pending-invites read reports an error without discarding the roster", async () => {
  const f=fixture({failPending:true});
  await verifyTeamManager(f.client);
  await assert.rejects(readTeamInvitations(f.client), /Pending invitations could not be loaded/);
  assert.equal((await readTeamRoster(f.client)).length, 1);
});
