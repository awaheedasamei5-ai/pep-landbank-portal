"use client";

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, Link2 } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getSiteVisitInvite, getSveSalesContact, submitSiteVisitExperience, sveSalesCapabilityPattern, sveSalesIntakeEnabled } from '../../../data/sveClient';
import type { SiteVisitInvite, SveSalesFeedback, SveSubmitResult } from '../../../types/domain';
import { friendlyError } from '../../../shared/lib/friendlyError';
import { NpsScale } from './NpsScale';
import { StarRating } from './StarRating';
import { CustomerVerificationCode, sveCustomerCodeEnabled, type SveCustomerProof } from './CustomerVerificationCode';
import { SalesContactFeedback } from './SalesContactFeedback';
import { FEEDBACK_VISIT_SITES, feedbackSiteSelection } from '../../../shared/lib/sveEstate';
import styles from './SveFeedbackScreen.module.css';

// Real user ask (2026-09-12): "this zip file contains screenshots that
// contains the questions we need in the form" -- the real Jotform
// (Trulander JSF Ltd's own live "Site Visit Experience Review", 15
// questions) this client-facing form has to match exactly, both wording
// and options. Supersedes the older index.html copy this screen was
// built from -- that source's field SET matched, but its actual
// question wording/options didn't, and the NPS scale there is 0-10
// where the real Jotform is 1-10.
const JOURNEY_OPTIONS = ['Excellent — smooth and comfortable', 'Good', 'Average', 'Poor — had issues'];
const SITE_DESC_OPTIONS = ['Exceeded expectations', 'Met expectations', 'Below expectations'];
const PURCHASE_INTENT_OPTIONS = ["Yes, I'm ready to proceed", 'Yes, but I need more time/information', 'Not at this time', 'Undecided'];

type Screen = 'loading' | 'not_found' | 'already_submitted' | 'form' | 'review' | 'thanks' | 'unavailable';

// Public, unauthenticated -- no RequireAuth, no session, no demoMode. See
// the SiteVisitInvite type's comment in types/domain.ts for the RPC-based
// access pattern this relies on (two SECURITY DEFINER functions added to
// both staging and production this session specifically to make this
// screen possible, since RLS on the underlying tables is otherwise
// closed to anon entirely).
export function SveFeedbackScreen() {
  const { token } = useParams<{ token: string }>();
  // Next may keep this client component mounted between two invitation
  // links. Never carry a different visitor's draft or receipt state along.
  return <SveFeedbackForm key={token} token={token} />;
}

