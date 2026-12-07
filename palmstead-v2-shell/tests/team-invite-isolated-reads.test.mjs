import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { readTeamInviteWorkspace, readTeamWorkReviews } from "../src/app/(main)/dashboard/settings/team/_components/team-settings-reads.ts";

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
  const team = await readTeamInviteWorkspace(f.client);
  assert.equal(team.managerKey,"test");
  assert.equal(team.staff.length,1);
  assert.deepEqual(f.reads,["identity","profiles","allowed_emails"]);
  const pending = assert.rejects(readTeamWorkReviews(f.client), /Work-role reviews could not be loaded/);
  f.finishWork(Response.json({message:"Unavailable"},{status:400}));
  await pending;
  assert.equal(team.managerKey,"test");
  assert.equal(f.reads.at(-1),"staff_work_profiles");
});

test("staff and inactive Management cannot start the invitation reads", async () => {
  for (const options of [{role:"agent"},{active:false}]) {
    const f=fixture(options);
    await assert.rejects(readTeamInviteWorkspace(f.client), /Only active Management/);
    assert.deepEqual(f.reads,["identity"]);
  }
});

test("a failed pending-invites read still blocks the invitation workspace", async () => {
  const f=fixture({failPending:true});
  await assert.rejects(readTeamInviteWorkspace(f.client), /roster could not be loaded/);
  assert.deepEqual(f.reads,["identity","profiles","allowed_emails"]);
});
