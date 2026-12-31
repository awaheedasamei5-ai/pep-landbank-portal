"use client";

import { invalidateHomeLeadPeriods, invalidateHomeLeadViews } from '../lib/invalidateHomeLeadViews';
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getSupabaseClient } from '../../../data/client';
import { useSessionStore } from '../../../auth/useSessionStore';
import { invalidateClientPaymentHistory, invalidatePaymentEvidence, invalidatePaymentLinkedPipeline, isUnpostedPaymentChange, paymentChangeLead } from '../../payments/lib/invalidatePaymentViews';

// Genuine cross-device/cross-tab live sync for every dashboard number
// this app shows -- mounted once at the app-shell level (same reasoning
// as useChatRealtime: a number must update even when the screen that
// "owns" that data isn't the one currently open, e.g. Elias completing
// a todo on his phone should move Manager Home's numbers on a manager's
// laptop without anyone refreshing). schedule_items/leads/payments/
// leave_requests are all already in the supabase_realtime publication
// (confirmed live via pg_publication_tables, no migration needed --
// same as messages was for Chat).
//
// Agents get a filtered subscription (their own schedule_items/leads/
// payments only, cheaper and enough for their own dashboard); managers
// get an unfiltered one, since Manager Home's company-wide KPIs need to
// react to ANY agent's change. TanStack Query's invalidateQueries does
// prefix matching on the query key array, so invalidating e.g.
// ['pipelineSummary'] correctly catches every agent-specific cached
// variant (['pipelineSummary', 'elias'], ['pipelineSummary', 'emmanuel']...)
// without needing to know which ones are actually cached right now.
export function useDashboardRealtime() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  const queryClient = useQueryClient();
  const myKey = profile?.key ?? '';
  const isManager = profile?.role === 'manager';

  useEffect(() => {
    if (demoMode || !myKey) return;
    const client = getSupabaseClient();
    if (!client) return;

    const invalidateTodos = () => {
      queryClient.invalidateQueries({ queryKey: ['todayTodos'] });
      queryClient.invalidateQueries({ queryKey: ['todayStreak'] });
    };
    const invalidatePipeline = () => {
      void invalidatePaymentLinkedPipeline(queryClient);
      queryClient.invalidateQueries({ queryKey: ['todayStreak'] });
      queryClient.invalidateQueries({ queryKey: ['myCommission'] });
      queryClient.invalidateQueries({ queryKey: ['companyCommission'] });
      queryClient.invalidateQueries({ queryKey: ['leadsForConversion'] });
      queryClient.invalidateQueries({ queryKey: ['leaderboard'] });
      // Master Spec Section 4's realtime gap: My Pipeline/Pipeline Detail/
      // Log Payment/Archived Leads all read their own query keys, none of
      // which the dashboard bridge used to touch -- a payment approved on
      // one device previously left every other open session's pipeline
      // screens stale until a manual refresh, even though the dashboard's
      // own KPI numbers already updated live.
      queryClient.invalidateQueries({ queryKey: ['leadsArchived'] });
      queryClient.invalidateQueries({ queryKey: ['paymentsPending'] });
      queryClient.invalidateQueries({ queryKey: ['paymentsNeedsCorrection'] });
      queryClient.invalidateQueries({ queryKey: ['activityForLead'] });
      queryClient.invalidateQueries({ queryKey: ['auditForLead'] });
      // Real user ask (2026-09-12): "i hope the banner app is in sync
      // with pipelines and other apps in real time end to end." A new
      // lead saved against a banner (leads.banner_id) previously left
      // Banner Tracking's own "leads from banners" dashboard figure and
      // per-banner lead-count badges stale on any other open session
      // until a manual refresh, even though the lead itself synced live
      // everywhere else.
      queryClient.invalidateQueries({ queryKey: ['leadBannerCounts'] });
    };
    const invalidateLeadChange = () => {
      invalidatePipeline();
      void invalidateHomeLeadViews(queryClient);
    };
    const invalidatePaymentChange = (change?: Parameters<typeof paymentChangeLead>[0]) => {
      const leadId = paymentChangeLead(change);
      void queryClient.invalidateQueries({ queryKey: ['finance-payments'] });
      if (leadId && isUnpostedPaymentChange(change)) {
        void invalidateClientPaymentHistory(queryClient, leadId);
        void queryClient.invalidateQueries({ queryKey: ['finance-overview'] });
        void queryClient.invalidateQueries({ queryKey: ['report-payments'] });
        return;
      }
      invalidatePipeline();
      void invalidatePaymentEvidence(queryClient);
    };
    const invalidateLeave = () => {
      queryClient.invalidateQueries({ queryKey: ['leaveRequests'] });
      queryClient.invalidateQueries({ queryKey: ['leaveConflictDates'] });
      // useColleagueAvailability.ts (Ops Tracker's My Day assign-task flow)
      // reads leave_requests directly but has its own 5-minute staleTime --
      // without this, a leave request approved on one device wouldn't show
      // up in an already-open Assign Task modal on another until it expired
      // on its own.
      queryClient.invalidateQueries({ queryKey: ['colleagueAvailability'] });
      // Phase 8 (C2.10) -- Smart Insights' leave-usage-pattern extra.
      queryClient.invalidateQueries({ queryKey: ['smartInsightsExtras'] });
    };
    const invalidateLeaveHolidays = () => {
      queryClient.invalidateQueries({ queryKey: ['leaveHolidays'] });
    };
    const invalidateImports = () => {
      queryClient.invalidateQueries({ queryKey: ['importBatches'] });
    };
    // Real gap found 2026-09-05, user-reported: "is the ops tracker even in
    // sync with other apps... do they talk to each other" prompted a full
    // audit -- allocation_requests/plots was the sharpest hit: two staff in
    // the small allocate-capable pool (manager/elias/emmanuel) could each
    // be looking at the same "Pending" request or "Available" plot and act
    // on it before either screen refreshed, risking the same physical plot
    // being confirmed to two different clients. Subscribed unfiltered for
    // everyone (not just managers) since an agent mid-request is exactly
    // who needs to see a plot go stale under them. Not per-agent filtered
    // on the channel -- invalidation only triggers a normal, still
    // RLS-scoped refetch, so there's no data exposure in skipping that.
    const invalidateAllocations = () => {
      queryClient.invalidateQueries({ queryKey: ['allocationRequests'] });
      queryClient.invalidateQueries({ queryKey: ['plots'] });
      // Phase 8 (C2.11) -- Data Check's new allocation-aging rule reads its
      // own query key, a different prefix from ['allocationRequests'].
      queryClient.invalidateQueries({ queryKey: ['dataCheckAllocations'] });
    };
    const invalidateContracts = () => {
      queryClient.invalidateQueries({ queryKey: ['contracts'] });
      queryClient.invalidateQueries({ queryKey: ['contractRequests'] });
    };
    // docs/plans/17-contract-of-sale-v3-gaps-plan.md Phase 4 -- these 7
    // tables (Templates/Clauses/Vault/Style/Drafts, shipped this build)
    // were never in this bridge at all, and weren't even in the
    // supabase_realtime publication until this same migration -- a
    // clause edited or a template published on one device left every
    // other open Clause Library/Template Studio/Drafts/Style screen
    // stale until a manual refresh, unlike every other app here.
    const invalidateContractDrafts = () => {
      queryClient.invalidateQueries({ queryKey: ['contractDrafts'] });
    };
    const invalidateContractTemplates = () => {
      queryClient.invalidateQueries({ queryKey: ['contractTemplates'] });
      queryClient.invalidateQueries({ queryKey: ['contractTemplateVersions'] });
    };
    const invalidateContractClauses = () => {
      queryClient.invalidateQueries({ queryKey: ['contractClauses'] });
    };
    const invalidateContractGenerations = () => {
      queryClient.invalidateQueries({ queryKey: ['contractGenerations'] });
    };
    const invalidateContractStyleSettings = () => {
      queryClient.invalidateQueries({ queryKey: ['contractStyleSettings'] });
    };
    const invalidateReferrals = () => {
      queryClient.invalidateQueries({ queryKey: ['referrals'] });
      queryClient.invalidateQueries({ queryKey: ['leaderboard'] });
      // Phase 8 (C2.11) -- Data Check's new referral-aging rule.
      queryClient.invalidateQueries({ queryKey: ['dataCheckReferrals'] });
    };
    const invalidatePermissions = () => {
      // Real key is ['permissionOverrides', demoMode] (usePermissions.ts) --
      // prefix-matching on just the first element still catches both the
      // true/false demoMode variants without needing to know which is cached.
      queryClient.invalidateQueries({ queryKey: ['permissionOverrides'] });
    };
    // Real user ask (2026-09-05): "enquiries/complaints are supposed to
    // reach the person theyre assigned to and management... memos too
    // need to reach the person its been written to in real time... all
    // attendants need to go to management in real time." Complaints/
    // memos/attendance_log were confirmed already scoped correctly at the
    // query level (or fixed the same day, complaints' owner-reassignment
    // path) -- they were just never pushed live before.
    const invalidateComplaints = () => {
      queryClient.invalidateQueries({ queryKey: ['complaints'] });
      // docs/plans/41-complete-system-findings-and-phased-fix-plan.md Phase 4
      // (C2.2) -- the per-lead query key is a different prefix, needs its own
      // invalidation or a complaint change never reaches an already-open
      // lead detail page's own Complaints section.
      queryClient.invalidateQueries({ queryKey: ['complaintsForLead'] });
      // Phase 8 (C2.11) -- Data Check's new complaint-aging rule.
      queryClient.invalidateQueries({ queryKey: ['dataCheckComplaints'] });
    };
    const invalidateEnquiries = () => {
      queryClient.invalidateQueries({ queryKey: ['enquiries'] });
      queryClient.invalidateQueries({ queryKey: ['enquiriesForLead'] });
    };
    const invalidateMemos = () => {
      queryClient.invalidateQueries({ queryKey: ['memos'] });
    };
    const invalidateAttendance = () => {
      queryClient.invalidateQueries({ queryKey: ['attendanceToday'] });
      queryClient.invalidateQueries({ queryKey: ['attendanceHistory'] });
      queryClient.invalidateQueries({ queryKey: ['attendanceAllToday'] });
      if (isManager) void queryClient.invalidateQueries({ queryKey: ['attendanceListToday'] });
      if (isManager) void queryClient.invalidateQueries({ queryKey: ['attendanceListRange'] });
      // Phase 8 (C2.10) -- Smart Insights' late-check-in-pattern extra.
      queryClient.invalidateQueries({ queryKey: ['smartInsightsExtras'] });
    };
    // Master Spec 11.3's Praise/Warning -- a manager on one device issuing
    // one should update another manager's Management dashboard live, and
    // land in the affected staff member's own attendance view without a
    // refresh, same live-everything push as attendance_log got 2026-09-05.
    const invalidateAttendanceNotes = () => {
      queryClient.invalidateQueries({ queryKey: ['attendanceNotes'] });
    };
    // Real gap found while building the delete feature (2026-09-11, user
    // ask: "site visit, site visit experience... apps, we would be able
    // to delete logged data from our apps and it effects at the other
    // ends of the system in real time"): site_visits and the SVE tables
    // were never in this bridge at all -- a visit logged, cancelled, or
    // an SVE submission/invite created on one device left every other
    // open session's Site Visits/SVE screens stale until a manual
    // refresh, unlike every other app here.
    const invalidateVisitSchedule = () => {
      void queryClient.invalidateQueries({ queryKey: ['siteVisits'] });
      void queryClient.invalidateQueries({ queryKey: ['siteVisitsAll'] });
      void queryClient.invalidateQueries({ queryKey: ['weekSiteVisits'] });
    };
    const invalidateSiteVisits = () => {
      invalidateVisitSchedule();
      queryClient.invalidateQueries({ queryKey: ['siteVisitCostReview'] });
      queryClient.invalidateQueries({ queryKey: ['mySiteVisitCosts'] });
      queryClient.invalidateQueries({ queryKey: ['sveApprovedVisitAllocations'] });
      queryClient.invalidateQueries({ queryKey: ['siteVisitsForLead'] });
      // Phase 8 (C2.10) -- Smart Insights' new site-visit-unlogged digest.
      queryClient.invalidateQueries({ queryKey: ['smartInsightsSiteVisits'] });
    };
    const invalidateSve = () => {
      queryClient.invalidateQueries({ queryKey: ['sveVisits'] });
      queryClient.invalidateQueries({ queryKey: ['sveDayReport'] });
      queryClient.invalidateQueries({ queryKey: ['sveDayReports'] });
    };
    // Real gap found 2026-09-12 during the Banner Tracking v1 rebuild:
    // banners/banner_status_log/weekly_visit_forms were never in this
    // bridge -- a banner added or a status logged from the field on one
    // device left the Dashboard/Map/Reports tabs open on another device
    // (or the lead-count badges in Add Lead) stale, and a manager
    // finalizing a day's Site Visit Authorization form didn't push to a
    // staff member's own already-open copy of that same day.
    const invalidateBanners = () => {
      queryClient.invalidateQueries({ queryKey: ['banners'] });
      queryClient.invalidateQueries({ queryKey: ['leadBannerCounts'] });
      queryClient.invalidateQueries({ queryKey: ['bannerStatusLog'] });
    };
    const invalidateWeeklyVisitForm = () => {
      queryClient.invalidateQueries({ queryKey: ['weeklyVisitForm'] });
      queryClient.invalidateQueries({ queryKey: ['siteVisitCostReview'] });
      queryClient.invalidateQueries({ queryKey: ['mySiteVisitCosts'] });
      queryClient.invalidateQueries({ queryKey: ['sveApprovedVisitAllocations'] });
      queryClient.invalidateQueries({ queryKey: ['sveApprovedDayCosts'] });
    };
    // Real gap found 2026-09-12: Template/Pricing Quotation Settings
    // (built this session) write to app_config/pricing_history/
    // pricing_promotions, none of which were ever in this bridge -- a
    // logo, accent color, or promo window Management saves on one device
    // left every other open Quotation Calculator/Settings screen showing
    // the old values until a manual refresh.
    const invalidateConfig = () => {
      queryClient.invalidateQueries({ queryKey: ['config'] });
    };
    const invalidatePricing = () => {
      queryClient.invalidateQueries({ queryKey: ['pricingHistory'] });
      queryClient.invalidateQueries({ queryKey: ['pricingPromotions'] });
    };
    // Batch 6 of the full test sweep -- same bug class as attendance_corrections
    // (Batch 3) and the chat tables (Batch 5): already in the
    // supabase_realtime publication but never subscribed here, so a Data
    // Check finding dismissed on one device stayed dismissed-looking-live
    // only on that device until a manual refresh elsewhere.
    const invalidateDataCheckDismissals = () => {
      queryClient.invalidateQueries({ queryKey: ['dataCheckDismissals'] });
    };
    // docs/plans/41-complete-system-findings-and-phased-fix-plan.md Phase 4 --
    // notes was never in the publication at all until this same phase's
    // migration. Real query keys: ['notes', myKey] (the Notes app's own
    // use-notes.ts) and ['notesForLead', leadId] (the new lead-detail-page
    // section added this phase).
    const invalidateNotes = () => {
      queryClient.invalidateQueries({ queryKey: ['notes'] });
      queryClient.invalidateQueries({ queryKey: ['notesForLead'] });
    };
    // Phase 3 of docs/plans/30-master-system-audit-and-unification-plan.md --
    // these tables were in no bridge, and weren't even in the
    // supabase_realtime publication until that same migration. 'leaderboard'
    // was already invalidated as a side effect of referral/config changes,
    // but never from the actual scores/history tables themselves; the shared
    // engagement dashboards' own scoped activity queries had no invalidation
    // path at all, unlike activityForLead which rode along on leads/payments.
    const invalidateActivityLog = () => {
      queryClient.invalidateQueries({ queryKey: ['activityForLead'] });
      queryClient.invalidateQueries({ queryKey: ['scopedActivityAll'] });
      queryClient.invalidateQueries({ queryKey: ['companyWideActivity'] });
    };
    const invalidateProfiles = () => {
      queryClient.invalidateQueries({ queryKey: ['staff'] });
      queryClient.invalidateQueries({ queryKey: ['staffDirectory'] });
    };
    const invalidateAnnouncements = () => {
      queryClient.invalidateQueries({ queryKey: ['announcements'] });
    };
    const invalidateAnnouncementComments = () => {
      queryClient.invalidateQueries({ queryKey: ['announcementComments'] });
    };
    const invalidateLeaderboardScores = () => {
      queryClient.invalidateQueries({ queryKey: ['leaderboard'] });
      queryClient.invalidateQueries({ queryKey: ['leaderboardScoreHistory'] });
      queryClient.invalidateQueries({ queryKey: ['leaderboardRawRows'] });
    };
    const invalidateContractApprovals = () => {
      queryClient.invalidateQueries({ queryKey: ['contractApprovals'] });
    };
    const invalidateContractFields = () => {
      queryClient.invalidateQueries({ queryKey: ['contractFields'] });
    };
    const invalidateChatStatus = () => {
      queryClient.invalidateQueries({ queryKey: ['chat-status-feed'] });
      queryClient.invalidateQueries({ queryKey: ['chat-status-viewers'] });
      queryClient.invalidateQueries({ queryKey: ['chat-status-my-views'] });
    };
    // Found during the full-app test sweep (Batch 3): Staff Hub's own 4
    // tabs (Notice Board/Polls/Complaints/Feedback) and
    // attendance_corrections were in no bridge at all -- a post, vote,
    // concern, or correction request on one device left every other open
    // session's copy of these screens stale until a manual refresh,
    // unlike every other app in this bridge.
    const invalidateNoticeBoard = () => {
      queryClient.invalidateQueries({ queryKey: ['noticeBoard'] });
    };
    const invalidateNoticeModeration = () => {
      queryClient.invalidateQueries({ queryKey: ['noticeBoardModeration'] });
    };
    const invalidatePolls = () => {
      queryClient.invalidateQueries({ queryKey: ['polls'] });
    };
    const invalidateStaffComplaints = () => {
      queryClient.invalidateQueries({ queryKey: ['staffComplaints'] });
    };
    const invalidateTeamFeedback = () => {
      queryClient.invalidateQueries({ queryKey: ['teamFeedback'] });
      queryClient.invalidateQueries({ queryKey: ['feedbackComments'] });
    };
    // Found in the final system-wide realtime-coverage sweep (2026-10-31):
    // these 5 tables were in the supabase_realtime publication with real
    // frontend consumers but never wired into this bridge -- same bug
    // class already fixed 3 times this session (attendance_corrections,
    // chat tables, data_check_dismissals).
    const invalidateAchievements = () => {
      queryClient.invalidateQueries({ queryKey: ['achievementDefs'] });
      queryClient.invalidateQueries({ queryKey: ['staffAchievements'] });
    };
    const invalidateAttendanceExceptions = () => {
      queryClient.invalidateQueries({ queryKey: ['attendanceExceptions'] });
    };
    const invalidateLeaveRequestLogs = () => {
      queryClient.invalidateQueries({ queryKey: ['leaveRequestLogs'] });
    };
    const invalidateOfficeLocations = () => {
      queryClient.invalidateQueries({ queryKey: ['officeLocations'] });
    };
    // Phase 2 of docs/plans/41-complete-system-findings-and-phased-fix-plan.md.
    // attendance_policy has a real consumer (useAttendance/useAttendanceMonth/
    // useAttendanceComparison/useAttendanceManagement, all keyed ['attendancePolicy'])
    // but was never wired here. attendance_reviews has zero real call sites
    // anywhere in the app (checked) -- left unwired, nothing to invalidate.
    const invalidateAttendancePolicy = () => {
      queryClient.invalidateQueries({ queryKey: ['attendancePolicy'] });
      queryClient.invalidateQueries({ queryKey: ['attendanceTimingPolicies'] });
    };

    const channel = client.channel(`dashboard-${myKey}`);
    if (isManager) {
      channel
        .on('postgres_changes', { event: '*', schema: 'public', table: 'schedule_items' }, invalidateTodos)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'leads' }, invalidateLeadChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, invalidatePaymentChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'notice_board_reports' }, invalidateNoticeModeration);
    } else {
      channel
        .on('postgres_changes', { event: '*', schema: 'public', table: 'schedule_items', filter: `owner_key=eq.${myKey}` }, invalidateTodos)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'leads', filter: `agent_key=eq.${myKey}` }, invalidateLeadChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'payments', filter: `agent_key=eq.${myKey}` }, invalidatePaymentChange);
    }
    channel
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leave_requests' }, invalidateLeave)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leave_holidays' }, invalidateLeaveHolidays);
    if (isManager) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'import_batches' }, invalidateImports);
    }
    channel
      .on('postgres_changes', { event: '*', schema: 'public', table: 'allocation_requests' }, invalidateAllocations)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plots' }, invalidateAllocations)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contracts' }, invalidateContracts)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_requests' }, invalidateContracts)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_drafts' }, invalidateContractDrafts)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_templates' }, invalidateContractTemplates)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_template_versions' }, invalidateContractTemplates)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_clauses' }, invalidateContractClauses)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_generations' }, invalidateContractGenerations)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_style_settings' }, invalidateContractStyleSettings)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'referrals' }, invalidateReferrals);
    if (isManager) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'staff_permission_overrides' }, invalidatePermissions);
    }
    channel
      .on('postgres_changes', { event: '*', schema: 'public', table: 'complaints' }, invalidateComplaints)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'enquiries' }, invalidateEnquiries)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'memos' }, invalidateMemos)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'memo_recipients' }, invalidateMemos)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_log' }, invalidateAttendance)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_notes' }, invalidateAttendanceNotes)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_visits' }, invalidateSiteVisits)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_visit_experience_invites' }, invalidateSve)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_visit_experience_submissions' }, invalidateSve)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sve_day_reports' }, invalidateSve)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'banners' }, invalidateBanners)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'banner_status_log' }, invalidateBanners)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'weekly_visit_forms' }, invalidateWeeklyVisitForm)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'app_config' }, invalidateConfig)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pricing_history' }, invalidatePricing)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pricing_promotions' }, invalidatePricing)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'activity_log' }, invalidateActivityLog)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, invalidateProfiles)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'announcements' }, invalidateAnnouncements)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'announcement_comments' }, invalidateAnnouncementComments)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leaderboard_scores' }, invalidateLeaderboardScores)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leaderboard_score_history' }, invalidateLeaderboardScores)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_approvals' }, invalidateContractApprovals)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_fields' }, invalidateContractFields)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_status_updates' }, invalidateChatStatus)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_status_views' }, invalidateChatStatus)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notice_board_posts' }, invalidateNoticeBoard)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'polls' }, invalidatePolls)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'poll_votes' }, invalidatePolls)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_complaints' }, invalidateStaffComplaints)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'feedback' }, invalidateTeamFeedback)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'feedback_comments' }, invalidateTeamFeedback)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_corrections' }, invalidateAttendance)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'data_check_dismissals' }, invalidateDataCheckDismissals)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'achievement_definitions' }, invalidateAchievements)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_achievements' }, invalidateAchievements)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_exceptions' }, invalidateAttendanceExceptions)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leave_request_logs' }, invalidateLeaveRequestLogs)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'office_locations' }, invalidateOfficeLocations)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_policy' }, invalidateAttendancePolicy)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notes' }, invalidateNotes);
    let subscribedBefore = false;
    channel.subscribe((status) => {
      if (status !== 'SUBSCRIBED') return;
      // A live connection can recover while HTTP stayed online. Catch up on
      // missed payment and lead changes even if focus/network events never fire.
      if (subscribedBefore) {
        invalidatePaymentChange();
        // Payment evidence already refreshes the default Home lead rollup.
        void invalidateHomeLeadPeriods(queryClient);
        // Changes to the seven-day count or register may also have
        // happened while the socket was down, even with HTTP online.
        invalidateVisitSchedule();
        if (isManager) void queryClient.invalidateQueries({ queryKey: ['attendanceListToday'] });
      if (isManager) void queryClient.invalidateQueries({ queryKey: ['attendanceListRange'] });
      }
      subscribedBefore = true;
    });

    return () => {
      client.removeChannel(channel);
    };
  }, [demoMode, myKey, isManager, queryClient]);
}