function SveFeedbackForm({ token }: { token?: string }) {
  const {
    data: invite,
    isLoading,
    isError,
    isFetching,
    fetchStatus,
    refetch,
  } = useQuery({
    queryKey: ['sveInvite', token],
    queryFn: () => getSiteVisitInvite(token as string),
    enabled: !!token,
    retry: false,
  });
  const queryClient = useQueryClient();
  const [salesLink, setSalesLink] = useState<{ capability: string | null; revision: number }>({ capability: null, revision: 0 });
  const salesCapability = salesLink.capability;
  useEffect(() => {
    if (!sveSalesIntakeEnabled) return;
    function readFragment() {
      const cap = new URLSearchParams(window.location.hash.slice(1)).get('sales');
      const capability = cap && sveSalesCapabilityPattern.test(cap) ? cap : null;
      setSalesLink((previous) => previous.capability === capability
        ? previous : { capability, revision: previous.revision + 1 });
    }
    readFragment();
    window.addEventListener('hashchange', readFragment);
    return () => window.removeEventListener('hashchange', readFragment);
  }, []);
  const [customerProof, setCustomerProof] = useState<{ revision: number; version: string; proof: SveCustomerProof } | null>(null);
  const [salesDraft, setSalesDraft] = useState<SveSalesFeedback | null>(null);
  const salesLookup = useQuery({
    queryKey: ['sveSalesContact', token, salesLink.revision],
    queryFn: async () => {
      if (!token || !salesCapability) return null;
      return getSveSalesContact(token, salesCapability);
    },
    enabled: !!token && !!salesCapability && !!invite && !invite.alreadySubmitted,
    retry: false,
    gcTime: 0,
  });
  const salesContact = salesCapability ? salesLookup.data ?? undefined : undefined;
  const salesFeedback = salesContact && salesDraft?.version === salesContact.version ? salesDraft : undefined;
  const [submitResult, setSubmitResult] = useState<SveSubmitResult | null>(null);
  const submittingRef = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [siteVisited, setSiteVisited] = useState('');
  const [siteVisitedOther, setSiteVisitedOther] = useState('');
  const [visitDate, setVisitDate] = useState('');
  const [loadedInviteToken, setLoadedInviteToken] = useState<string | null>(null);
  const [journeyRating, setJourneyRating] = useState('');
  const [siteManagerName, setSiteManagerName] = useState('');
  const [relationshipRating, setRelationshipRating] = useState(0);
  const [handlingFeedback, setHandlingFeedback] = useState('');
  const [siteDescriptionRating, setSiteDescriptionRating] = useState('');
  const [belowExpectationReason, setBelowExpectationReason] = useState('');
  const [overallRating, setOverallRating] = useState(0);
  const [npsScore, setNpsScore] = useState<number | undefined>(undefined);
  const [improvementSuggestions, setImprovementSuggestions] = useState('');
  const [purchaseIntent, setPurchaseIntent] = useState('');
  const [additionalComments, setAdditionalComments] = useState('');
  const [validationErr, setValidationErr] = useState<string | null>(null);
  // Real user ask: "the cleint is able to fill the form once they can
  // preview and go back and edit but when they submit they cant reused
  // the link again to avoid double submissions." A separate boolean
  // (not folded into the `screen` derivation below) since it's the one
  // piece of this flow that's genuinely just local UI state, not derived
  // from server/query state the way every other screen value is.
  const [reviewing, setReviewing] = useState(false);

  // Real v1 behavior (index.html:25636-25642): the client can confirm or
  // correct which site/date they actually visited rather than this form
  // just trusting whatever staff originally logged -- seeded from the
  // invite once it loads (derived during render, not an effect, same
  // "adjusting state when a prop changes" pattern used elsewhere).
  if (invite && loadedInviteToken !== token) {
    setLoadedInviteToken(token ?? null);
    const site = feedbackSiteSelection(invite.site);
    setSiteVisited(site.selected);
    setSiteVisitedOther(site.other);
    setVisitDate(invite.visitDate ?? '');
  }

  let screen: Screen = 'form';
  if (!token || submitResult === 'not_found') screen = 'not_found';
  else if (submitResult === 'ok') screen = 'thanks';
  else if (submitResult === 'already_submitted') screen = 'already_submitted';
  else if (isLoading) screen = 'loading';
  else if (isError || fetchStatus === 'paused') screen = 'unavailable';
  else if (!invite) screen = 'not_found';
  else if (invite.alreadySubmitted) screen = 'already_submitted';
  else if (reviewing) screen = 'review';

  // Focus the new view after review/edit or a server-confirmed result.
  // No smooth scrolling or other delay is needed before the client can act.
  const nextFocus = useRef(false);
  useEffect(() => {
    if (nextFocus.current) {
      nextFocus.current = false;
      heading.current?.focus();
    }
  }, [screen]);

  // Real required set, matching the real Jotform's own red asterisks
  // exactly (2026-09-12 screenshots): name, phone, visit date, journey
  // rating, relationship/interaction rating, overall rating, NPS score,
  // improvement suggestions, and purchase intent are all mandatory
  // there. relationshipRating was missing from this check before --
  // required on the real form (a 5-star question), not optional.
  function firstMissingField(): string | null {
    if (!fullName.trim()) return 'your name';
    if (!phone.trim()) return 'your phone number';
    if (!visitDate.trim()) return 'the date of your visit';
    if (!journeyRating) return 'how your journey went';
    if (!relationshipRating) return 'your rating of our site manager/agent';
    if (!overallRating) return 'your overall rating';
    if (npsScore == null) return 'your recommendation score';
    if (!improvementSuggestions.trim()) return 'what we could improve';
    if (!purchaseIntent) return 'your purchase readiness';
    if (salesDraft && !salesFeedback) return 'your sales contact again, or remove that optional answer';
    if (salesFeedback && !salesFeedback.rating) return 'a sales contact rating, or leave the optional section unchecked';
    return null;
  }

  function goToReview() {
    const missing = firstMissingField();
    if (missing) {
      setValidationErr(`Please fill in: ${missing}.`);
      return;
    }
    setValidationErr(null);
    nextFocus.current = true;
    setReviewing(true);
  }

  async function handleSubmit() {
    if (!token || submitResult || submittingRef.current || screen !== 'review') return;
    const missing = firstMissingField();
    if (missing) {
      setReviewing(false);
      setValidationErr(`Please fill in: ${missing}.`);
      return;
    }
    setValidationErr(null);
    setSubmitError(null);
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const result = await submitSiteVisitExperience(token, {
        salesFeedback,
        fullName: fullName.trim(),
        phone: phone.trim(),
        siteVisited: (siteVisited === 'Other' ? siteVisitedOther.trim() : siteVisited) || undefined,
        visitDate: visitDate || undefined,
        journeyRating: journeyRating || undefined,
        siteManagerName: siteManagerName || undefined,
        relationshipRating: relationshipRating || undefined,
        handlingFeedback: handlingFeedback || undefined,
        siteDescriptionRating: siteDescriptionRating || undefined,
        belowExpectationReason: belowExpectationReason || undefined,
        overallRating: overallRating || undefined,
        npsScore,
        improvementSuggestions: improvementSuggestions || undefined,
        purchaseIntent: purchaseIntent || undefined,
        additionalComments: additionalComments || undefined,
      }, salesCapability, salesFeedback && customerProof?.revision === salesLink.revision &&
        customerProof.version === salesFeedback.version && Date.now() - customerProof.proof.confirmedAt < 14 * 60_000
        ? customerProof.proof.client : undefined);
      if (result === 'sales_contact_changed' || result === 'invalid_sales_feedback') {
        nextFocus.current = true;
        setReviewing(false);
        setValidationErr(result === 'sales_contact_changed'
          ? 'This sales feedback link has changed. You can remove the optional answer and still send your visit feedback.'
          : 'Check the rating and remarks in your optional sales feedback.');
        await salesLookup.refetch();
        return;
      }
      if (result !== 'ok' && result !== 'already_submitted' && result !== 'not_found') {
        throw new Error('We could not confirm your submission. Please try again.');
      }
      // The server already returned an authoritative outcome. Never offer
      // to submit this link again if a second lookup would fail or run late.
      nextFocus.current = true;
      setSubmitResult(result);
      queryClient.setQueryData<SiteVisitInvite | null>(['sveInvite', token], (current) =>
        result === 'not_found' || !current ? null : { ...current, alreadySubmitted: true });
    } catch (e) {
      setSubmitError(friendlyError(e, 'Something went wrong -- please try again.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.body}>
        {/* Real user ask (2026-09-12): "that form has an orange
            appearance (in association with the royal palm colours) ...
            go back and look at that form, copy and add it to this
            version." Exact port of the real production form's own
            logo + title + subtitle + intro block -- sitting directly
            on the page background above the first card, not inside a
            separate colored hero band. */}
        {/* eslint-disable-next-line @next/next/no-img-element -- a small fixed-size mark on a static public page, not worth next/image's config */}
        <img src="/trulander-logo.png" alt="Trulander JSF Ltd" className={styles.logo} />
        <h1 ref={heading} tabIndex={-1} className={styles.heroTitle}>Trulander JSF Ltd — {screen === 'review' ? 'Review your answers' : 'Site Visit Experience Review'}</h1>
        <p className={styles.intro}>Please take a moment to share your feedback so we can improve future site visits.</p>
        {screen === 'loading' && (
          <div className={styles.centerState}>
            <p className={styles.centerSub}>Loading…</p>
          </div>
        )}

        {screen === 'not_found' && (
          <div className={`${styles.card} ${styles.centerState}`}>
            <div className={styles.centerIcon}><Link2 className="size-7" aria-hidden="true" /></div>
            <div className={styles.centerTitle}>This link isn't valid</div>
            <p className={styles.centerSub}>Double-check the link you were sent, or contact your agent for a fresh one.</p>
          </div>
        )}

        {screen === 'unavailable' && (
          <div className={`${styles.card} ${styles.centerState}`}>
            <div className={styles.centerIcon}><AlertTriangle className="size-7" aria-hidden="true" /></div>
            <div className={styles.centerTitle}>This form isn't available right now</div>
            <p className={styles.centerSub} role="alert">We couldn't load the form. Please try loading the form again.</p>
            <button type="button" className={styles.editAnswersBtn} onClick={() => void refetch()} disabled={isFetching}>
              {isFetching ? 'Retrying…' : 'Retry'}
            </button>
          </div>
        )}

        {screen === 'already_submitted' && (
          <div className={`${styles.card} ${styles.centerState}`} role="status">
            <div className={styles.centerIcon}><CheckCircle2 className="size-7" aria-hidden="true" /></div>
            <div className={styles.centerTitle}>You've already shared your feedback</div>
            <p className={styles.centerSub}>Thank you{invite?.clientName ? `, ${invite.clientName}` : ''} -- we've got it on file already.</p>
          </div>
        )}

        {screen === 'thanks' && (
          <div className={`${styles.card} ${styles.centerState}`} role="status">
            <div className={`${styles.centerIcon} ${styles.confirmedIcon}`}><CheckCircle2 className="size-7" aria-hidden="true" /></div>
            <div className={styles.centerTitle}>Thank you{fullName ? `, ${fullName}` : ''}!</div>
            <p className={styles.centerSub}>Your feedback has been received. We really appreciate you taking the time.</p>
          </div>
        )}

        {screen === 'form' && (
          <>
            {invite?.plot && (
              <div className={styles.card}>
                <div className={styles.visitMeta}>
                  <div className={styles.visitMetaLine}>
                    Plot of interest <strong>{invite.plot}</strong>
                  </div>
                </div>
              </div>
            )}

            <div className={styles.card}>
              <div className={styles.sectionTitle}>Your details</div>
              <div className={styles.field}>
                <label htmlFor="sve-fullName" className={styles.label}>Full Name *</label>
                <input id="sve-fullName" aria-required="true" className={styles.input} autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Ama Owusu" />
              </div>
              <div className={styles.field}>
                <label htmlFor="sve-phone" className={styles.label}>Phone Number *</label>
                <input id="sve-phone" aria-required="true" className={styles.input} type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(000) 000-0000" />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Which site did you visit?</label>
                <div className={styles.pillGroup}>
                  {FEEDBACK_VISIT_SITES.map((opt) => (
                    <button key={opt} type="button" className={`${styles.pillOption} ${siteVisited === opt ? styles.pillOptionActive : ''}`} aria-pressed={siteVisited === opt} onClick={() => setSiteVisited(opt)}>
                      {opt}
                    </button>
                  ))}
                </div>
                {siteVisited === 'Other' && (
                  <input aria-label="Which site?" className={styles.input} style={{ marginTop: 8 }} value={siteVisitedOther} onChange={(e) => setSiteVisitedOther(e.target.value)} placeholder="Which site?" />
                )}
              </div>
              <div className={styles.field}>
                <label htmlFor="sve-visitDate" className={styles.label}>Date of visit *</label>
                <input id="sve-visitDate" aria-required="true" className={styles.input} type="date" value={visitDate} onChange={(e) => setVisitDate(e.target.value)} />
              </div>
            </div>

            <div className={styles.card}>
              <div className={styles.sectionTitle}>Your journey</div>
              <div className={styles.field}>
                <label className={styles.label}>How was your journey to the site? *</label>
                <div className={styles.pillGroup}>
                  {JOURNEY_OPTIONS.map((opt) => (
                    <button key={opt} type="button" className={`${styles.pillOption} ${journeyRating === opt ? styles.pillOptionActive : ''}`} aria-pressed={journeyRating === opt} onClick={() => setJourneyRating(opt)}>
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
              <div className={styles.field}>
                <label htmlFor="sve-siteManagerName" className={styles.label}>What was the name of the site manager or agent who attended you?</label>
                <input id="sve-siteManagerName" className={styles.input} value={siteManagerName} onChange={(e) => setSiteManagerName(e.target.value)} placeholder="Agent or site manager's name" />
              </div>
              <div className={styles.field}>
                <div className={styles.label} id="sve-relationship">How would you rate your relationship/interaction with our site manager/agent? *</div>
                <StarRating labelledBy="sve-relationship" value={relationshipRating} onChange={setRelationshipRating} />
              </div>
              <div className={styles.field}>
                <label htmlFor="sve-handlingFeedback" className={styles.label}>What did you like or dislike about how our site manager or agent handled your visit?</label>
                <textarea id="sve-handlingFeedback" className={styles.textarea} value={handlingFeedback} onChange={(e) => setHandlingFeedback(e.target.value)} />
              </div>
            </div>

            {salesContact && <SalesContactFeedback contact={salesContact} value={salesFeedback ?? null}
              onChange={(value) => { setSalesDraft(value); if (!value) setCustomerProof(null); }}
              verification={sveCustomerCodeEnabled && token && salesCapability && (
                <CustomerVerificationCode key={salesLink.revision + ":" + salesContact.version} token={token} capability={salesCapability}
                  version={salesContact.version} alreadyAccepted={customerProof?.revision === salesLink.revision &&
                    customerProof.version === salesContact.version && Date.now() - customerProof.proof.confirmedAt < 14 * 60_000} onProof={(proof) => setCustomerProof(proof
                    ? { revision: salesLink.revision, version: salesContact.version, proof } : null)} />
              )} />}
            {salesDraft && !salesFeedback && (
              <div className={styles.card}>
                <p role="status">This sales feedback link has changed. You can still send your visit feedback.</p>
                <button type="button" className={styles.editAnswersBtn} onClick={() => setSalesDraft(null)}>Remove sales feedback</button>
              </div>
            )}
            <div className={styles.card}>
              <div className={styles.sectionTitle}>The site itself</div>
              <div className={styles.field}>
                <label className={styles.label}>How would you describe the land or site itself (location, environment, accessibility)?</label>
                <div className={styles.pillGroup}>
                  {SITE_DESC_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      className={`${styles.pillOption} ${siteDescriptionRating === opt ? styles.pillOptionActive : ''}`}
                      aria-pressed={siteDescriptionRating === opt}
                      onClick={() => setSiteDescriptionRating(opt)}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
              {siteDescriptionRating === 'Below expectations' && (
                <div className={styles.field}>
                  <label htmlFor="sve-belowExpectationReason" className={styles.label}>If our site was below expectation kindly let us know why?</label>
                  <textarea id="sve-belowExpectationReason" className={styles.textarea} value={belowExpectationReason} onChange={(e) => setBelowExpectationReason(e.target.value)} />
                </div>
              )}
            </div>

            <div className={styles.card}>
              <div className={styles.sectionTitle}>Overall</div>
              <div className={styles.field}>
                <div className={styles.label} id="sve-overall">Overall, how would you rate your site visit experience? *</div>
                <StarRating labelledBy="sve-overall" value={overallRating} onChange={setOverallRating} />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>How likely are you to recommend Trulander JSF Ltd to a friend or family member? *</label>
                <NpsScale value={npsScore} onChange={setNpsScore} />
                <div className={styles.npsLabels}>
                  <span>Not likely at all</span>
                  <span>Extremely likely</span>
                </div>
              </div>
              <div className={styles.field}>
                <label htmlFor="sve-improvementSuggestions" className={styles.label}>What could we improve to better serve you and future clients? *</label>
                <textarea id="sve-improvementSuggestions" aria-required="true" className={styles.textarea} value={improvementSuggestions} onChange={(e) => setImprovementSuggestions(e.target.value)} />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Are you interested in proceeding with a purchase after this visit? *</label>
                <div className={styles.pillGroup}>
                  {PURCHASE_INTENT_OPTIONS.map((opt) => (
                    <button key={opt} type="button" className={`${styles.pillOption} ${purchaseIntent === opt ? styles.pillOptionActive : ''}`} aria-pressed={purchaseIntent === opt} onClick={() => setPurchaseIntent(opt)}>
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
              <div className={styles.field}>
                <label htmlFor="sve-additionalComments" className={styles.label}>Any additional comments or suggestions?</label>
                <textarea id="sve-additionalComments" className={styles.textarea} value={additionalComments} onChange={(e) => setAdditionalComments(e.target.value)} />
              </div>
            </div>

            {validationErr && <div className={styles.submitErr} role="alert">{validationErr}</div>}
            <button type="button" className={styles.submitBtn} onClick={goToReview}>
              Review my answers <ArrowRight className="inline size-4" aria-hidden="true" />
            </button>
          </>
        )}

        {screen === 'review' && (
          <ReviewScreen
            salesReview={salesFeedback && salesContact ? { name: salesContact.displayName, ...salesFeedback } : undefined}
            fullName={fullName}
            phone={phone}
            siteVisited={siteVisited === 'Other' ? siteVisitedOther : siteVisited}
            visitDate={visitDate}
            journeyRating={journeyRating}
            siteManagerName={siteManagerName}
            relationshipRating={relationshipRating}
            handlingFeedback={handlingFeedback}
            siteDescriptionRating={siteDescriptionRating}
            belowExpectationReason={belowExpectationReason}
            overallRating={overallRating}
            npsScore={npsScore}
            improvementSuggestions={improvementSuggestions}
            purchaseIntent={purchaseIntent}
            additionalComments={additionalComments}
            submitting={submitting}
            submitError={submitError}
            onEdit={() => { nextFocus.current = true; setReviewing(false); }}
            onConfirm={handleSubmit}
          />
        )}
      </div>
    </div>
  );
}

// Read-only summary of every answer, grouped under the same section
// titles the form itself uses, so nothing looks unfamiliar between the
// two screens -- just editable vs. not. `onEdit` returns to the form
// with all state intact (nothing is cleared); `onConfirm` is the one and
// only real submit call in this whole flow.
function ReviewScreen({
  salesReview,
  fullName,
  phone,
  siteVisited,
  visitDate,
  journeyRating,
  siteManagerName,
  relationshipRating,
  handlingFeedback,
  siteDescriptionRating,
  belowExpectationReason,
  overallRating,
  npsScore,
  improvementSuggestions,
  purchaseIntent,
  additionalComments,
  submitting,
  submitError,
  onEdit,
  onConfirm,
}: {
  salesReview?: { name: string; rating: number; remarks: string };
  fullName: string;
  phone: string;
  siteVisited: string;
  visitDate: string;
  journeyRating: string;
  siteManagerName: string;
  relationshipRating: number;
  handlingFeedback: string;
  siteDescriptionRating: string;
  belowExpectationReason: string;
  overallRating: number;
  npsScore: number | undefined;
  improvementSuggestions: string;
  purchaseIntent: string;
  additionalComments: string;
  submitting: boolean;
  submitError: string | null;
  onEdit: () => void;
  onConfirm: () => void;
}) {
  const stars = (n: number) => (n > 0 ? '★'.repeat(n) + '☆'.repeat(5 - n) : '—');
  return (
    <>
      <div className={styles.card}>
        <div className={styles.sectionTitle}>Your details</div>
        <ReviewRow label="Full name" value={fullName} />
        <ReviewRow label="Phone number" value={phone} />
        <ReviewRow label="Site visited" value={siteVisited} />
        <ReviewRow label="Date of visit" value={visitDate} />
      </div>
      <div className={styles.card}>
        <div className={styles.sectionTitle}>Your journey</div>
        <ReviewRow label="Journey" value={journeyRating} />
        <ReviewRow label="Who looked after you" value={siteManagerName} />
        <ReviewRow label="Handling rating" value={stars(relationshipRating)} />
        <ReviewRow label="Handling feedback" value={handlingFeedback} />
      </div>
      {salesReview && <section className={styles.card} aria-label="Your sales contact">
        <h2 className={styles.sectionTitle}>Your sales contact</h2>
        <ReviewRow label="Sales contact" value={salesReview.name} />
        <ReviewRow label="Sales contact rating" value={`${salesReview.rating} / 5`} />
        {salesReview.remarks.trim() && <ReviewRow label="Remarks" value={salesReview.remarks.trim()} />}
      </section>}
      <div className={styles.card}>
        <div className={styles.sectionTitle}>The site itself</div>
        <ReviewRow label="Matched expectations?" value={siteDescriptionRating} />
        {siteDescriptionRating === 'Below expectations' && <ReviewRow label="What fell short" value={belowExpectationReason} />}
      </div>
      <div className={styles.card}>
        <div className={styles.sectionTitle}>Overall</div>
        <ReviewRow label="Overall rating" value={stars(overallRating)} />
        <ReviewRow label="Recommend to a friend" value={npsScore != null ? `${npsScore} / 10` : '—'} />
        <ReviewRow label="Purchase readiness" value={purchaseIntent} />
        <ReviewRow label="What we could improve" value={improvementSuggestions} />
        <ReviewRow label="Anything else" value={additionalComments} />
      </div>
      <button type="button" className={styles.submitBtn} onClick={onConfirm} disabled={submitting}>
        {submitting ? 'Submitting…' : 'Confirm & submit'}
      </button>
      <button type="button" className={styles.editAnswersBtn} onClick={onEdit} disabled={submitting}>
        <ArrowLeft className="inline size-4" aria-hidden="true" /> Edit my answers
      </button>
      {submitError && <div className={styles.submitErr} role="alert">{submitError}</div>}
    </>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.reviewRow}>
      <span className={styles.reviewLabel}>{label}</span>
      <span className={styles.reviewValue}>{value?.trim() ? value : '—'}</span>
    </div>
  );
}
