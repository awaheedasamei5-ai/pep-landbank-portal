import { isCashPlotSize, type CashPlotSize } from '../../../shared/lib/plotSizeCatalog.ts';
export type GroupMember = { name: string; ghanaCard: string };
export type PlotPurchase = { plot: string; catalogSize?: CashPlotSize; address: string; members: GroupMember[] };
export type GroupPurchaseInput = {
  groups: PlotPurchase[];
  representative: string;
  authorityConfirmed: boolean;
  totalAcres: string;
  agreedPrice: string;
  contactPhone: string;
  contactEmail: string;
  surveyPlanNumber?: string;
};
export type GroupPurchase = Omit<GroupPurchaseInput, 'totalAcres' | 'agreedPrice'> & {
  totalAcres: number; agreedPrice: number;
};

export const MAX_GROUP_PLOTS = 12;
export const MAX_MEMBERS_PER_PLOT = 4;
const tidy = (s: string) => s.trim().replace(/\s+/g, ' ');
const gha = (s: string) => s.trim().toUpperCase().replace(/[\s-]/g, '').replace(/^GHA/, '');
const strictDecimal = (s: string, places: number) => new RegExp('^\\d{1,9}(?:\\.\\d{1,' + places + '})?$').test(s.trim());
const allowedName = /^[\p{L}\p{M} .’'\-]+$/u;
const allowedAddress = /^[\p{L}\p{M}\d .,;:#/’'\-]+$/u;

export function validateGroupPurchase(input: GroupPurchaseInput): GroupPurchase {
  if (input.groups.length < 1 || input.groups.length > MAX_GROUP_PLOTS) throw new Error('Enter between one and twelve plots.');
  const pl = new Set<string>();
  const ids = new Set<string>();
  let people = 0;
  const groups = input.groups.map((row, index) => {
    const plot = tidy(row.plot).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9/-]{0,15}$/.test(plot) || pl.has(plot)) throw new Error(`Enter a valid, unique plot reference in group ${index + 1}.`);
    pl.add(plot);
    const address = tidy(row.address);
    if (!address || address.length > 130 || !allowedAddress.test(address)) throw new Error(`Check the postal or street address for group ${index + 1}.`);
    if (row.members.length < 1 || row.members.length > MAX_MEMBERS_PER_PLOT) throw new Error(`Enter up to four purchasers for group ${index + 1}.`);
    const members = row.members.map((member, personIndex) => {
      const name = tidy(member.name);
      const number = gha(member.ghanaCard);
      if (name.length < 3 || name.length > 90 || !allowedName.test(name)) throw new Error(`Check the legal name for group ${index + 1}, purchaser ${personIndex + 1}.`);
      // This checks format only. Staff must compare against the original ID.
      if (!/^\d{10}$/.test(number) || ids.has(number)) throw new Error(`Enter a valid, unique Ghana Card number for group ${index + 1}, purchaser ${personIndex + 1}.`);
      ids.add(number);
      people++;
      return { name, ghanaCard: `GHA-${number.slice(0, 9)}-${number.slice(-1)}` };
    });
    if (row.catalogSize !== undefined && !isCashPlotSize(row.catalogSize)) throw new Error(`Choose a valid plot size for group ${index + 1}.`);
    return { plot, address, members, ...(row.catalogSize && { catalogSize: row.catalogSize }) };
  });
  if (people < 2 || people > 24) throw new Error('A group purchase requires between two and twenty-four purchasers.');
  const representative = gha(input.representative);
  if (!ids.has(representative) || !input.authorityConfirmed) throw new Error('Choose a listed representative and confirm that their authority has been checked.');
  const totalAcres = Number(input.totalAcres);
  if (!strictDecimal(input.totalAcres, 4) || totalAcres <= 0 || totalAcres > 40.21) throw new Error('Enter the surveyed total in acres, greater than zero and no more than 40.21.');
  const agreedPrice = Number(input.agreedPrice);
  if (!strictDecimal(input.agreedPrice, 2) || agreedPrice <= 0) throw new Error('Enter the agreed outright price in cedis.');
  const surveyPlanNumber = (input.surveyPlanNumber || '').trim().toUpperCase();
  if (surveyPlanNumber && !/^[A-Z0-9][A-Z0-9./-]{0,29}$/.test(surveyPlanNumber)) throw new Error('Enter the survey plan number only.');
  const contactPhone = tidy(input.contactPhone);
  const contactEmail = input.contactEmail.trim();
  if (contactPhone && !/^[+\d][\d -]{6,23}$/.test(contactPhone)) throw new Error('Check the optional contact phone.');
  if (contactEmail && (contactEmail.length > 100 || !/^[\w.+-]+@[\w.-]+\.[A-Za-z]+$/.test(contactEmail))) throw new Error('Check the optional contact email.');
  return { groups, representative, authorityConfirmed: true, totalAcres, agreedPrice, contactPhone, contactEmail, surveyPlanNumber };
}

export function groupRepresentative(purchase: GroupPurchase) {
  for (const group of purchase.groups) {
    const member = group.members.find((m) => gha(m.ghanaCard) === purchase.representative);
    if (member) return { ...member, address: group.address };
  }
  throw new Error('The representative is no longer listed.');
}
