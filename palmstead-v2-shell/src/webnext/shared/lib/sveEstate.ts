import { ESTATES, visitEstateName } from './estates.ts';

const LEGACY_PALM_LABEL = 'Royal Palm Enclave (Tsopoli)';
const NOVA_LABEL = ESTATES['nova-royal'].name;
const PALM_NAME = ESTATES['royal-palm'].name;
export const FEEDBACK_VISIT_SITES = [LEGACY_PALM_LABEL, NOVA_LABEL, 'Other'] as const;

export function knownFeedbackEstate(site: string | null | undefined): string | undefined {
  const value = site?.trim() ?? '';
  if (value.toLowerCase() === LEGACY_PALM_LABEL.toLowerCase()) return PALM_NAME;
  return visitEstateName(value);
}

export function feedbackSiteSelection(site: string | null | undefined) {
  const value = site?.trim() ?? '';
  const estate = knownFeedbackEstate(value);
  if (estate === PALM_NAME) return { selected: LEGACY_PALM_LABEL, other: '' };
  if (estate === NOVA_LABEL) return { selected: NOVA_LABEL, other: '' };
  if (!value || value.toLowerCase() === 'other') return { selected: '', other: '' };
  return { selected: 'Other', other: value };
}

export function feedbackVisitNoShowMessage(name: string, site: string | null | undefined) {
  const firstName = name.trim().split(/\s+/)[0] || 'there';
  const estate = knownFeedbackEstate(site);
  const visit = estate ? `the ${estate} site visit` : 'your Trulander site visit';
  return `Hello ${firstName}, we're sorry you couldn't join ${visit}. We would be happy to arrange another date that suits you. Please contact your Trulander representative if you would like us to reschedule your visit. Thank you.`;
}

export function feedbackVisitInviteMessage(name: string, site: string | null | undefined, link: string, custom?: string | null) {
  const firstName = name.trim().split(/\s+/)[0] || 'there';
  const estate = knownFeedbackEstate(site);
  const visit = estate ? `your visit to ${estate}` : 'your Trulander site visit';
  const fallback = `Hi ${firstName}, thank you for joining us for ${visit}. We'd love your feedback: ${link}`;
  if (!custom?.trim() || !custom.includes('{link}')) return fallback;
  // Don't send an estate-specific legacy template for another or unknown estate.
  const names = [PALM_NAME, NOVA_LABEL].filter(name => custom.toLowerCase().includes(name.toLowerCase()));
  if (names.some(name => name !== estate)) return fallback;
  const vars = { firstName, link, estate: estate ?? 'Trulander', site: estate ?? 'Trulander' };
  return custom.replace(/\{(\w+)\}/g, (match, key: string) => Object.hasOwn(vars, key) ? vars[key as keyof typeof vars] : match);
}
