import type { SupabaseClient } from "@supabase/supabase-js";

// Identity, roster and the pending email list are the invitation prerequisites.
export async function readTeamInviteWorkspace(client: SupabaseClient) {
  const { data: auth, error: authError } = await client.auth.getUser();
  if (authError || !auth.user) throw new Error("Sign in to review the team roster.");

  const { data: manager, error: managerError } = await client.from("profiles")
    .select("agent_key,role,active").eq("id", auth.user.id).single();
  if (managerError || manager?.role !== "manager" || manager.active !== true || !manager.agent_key) {
    throw new Error("Only active Management can manage staff accounts.");
  }

  const [people, pending] = await Promise.all([
    client.from("profiles").select("id,agent_key,name,email,role,active,department,position").order("name"),
    client.from("allowed_emails").select("email,name,created_at").order("created_at", { ascending: false }),
  ]);
  if (people.error || pending.error) throw new Error("The team roster could not be loaded.");
  return { managerKey: manager.agent_key as string, staff: people.data ?? [], invites: pending.data ?? [] };
}

export async function readTeamWorkReviews(client: SupabaseClient) {
  const { data, error } = await client.from("staff_work_profiles")
    .select("profile_id,professional_title,sales_role,department_name,head_of_department_requested,status,submitted_at")
    .eq("status", "pending").order("submitted_at");
  if (error) throw new Error("Work-role reviews could not be loaded.");
  return data ?? [];
}
