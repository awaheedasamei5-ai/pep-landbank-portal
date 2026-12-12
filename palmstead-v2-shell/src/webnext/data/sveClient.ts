import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from './client';
import type { SiteVisitInvite, SveSalesContact, SveSubmissionInput, SveSubmitResult } from '../types/domain';

// Deliberately separate from data/source.ts's DataSource seam -- a public
// visitor filling out this form has no session/profile, so there's no
// demoMode to key off of and no agent-scoped concept of "own data" here
// at all. Both calls go through the two SECURITY DEFINER RPCs added this
// session (get_site_visit_invite/submit_site_visit_experience) on both
// staging and production -- see the SiteVisitInvite type's comment in
// types/domain.ts for why a direct table query/insert isn't possible
// here (RLS is closed to anon; the RPCs are the only sanctioned path).

export const sveSalesIntakeEnabled = process.env.NEXT_PUBLIC_SVE_SALES_FEEDBACK === 'true';
export const sveSalesCapabilityPattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export async function getSveSalesContact(token: string, capability: string): Promise<SveSalesContact | null> {
  const client = getSupabaseClient();
  if (!client || !sveSalesIntakeEnabled || !sveSalesCapabilityPattern.test(capability)) return null;
  const { data, error } = await client.rpc('get_sve_sales_contact', { p_token: token, p_capability: capability });
  if (error) throw error;
  if (!data || typeof data.displayName !== 'string' || !data.displayName.trim() || data.displayName.length > 120
    || typeof data.version !== 'string' || !uuidPattern.test(data.version)) return null;
  return { displayName: data.displayName, version: data.version };
}

export async function getSiteVisitInvite(token: string): Promise<SiteVisitInvite | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.rpc('get_site_visit_invite', { p_token: token });
  if (error) throw error;
  const row = data?.[0];
  if (!row) return null;
  return {
    inviteId: row.invite_id,
    clientName: row.client_name ?? null,
    site: row.site ?? null,
    plot: row.plot ?? null,
    visitDate: row.visit_date ?? null,
    alreadySubmitted: !!row.already_submitted,
  };
}

export async function submitSiteVisitExperience(token: string, input: SveSubmissionInput, salesCapability: string | null = null, customerClient?: SupabaseClient): Promise<SveSubmitResult> {
  const client = getSupabaseClient();
  if (!client) throw new Error('This form is not available right now -- please try again later.');
  const legacyPayload = {
    p_token: token,
    p_full_name: input.fullName,
    p_phone: input.phone,
    p_site_visited: input.siteVisited ?? null,
    p_visit_date: input.visitDate ?? null,
    p_journey_rating: input.journeyRating ?? null,
    p_site_manager_name: input.siteManagerName ?? null,
    p_relationship_rating: input.relationshipRating ?? null,
    p_handling_feedback: input.handlingFeedback ?? null,
    p_site_description_rating: input.siteDescriptionRating ?? null,
    p_below_expectation_reason: input.belowExpectationReason ?? null,
    p_overall_rating: input.overallRating ?? null,
    p_nps_score: input.npsScore ?? null,
    p_improvement_suggestions: input.improvementSuggestions ?? null,
    p_purchase_intent: input.purchaseIntent ?? null,
    p_additional_comments: input.additionalComments ?? null,
  };
  const feedback = input.salesFeedback;
  if (feedback && (!Number.isInteger(feedback.rating) || feedback.rating < 1 || feedback.rating > 5
    || !uuidPattern.test(feedback.version) || feedback.remarks.length > 1000
    || !sveSalesIntakeEnabled || !salesCapability || !sveSalesCapabilityPattern.test(salesCapability))) {
    throw new Error('Check your sales contact feedback before continuing.');
  }
  // Keep legacy invites on the original RPC. Never silently retry the
  // rated path through the legacy RPC: that would discard the answer.
  const { data, error } = feedback
    ? await (customerClient ?? client).rpc('submit_site_visit_experience_with_sales_feedback', {
        ...legacyPayload,
        p_sales_capability: salesCapability,
        p_sales_contact_version: feedback.version,
        p_sales_rating: feedback.rating,
        p_sales_remarks: feedback.remarks.trim() || null,
      })
    : await client.rpc('submit_site_visit_experience', legacyPayload);
  if (error?.code === '23505' && error.message === 'sve_confirmed_invite_already_submitted') return 'already_submitted';
  if (error) throw error;
  return data as SveSubmitResult;
}
